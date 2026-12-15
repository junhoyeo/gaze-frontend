import { Database } from 'bun:sqlite';
import type { DeploymentManifest } from '../../src/live/core/manifest';
import { encodeCheckpoint, decodeCheckpoint, publicPosition, type Ledger } from '../../src/live/history/accounting';
import type { LiveMarket } from '../../src/live/data/types';
import type { HistoryIdentity, HistoryCoverage, HistoryStatus, HistoryAccount, HistoryMarket, HistoryPosition, HistoryTransaction, HistoricalPricePoint, HistoricalTradePoint } from '../../src/live/history/types';
import type { DecodedBlock } from '../../src/live/history/wire';

export interface MarketState { market: LiveMarket; creationHeight: string | null; replay?: import('../../src/live/history/replay').ReplayState; priceObserved?: boolean }
export interface BlockCommit { block: DecodedBlock; transactions: HistoryTransaction[]; markets: MarketState[]; ledgers: Ledger[]; trades: { marketId: string; point: HistoricalTradePoint }[] }
type Row = Record<string, string | number | bigint | null>;
export class HistoryStore {
  readonly db: Database;
  readonly identity: HistoryIdentity;
  constructor(path: string, manifest: DeploymentManifest, readonly fromHeight = 1n) {
    if (!manifest.anchor) throw new Error('History indexing requires an immutable deployment anchor.');
    if (fromHeight < 1n || fromHeight > 9223372036854775807n) throw new Error('Invalid history start height.');
    this.identity = { schemaVersion: 1, deploymentId: manifest.deploymentId, chainId: manifest.chainId, protocolRevision: manifest.protocolRevision, gnoRevision: manifest.gnoRevision, anchor: manifest.anchor };
    this.db = new Database(path, { create: true, safeIntegers: true });
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS blocks (height INTEGER PRIMARY KEY, hash TEXT NOT NULL, timestamp TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS txs (hash TEXT PRIMARY KEY, height INTEGER NOT NULL REFERENCES blocks(height) ON DELETE CASCADE, idx INTEGER NOT NULL, json TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS tx_order ON txs(height DESC,idx DESC);
      CREATE TABLE IF NOT EXISTS tx_accounts (account TEXT NOT NULL, hash TEXT NOT NULL REFERENCES txs(hash) ON DELETE CASCADE, PRIMARY KEY(account,hash));
      CREATE TABLE IF NOT EXISTS tx_markets (market TEXT NOT NULL, hash TEXT NOT NULL REFERENCES txs(hash) ON DELETE CASCADE, PRIMARY KEY(market,hash));
      CREATE TABLE IF NOT EXISTS markets (market TEXT NOT NULL, height INTEGER NOT NULL REFERENCES blocks(height) ON DELETE CASCADE, json TEXT NOT NULL, PRIMARY KEY(market,height));
      CREATE TABLE IF NOT EXISTS ledgers (market TEXT NOT NULL, account TEXT NOT NULL, height INTEGER NOT NULL REFERENCES blocks(height) ON DELETE CASCADE, json TEXT NOT NULL, public TEXT NOT NULL, PRIMARY KEY(market,account,height));
      CREATE INDEX IF NOT EXISTS ledger_owner ON ledgers(account,market,height DESC);
      CREATE TABLE IF NOT EXISTS prices (market TEXT NOT NULL, height INTEGER NOT NULL REFERENCES blocks(height) ON DELETE CASCADE, json TEXT NOT NULL, PRIMARY KEY(market,height));
      CREATE TABLE IF NOT EXISTS fees (account TEXT NOT NULL, height INTEGER NOT NULL REFERENCES blocks(height) ON DELETE CASCADE, gas TEXT NOT NULL, storage TEXT NOT NULL, refund TEXT NOT NULL, complete INTEGER NOT NULL, PRIMARY KEY(account,height));
      CREATE TABLE IF NOT EXISTS trades (market TEXT NOT NULL, height INTEGER NOT NULL REFERENCES blocks(height) ON DELETE CASCADE, txidx INTEGER NOT NULL, receiptidx INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY(market,height,txidx,receiptidx));`);
    const binding = JSON.stringify({ version: 4, identity: this.identity, realms: manifest.realms, fromHeight: fromHeight.toString() });
    const existing = this.meta('binding');
    if (existing !== null && existing !== binding) { this.db.close(); throw new Error('History database belongs to another deployment, realm set, schema, or backfill boundary. Use a separate database.'); }
    if (existing === null) this.setMeta('binding', binding);
    if (this.meta('coverage') === null) this.setCoverage({ fromHeight: fromHeight.toString(), throughHeight: (fromHeight - 1n).toString(), chainHeight: (fromHeight - 1n).toString(), continuous: true, caughtUp: false, gaps: [], updatedAt: new Date().toISOString() });
  }
  close(): void { this.db.close(); }
  private meta(key: string): string | null { const row = this.db.query('SELECT value FROM meta WHERE key=?').get(key) as Row | null; return row ? String(row.value) : null; }
  private setMeta(key: string, value: string): void { this.db.query('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value); }
  coverage(): HistoryCoverage { return JSON.parse(this.meta('coverage')!) as HistoryCoverage; }
  setCoverage(coverage: HistoryCoverage): void { this.setMeta('coverage', JSON.stringify(coverage)); }
  lastHeight(): bigint { const row = this.db.query('SELECT MAX(height) AS height FROM blocks').get() as Row; return row.height === null ? this.fromHeight - 1n : BigInt(row.height!); }
  blockHash(height: bigint): string | null { const row = this.db.query('SELECT hash FROM blocks WHERE height=?').get(height) as Row | null; return row ? String(row.hash) : null; }
  latestMarkets(): MarketState[] {
    return (this.db.query('SELECT m.json FROM markets m JOIN (SELECT market,MAX(height) height FROM markets GROUP BY market) latest ON m.market=latest.market AND m.height=latest.height').all() as Row[]).map(r => decodeCheckpoint<MarketState>(String(r.json)));
  }
  marketLedgers(market: string): Map<string, Ledger> {
    const rows = this.db.query('SELECT l.account,l.json FROM ledgers l JOIN (SELECT account,MAX(height) height FROM ledgers WHERE market=? GROUP BY account) latest ON l.account=latest.account AND l.height=latest.height WHERE l.market=?').all(market, market) as Row[];
    return new Map(rows.map(r => [String(r.account), decodeCheckpoint<Ledger>(String(r.json))]));
  }
  rollback(height: bigint): void {
    this.db.transaction(() => { this.db.query('DELETE FROM blocks WHERE height>?').run(height); const c = this.coverage(); this.setCoverage({ ...c, throughHeight: height.toString(), caughtUp: false, continuous: true, gaps: [], updatedAt: new Date().toISOString() }); })();
  }
  commit(batch: BlockCommit, chainHeight: string): void {
    this.db.transaction(() => {
      const b = batch.block, height = BigInt(b.height);
      if (height !== this.lastHeight() + 1n) throw new Error('History commit would create a block gap.');
      this.db.query('INSERT INTO blocks(height,hash,timestamp) VALUES(?,?,?)').run(height, b.hash, b.timestamp);
      const feeChanges = new Map<string, { gas: bigint; storage: bigint; refund: bigint; complete: boolean }>();
      for (const tx of batch.transactions) {
        this.db.query('INSERT INTO txs(hash,height,idx,json) VALUES(?,?,?,?)').run(tx.hash, height, tx.index, JSON.stringify(tx));
        for (const account of new Set(tx.accounts)) this.db.query('INSERT INTO tx_accounts(account,hash) VALUES(?,?)').run(account, tx.hash);
        for (const market of new Set(tx.marketIds)) this.db.query('INSERT INTO tx_markets(market,hash) VALUES(?,?)').run(market, tx.hash);
        const payer = tx.calls[0]?.caller;
        const singleCaller = !!payer && tx.calls.every(call => call.caller === payer);
        for (const participant of new Set(tx.callers)) {
          if (!feeChanges.has(participant)) feeChanges.set(participant, this.accountFees(participant));
          if (!singleCaller) feeChanges.get(participant)!.complete = false;
        }
        if (payer) {
          if (!feeChanges.has(payer)) feeChanges.set(payer, this.accountFees(payer));
          const total = feeChanges.get(payer)!;
          if (tx.gasFeeRaw === null) total.complete = false; else total.gas += BigInt(tx.gasFeeRaw);
          // Storage events do not identify which message caller paid/received them.
          if (singleCaller) { total.storage += BigInt(tx.storageDepositRaw); total.refund += BigInt(tx.storageRefundRaw); }
        }
      }
      for (const [account, fees] of feeChanges) this.db.query('INSERT INTO fees(account,height,gas,storage,refund,complete) VALUES(?,?,?,?,?,?)').run(account, height, fees.gas.toString(), fees.storage.toString(), fees.refund.toString(), fees.complete ? 1 : 0);
      for (const state of batch.markets) {
        this.db.query('INSERT INTO markets(market,height,json) VALUES(?,?,?)').run(state.market.id, height, encodeCheckpoint(state));
        const m = state.market;
        const point: HistoricalPricePoint = { height: b.height, timestamp: b.timestamp, spotYesBps: m.spotYesBps, reserveYesRaw: m.reserveYes.toString(), reserveNoRaw: m.reserveNo.toString(), resolved: m.resolved, outcome: m.outcome, source: 'committed-state' };
        if (state.priceObserved !== false) this.db.query('INSERT INTO prices(market,height,json) VALUES(?,?,?)').run(m.id, height, JSON.stringify(point));
      }
      const markets = new Map(batch.markets.map(s => [s.market.id, s.market]));
      for (const ledger of batch.ledgers) {
        const market = markets.get(ledger.marketId); if (!market) throw new Error('Ledger commit lacks a matching market valuation.');
        this.db.query('INSERT INTO ledgers(market,account,height,json,public) VALUES(?,?,?,?,?)').run(ledger.marketId, ledger.account, height, encodeCheckpoint(ledger), JSON.stringify(publicPosition(ledger, market)));
      }
      batch.trades.forEach(trade => this.db.query('INSERT INTO trades(market,height,txidx,receiptidx,json) VALUES(?,?,?,?,?)').run(trade.marketId, height, trade.point.transactionIndex, trade.point.receiptIndex, JSON.stringify(trade.point)));
      this.setCoverage({ fromHeight: this.fromHeight.toString(), throughHeight: b.height, chainHeight, continuous: true, caughtUp: b.height === chainHeight, gaps: [], updatedAt: new Date().toISOString() });
    })();
  }
  status(): HistoryStatus {
    const count = (sql: string) => Number((this.db.query(sql).get() as Row).n);
    return { identity: this.identity, coverage: this.coverage(), indexedTransactions: count('SELECT COUNT(*) n FROM txs'), indexedMarkets: count('SELECT COUNT(DISTINCT market) n FROM markets'), indexedAccounts: count('SELECT COUNT(DISTINCT account) n FROM tx_accounts'), accountingMethod: 'block-weighted-average-v1', balanceAuthority: 'configured-gno-rpc' };
  }
  account(account: string, options: { marketId?: string; cursor?: string; positionsCursor?: string; limit: number }): HistoryAccount {
    const { limit } = options;
    const cursor = parseTxCursor(options.cursor), args: (string | bigint | number)[] = [account];
    let filter = '';
    if (options.marketId) { filter += ' AND EXISTS(SELECT 1 FROM tx_markets tm WHERE tm.hash=t.hash AND tm.market=?)'; args.push(options.marketId); }
    if (cursor) { filter += ' AND (t.height<? OR (t.height=? AND t.idx<?))'; args.push(cursor.height, cursor.height, cursor.index); }
    args.push(limit + 1);
    const rows = this.db.query(`SELECT t.json FROM txs t JOIN tx_accounts a ON a.hash=t.hash WHERE a.account=?${filter} ORDER BY t.height DESC,t.idx DESC LIMIT ?`).all(...args) as Row[];
    const transactions = rows.slice(0, limit).map(r => JSON.parse(String(r.json)) as HistoryTransaction), last = transactions.at(-1);
    const pArgs: (string | number)[] = [account, account];
    let pFilter = '';
    if (options.marketId) { pFilter += ' AND l.market=?'; pArgs.push(options.marketId); }
    if (options.positionsCursor) { pFilter += ' AND l.market>?'; pArgs.push(options.positionsCursor); }
    pArgs.push(limit + 1);
    const pRows = this.db.query(`SELECT l.public FROM ledgers l JOIN (SELECT market,MAX(height) height FROM ledgers WHERE account=? GROUP BY market) latest ON l.market=latest.market AND l.height=latest.height WHERE l.account=?${pFilter} ORDER BY l.market LIMIT ?`).all(...pArgs) as Row[];
    const positions = pRows.slice(0, limit).map(r => JSON.parse(String(r.public)) as HistoryPosition);
    const fees = this.accountFees(account);
    return { identity: this.identity, coverage: this.coverage(), account, transactions, nextCursor: rows.length > limit && last ? `${last.height}:${last.index}` : null,
      positions, positionsNextCursor: pRows.length > limit ? positions.at(-1)!.marketId : null,
      totals: { gasFeeRaw: fees.gas.toString(), storageDepositRaw: fees.storage.toString(), storageRefundRaw: fees.refund.toString(), feeHistoryComplete: fees.complete && this.coverage().continuous } };
  }
  private accountFees(account: string): { gas: bigint; storage: bigint; refund: bigint; complete: boolean } {
    const row = this.db.query('SELECT gas,storage,refund,complete FROM fees WHERE account=? ORDER BY height DESC LIMIT 1').get(account) as Row | null;
    return row ? { gas: BigInt(row.gas!), storage: BigInt(row.storage!), refund: BigInt(row.refund!), complete: BigInt(row.complete!) === 1n }
      // Indexing from genesis proves an unseen account has no earlier fee history.
      : { gas: 0n, storage: 0n, refund: 0n, complete: this.fromHeight === 1n };
  }
  market(marketId: string, options: { cursor?: string; tradesCursor?: string; limit: number }): HistoryMarket {
    const before = options.cursor ? BigInt(options.cursor) : 9223372036854775807n;
    const rows = this.db.query('SELECT height,json FROM prices WHERE market=? AND height<? ORDER BY height DESC LIMIT ?').all(marketId, before, options.limit + 1) as Row[];
    const page = rows.slice(0, options.limit), oldest = page.at(-1)?.height;
    const cursor = parseTradeCursor(options.tradesCursor), args: (string | bigint | number)[] = [marketId]; let filter = '';
    if (cursor) {
      filter = ' AND (height<? OR (height=? AND txidx<?) OR (height=? AND txidx=? AND receiptidx<?))';
      args.push(cursor.height, cursor.height, cursor.transactionIndex, cursor.height, cursor.transactionIndex, cursor.receiptIndex);
    }
    args.push(options.limit + 1);
    const tradeRows = this.db.query(`SELECT json FROM trades WHERE market=?${filter} ORDER BY height DESC,txidx DESC,receiptidx DESC LIMIT ?`).all(...args) as Row[];
    const trades = tradeRows.slice(0, options.limit).map(r => JSON.parse(String(r.json)) as HistoricalTradePoint), last = trades.at(-1);
    return { identity: this.identity, coverage: this.coverage(), marketId, points: page.map(r => JSON.parse(String(r.json)) as HistoricalPricePoint).reverse(), trades: trades.reverse(),
      nextCursor: rows.length > options.limit && oldest !== undefined ? String(oldest) : null,
      tradesNextCursor: tradeRows.length > options.limit && last ? `${last.height}:${last.transactionIndex}:${last.receiptIndex}` : null, interpolation: 'step' };
  }

}
function parseTxCursor(value?: string): { height: bigint; index: bigint } | null {
  if (!value) return null;
  const match = /^(0|[1-9]\d*):(0|[1-9]\d*)$/.exec(value); if (!match || value.length > 50) throw new Error('Invalid transaction cursor.');
  return { height: BigInt(match[1]!), index: BigInt(match[2]!) };
}

function parseTradeCursor(value?: string): { height: bigint; transactionIndex: bigint; receiptIndex: bigint } | null {
  if (!value) return null;
  const match = /^(0|[1-9]\d*):(0|[1-9]\d*):(0|[1-9]\d*)$/.exec(value);
  if (!match || value.length > 60) throw new Error('Invalid trade receipt cursor.');
  return { height: BigInt(match[1]!), transactionIndex: BigInt(match[2]!), receiptIndex: BigInt(match[3]!) };
}
