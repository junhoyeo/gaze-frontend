import { RpcClient } from '../../src/live/core/rpc';
import { assertGnoAddress } from '../../src/live/core/encoding';
import type { DeploymentManifest } from '../../src/live/core/manifest';
import { decodeMarketPage } from '../../src/live/data/schema';
import type { LiveMarket } from '../../src/live/data/types';
import { applyBlockAccounting, blockEffects, emptySnapshot, openingLedger, encodeCheckpoint } from '../../src/live/history/accounting';
import { newReplayState, replayTransactions, replayOwners, replaySnapshot } from '../../src/live/history/replay';
import { decodeHistoryBlock, decodeIndexedTransaction, realmAddress, isAddress, raw } from '../../src/live/history/wire';
import { HistoryStore, type MarketState, type BlockCommit } from './store';
export interface ScannerOptions { batchSize?: number; maxMarkets?: number; maxOwnersPerMarket?: number; reorgLimit?: number }
export class HistoryScanner {
  readonly rpc: RpcClient;
  private realms = new Set<string>();
  private initialized = false;
  private options: Required<ScannerOptions>;
  constructor(readonly manifest: DeploymentManifest, readonly store: HistoryStore, options: ScannerOptions = {}, rpc = new RpcClient(manifest.rpcUrl)) {
    this.rpc = rpc;
    this.options = { batchSize: 100, maxMarkets: 10_000, maxOwnersPerMarket: 10_000, reorgLimit: 1_000, ...options };
    for (const value of Object.values(this.options)) if (!Number.isSafeInteger(value) || value < 1 || value > 1_000_000) throw new Error('Invalid indexer resource budget.');
  }
  async scan(untilHeight?: bigint): Promise<{ blocks: number; caughtUp: boolean }> {
    let chainHeight = this.store.coverage().chainHeight;
    try {
      const status = await this.rpc.status(); chainHeight = status.height;
      if (status.chainId !== this.manifest.chainId || status.catchingUp) throw new Error('Node identity or synchronization is unsuitable for history indexing.');
      if (!this.manifest.anchor || BigInt(status.height) < BigInt(this.manifest.anchor.height) || await this.rpc.blockHash(this.manifest.anchor.height) !== this.manifest.anchor.blockHash.toUpperCase()) throw new Error('Deployment anchor mismatch: node reset or different deployment. Existing index was preserved.');
      if (!this.initialized) {
        // The router binds the pmrouter package; never replay a unified
        // deployment with a missing or unrelated individual custody realm.
        await this.rpc.verifyDeployment(this.manifest);
        const paths = new Set(Object.values(this.manifest.realms)); paths.add(this.manifest.realms.amm ?? this.manifest.realms.pamm.replace(/\/pamm$/, '/amm'));
        this.realms = new Set(await Promise.all([...paths].map(realmAddress))); this.initialized = true;
      }
      const targetHeight = untilHeight !== undefined && untilHeight < BigInt(status.height) ? untilHeight : BigInt(status.height);
      let latest = this.store.lastHeight();
      if (latest >= this.store.fromHeight && (latest > BigInt(status.height) || await this.rpc.blockHash(latest.toString()) !== this.store.blockHash(latest))) {
        let ancestor = latest > BigInt(status.height) ? BigInt(status.height) : latest, checked = 0;
        while (ancestor >= this.store.fromHeight && checked++ < this.options.reorgLimit) { if (await this.rpc.blockHash(ancestor.toString()) === this.store.blockHash(ancestor)) break; ancestor--; }
        if (checked > this.options.reorgLimit) throw new Error('Reorganization exceeds the configured rollback budget; index preserved for review.');
        this.store.rollback(ancestor < this.store.fromHeight ? this.store.fromHeight - 1n : ancestor); latest = this.store.lastHeight();
      }
      const registry = new Map(this.store.latestMarkets().map(s => [s.market.id, s]));
      // The current catalogue supplies immutable token identities, never backdated balances or prices.
      const catalogue = new Map<string, LiveMarket>();
      for (let offset = 0; ;) {
        const page = decodeMarketPage(await this.rpc.evaluateJSON(this.manifest.realms.router, `FrontendMarketsJSON(${offset}, 20)`));
        for (const market of page.markets) catalogue.set(market.id, market);
        if (catalogue.size > this.options.maxMarkets) throw new Error('Market discovery exceeds configured index budget.');
        if (page.nextOffset === null) break; offset = page.nextOffset;
      }
      let blocks = 0;
      while (latest < targetHeight && blocks < this.options.batchSize) {
        const height = latest + 1n;
        const [wire, results] = await Promise.all([this.rpc.request('block', { height: height.toString() }), this.rpc.request('block_results', { height: height.toString() })]);
        const block = decodeHistoryBlock(wire, results, this.manifest.chainId, height), blockTime = BigInt(Math.floor(Date.parse(block.timestamp) / 1000));
        if (latest >= this.store.fromHeight && block.previousHash !== this.store.blockHash(latest)) throw new Error('Block parent does not match indexed chain. Retry after reorganization verification.');
        const transactions = await Promise.all(block.encodedTransactions.map((encoded, index) => decodeIndexedTransaction(encoded, block.results[index], block, index, this.manifest)));
        const affected = new Set<string>();
        for (const [id, state] of registry) if (state.market.observedAt < state.market.closeTime && blockTime >= state.market.closeTime) affected.add(id);
        for (const tx of transactions.filter(t => t.success)) for (const event of tx.actions) if (event.packagePath === this.manifest.realms.pamm && event.type === 'Created') {
          const a = event.attributes, id = a.marketId!;
          registry.set(id, { market: createdMarket(a, block.height, blockTime), creationHeight: block.height, replay: newReplayState(), priceObserved: false }); affected.add(id);
        }
        const tokenMap = new Map<string, string>();
        for (const m of [...catalogue.values(), ...[...registry.values()].map(s => s.market)]) { tokenMap.set(m.yesId, m.id); tokenMap.set(m.noId, m.id); }
        for (const tx of transactions) {
          for (const event of tx.actions) { const token = event.attributes.tokenId ?? event.attributes.id; const id = token ? tokenMap.get(token) : undefined; if (id && !tx.marketIds.includes(id)) tx.marketIds.push(id); }
          for (const call of tx.calls) if (Object.values(this.manifest.realms).includes(call.packagePath ?? '')) for (const argument of call.args ?? []) { const id = tokenMap.get(argument); if (id && !tx.marketIds.includes(id)) tx.marketIds.push(id); }
          tx.accounts = tx.accounts.filter(account => !this.realms.has(account));
          for (const id of tx.marketIds) affected.add(id);
        }
        const commit: BlockCommit = { block, transactions, markets: [], ledgers: [], trades: [] };
        for (const id of affected) {
          let state = registry.get(id);
          if (!state) {
            const known = catalogue.get(id);
            if (!known) throw new Error('Market identity predates available creation events; select an explicit deployment backfill boundary.');
            const replay = newReplayState(); replay.complete = false; replay.reasons.push('The market creation or genesis opening state is outside observed events.');
            state = { market: { ...known, reserveYes: 0n, reserveNo: 0n, spotYesBps: null, resolved: false, outcome: null, observedHeight: height, observedAt: blockTime }, creationHeight: null, replay, priceObserved: false };
          }
          const replay = state.replay ??= newReplayState(), relevant = transactions.filter(tx => tx.marketIds.includes(id)), ledgers = this.store.marketLedgers(id);
          const previous = new Map([...ledgers].map(([account, ledger]) => [account, ledger.snapshot]));
          replayTransactions(replay, state.market, relevant, this.manifest, this.realms, block.height, blockTime);
          if (!replay.complete) throw new Error(`Historical reconstruction unavailable: ${replay.reasons.join(' ')}`);
          const owners = new Set([...ledgers.keys(), ...replayOwners(replay), ...relevant.flatMap(tx => tx.accounts)].filter(account => isAddress(account) && !this.realms.has(account)));
          if (owners.size > this.options.maxOwnersPerMarket) throw new Error('Affected holder count exceeds configured index budget.');
          const after = new Map([...owners].map(account => [account, replaySnapshot(replay, id, account, block.height)]));
          for (const account of owners) if (!ledgers.has(account)) {
            // A witnessed market creation establishes zero opening shares; a scan beginning at height 1 alone cannot.
            ledgers.set(account, openingLedger(emptySnapshot(account, id, latest.toString()), state.creationHeight !== null));
          }
          const effects = blockEffects(relevant, state.market, this.manifest, this.realms);
          applyBlockAccounting(ledgers, after, effects, relevant);
          state.priceObserved = replay.priceHeight === block.height;
          registry.set(id, state); commit.markets.push(state); commit.ledgers.push(...ledgers.values()); commit.trades.push(...effects.trades.map(point => ({ marketId: id, point })));
          for (const tx of relevant.filter(tx => tx.success)) for (const [account, before] of previous) {
            if (tx.accounts.includes(account)) continue; const next = after.get(account)!;
            const changedPools = new Set([...Object.keys(before.containers), ...Object.keys(next.containers)].filter(pool => encodeCheckpoint(before.containers[pool]) !== encodeCheckpoint(next.containers[pool])).map(pool => pool.slice(pool.indexOf(':') + 1)));
            const vaultChanged = encodeCheckpoint(before.vault) !== encodeCheckpoint(next.vault);
            const related = tx.actions.some(event => event.packagePath === this.manifest.realms.orderbook && ['AskFilled', 'BidFilled'].includes(event.type) ? changedPools.has(event.attributes.poolId ?? '')
              : vaultChanged && event.packagePath === this.manifest.realms.router && event.type === 'VaultAccountingSnapshot' && event.attributes.marketId === id);
            if (related) tx.accounts.push(account);
          }
        }
        if (registry.size > this.options.maxMarkets) throw new Error('Market count exceeds configured index budget.');
        this.store.commit(commit, status.height); latest = height; blocks++;
      }
      if (latest === targetHeight) {
        const missing = [...catalogue.keys()].filter(id => !registry.has(id));
        if (missing.length) throw new Error(`Historical reconstruction unavailable: ${missing.length} current market(s) have no witnessed creation in the indexed interval. Genesis or a later backfill boundary requires explicit opening evidence; a concurrent creation requires another catch-up pass.`);
      }
      const coverage = this.store.coverage(); this.store.setCoverage({ ...coverage, chainHeight: status.height, throughHeight: latest.toString(), caughtUp: latest === BigInt(status.height), continuous: true, gaps: [], updatedAt: new Date().toISOString() });
      return { blocks, caughtUp: latest === BigInt(status.height) };
    } catch (error) {
      const coverage = this.store.coverage(); this.store.setCoverage({ ...coverage, chainHeight, continuous: false, caughtUp: false, gaps: [(error instanceof Error ? error.message : String(error)).slice(0, 2_000)], updatedAt: new Date().toISOString() }); throw error;
    }
  }
}
function createdMarket(a: Record<string, string>, height: string, time: bigint): LiveMarket {
  if (!/^[a-f0-9]{64}$/.test(a.marketId ?? '') || !/^[a-f0-9]{64}$/.test(a.noId ?? '') || a.collateral !== 'ugnot') throw new Error('Unsupported market creation event.');
  return { id: a.marketId!, yesId: a.marketId!, noId: a.noId!, title: a.marketId!, creator: assertGnoAddress(a.creator!), resolver: assertGnoAddress(a.resolver!), collateralDenom: 'ugnot', closeTime: BigInt(raw(a.close)), resolved: false, outcome: null, open: true, bootstrapped: false, feeId: '', spotYesBps: null, feeBps: null, resolverFeeBps: 0, reserveYes: 0n, reserveNo: 0n, vaultYes: 0n, vaultNo: 0n, book: { yes: { asks: [], bids: [] }, no: { asks: [], bids: [] } }, observedHeight: BigInt(height), observedAt: time };
}
