import { assertGnoAddress, record } from '../core/encoding';
import type { DeploymentManifest } from '../core/manifest';
import type { HistoryAccount, HistoryCoverage, HistoryIdentity, HistoryMarket, HistoryPosition, HistoryStatus, HistoryTransaction } from './types';

const uint = /^(0|[1-9]\d*)$/;
const signed = /^(0|-?[1-9]\d*)$/;
const hash = /^[A-Fa-f0-9]{64}$/;
const market = /^[a-f0-9]{64}$/;

/** Optional public read service. Its identity must match the live deployment. */
export class HistoryClient {
  private readonly base: string;
  constructor(private readonly manifest: DeploymentManifest, historyUrl: string, private readonly fetcher: typeof fetch = globalThis.fetch.bind(globalThis)) {
    this.base = normalizeHistoryUrl(historyUrl);
    if (!manifest.anchor) throw new Error('History requires an immutable deployment anchor.');
  }
  async status(signal?: AbortSignal): Promise<HistoryStatus> {
    const value = await this.read('/v1/status', signal);
    for (const key of ['indexedTransactions', 'indexedMarkets', 'indexedAccounts']) count(value[key], key);
    if (value.accountingMethod !== 'block-weighted-average-v1' || value.balanceAuthority !== 'configured-gno-rpc') throw new Error('Unsupported history accounting contract.');
    return value as unknown as HistoryStatus;
  }
  async account(account: string, options: { marketId?: string; cursor?: string; positionsCursor?: string; limit?: number; signal?: AbortSignal } = {}): Promise<HistoryAccount> {
    assertGnoAddress(account);
    const query = new URLSearchParams({ limit: String(pageLimit(options.limit)) });
    if (options.marketId) { assertMarket(options.marketId); query.set('market', options.marketId); }
    if (options.cursor) query.set('cursor', options.cursor);
    if (options.positionsCursor) query.set('positionsCursor', options.positionsCursor);
    const value = await this.read(`/v1/accounts/${encodeURIComponent(account)}?${query}`, options.signal);
    if (value.account !== account || !Array.isArray(value.transactions) || value.transactions.length > pageLimit(options.limit) || !Array.isArray(value.positions) || value.positions.length > pageLimit(options.limit)) throw new Error('Invalid account history page.');
    for (const item of value.transactions) {
      const tx = validateTransaction(item);
      if (!tx.accounts.includes(account) || (options.marketId && !tx.marketIds.includes(options.marketId))) throw new Error('History transaction does not match the requested account or market.');
    }
    for (const item of value.positions) {
      const p = validatePosition(item, account);
      if (options.marketId && p.marketId !== options.marketId) throw new Error('History position does not match the requested market.');
    }
    cursor(value.nextCursor); cursor(value.positionsNextCursor);
    if ((value.nextCursor !== null && value.nextCursor === options.cursor) || (value.positionsNextCursor !== null && value.positionsNextCursor === options.positionsCursor)) throw new Error('History page cursor did not advance.');
    const totals = record(value.totals, 'History fees');
    for (const key of ['gasFeeRaw', 'storageDepositRaw', 'storageRefundRaw']) decimal(totals[key]);
    if (typeof totals.feeHistoryComplete !== 'boolean') throw new Error('Invalid fee-history completeness.');
    return value as unknown as HistoryAccount;
  }
  async market(marketId: string, options: { cursor?: string; tradesCursor?: string; limit?: number; signal?: AbortSignal } = {}): Promise<HistoryMarket> {
    assertMarket(marketId);
    const query = new URLSearchParams({ limit: String(pageLimit(options.limit)) });
    if (options.cursor) query.set('cursor', options.cursor);
    if (options.tradesCursor) query.set('tradesCursor', options.tradesCursor);
    const value = await this.read(`/v1/markets/${marketId}?${query}`, options.signal);
    if (value.marketId !== marketId || value.interpolation !== 'step' || !Array.isArray(value.points) || value.points.length > pageLimit(options.limit) || !Array.isArray(value.trades) || value.trades.length > pageLimit(options.limit)) throw new Error('Invalid market-history page.');
    for (const item of value.points) {
      const p = record(item, 'Historical point'); decimal(p.height); timestamp(p.timestamp);
      for (const key of ['reserveYesRaw', 'reserveNoRaw']) decimal(p[key]);
      if (p.spotYesBps !== null && (!Number.isInteger(p.spotYesBps) || Number(p.spotYesBps) < 0 || Number(p.spotYesBps) > 10_000)) throw new Error('Invalid historical spot.');
      if (typeof p.resolved !== 'boolean' || (p.outcome !== null && typeof p.outcome !== 'boolean') || p.source !== 'committed-state') throw new Error('Invalid historical market state.');
    }
    for (const item of value.trades) {
      const t = record(item, 'Historical trade');
      if (typeof t.hash !== 'string' || !hash.test(t.hash) || t.source !== 'executed-receipt' || !['buy', 'sell', 'mint-vault'].includes(String(t.action)) || !['yes', 'no'].includes(String(t.outcome))) throw new Error('Invalid historical trade.');
      count(t.transactionIndex, 'trade transaction index'); count(t.receiptIndex, 'trade receipt index');
      decimal(t.height); timestamp(t.timestamp); assertGnoAddress(String(t.account)); assertGnoAddress(String(t.recipient));
      for (const key of ['collateralRaw', 'sharesRaw', 'averagePriceNumerator', 'averagePriceDenominator', 'oppositeVaultSharesRaw']) decimal(t[key]);
      if (!['directional-execution', 'combined-input-ratio'].includes(String(t.priceKind)) || (t.priceKind === 'directional-execution' && t.oppositeVaultSharesRaw !== '0')) throw new Error('Invalid historical price semantics.');
      if (t.averagePriceNumerator !== t.collateralRaw || t.averagePriceDenominator !== t.sharesRaw) throw new Error('Historical receipt ratio does not reconcile.');
      if (t.averagePriceDenominator === '0') throw new Error('A zero-share trade has no average price.');
    }
    cursor(value.nextCursor); cursor(value.tradesNextCursor);
    if ((value.nextCursor !== null && value.nextCursor === options.cursor) || (value.tradesNextCursor !== null && value.tradesNextCursor === options.tradesCursor)) throw new Error('Market history cursor did not advance.');
    return value as unknown as HistoryMarket;
  }
  private async read(path: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const response = await this.fetcher(this.base + path, { cache: 'no-store', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000), credentials: 'omit' });
    if (!response.ok) throw new Error(`History service request failed (${response.status}).`);
    const body = await limitedBody(response);
    const value = record(JSON.parse(body), 'History response');
    validateIdentity(value.identity, this.manifest); validateCoverage(value.coverage);
    return value;
  }
}

export function normalizeHistoryUrl(value: string): string {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) throw new Error('History URL must use HTTPS, or local HTTP, without credentials or query parameters.');
  return url.toString().replace(/\/$/, '');
}

export function validateIdentity(value: unknown, manifest: DeploymentManifest): HistoryIdentity {
  const id = record(value, 'History identity'), anchor = record(id.anchor, 'History anchor');
  if (id.schemaVersion !== 1 || id.deploymentId !== manifest.deploymentId || id.chainId !== manifest.chainId || id.protocolRevision !== manifest.protocolRevision || id.gnoRevision !== manifest.gnoRevision
    || !manifest.anchor || anchor.height !== manifest.anchor.height || typeof anchor.blockHash !== 'string' || anchor.blockHash.toUpperCase() !== manifest.anchor.blockHash.toUpperCase()) throw new Error('History belongs to a different deployment.');
  return id as unknown as HistoryIdentity;
}
function validateCoverage(value: unknown): HistoryCoverage {
  const c = record(value, 'History coverage');
  for (const key of ['fromHeight', 'throughHeight', 'chainHeight']) decimal(c[key]);
  if (typeof c.continuous !== 'boolean' || typeof c.caughtUp !== 'boolean' || !Array.isArray(c.gaps) || c.gaps.length > 100 || !c.gaps.every(x => typeof x === 'string' && x.length <= 2_000)) throw new Error('Invalid history coverage.');
  if (BigInt(c.fromHeight as string) < 1n || BigInt(c.throughHeight as string) < BigInt(c.fromHeight as string) - 1n || (c.caughtUp && (!c.continuous || c.throughHeight !== c.chainHeight || c.gaps.length))) throw new Error('Inconsistent history coverage.');
  timestamp(c.updatedAt);
  return c as unknown as HistoryCoverage;
}
function validateTransaction(value: unknown): HistoryTransaction {
  const tx = record(value, 'History transaction');
  if (typeof tx.hash !== 'string' || !hash.test(tx.hash) || typeof tx.success !== 'boolean' || (tx.error !== null && typeof tx.error !== 'string') || typeof tx.memo !== 'string' || typeof tx.txBytes !== 'string') throw new Error('Invalid history transaction.');
  decimal(tx.height); timestamp(tx.timestamp); count(tx.index, 'transaction index');
  for (const key of ['storageDepositRaw', 'storageRefundRaw']) decimal(tx[key]);
  if (tx.gasFeeRaw !== null) decimal(tx.gasFeeRaw);
  for (const key of ['callers', 'accounts']) { if (!Array.isArray(tx[key]) || (tx[key] as unknown[]).length > 10_000) throw new Error('Invalid history participants.'); for (const a of tx[key] as unknown[]) assertGnoAddress(String(a)); }
  if (!Array.isArray(tx.marketIds) || tx.marketIds.length > 1_000) throw new Error('Invalid history markets.');
  tx.marketIds.forEach(x => assertMarket(String(x)));
  if (!Array.isArray(tx.calls) || tx.calls.length > 1_000 || !Array.isArray(tx.actions) || tx.actions.length > 10_000) throw new Error('Invalid history calls/actions.');
  for (const call of tx.calls) {
    const c = record(call, 'History native call');
    if (typeof c.type !== 'string' || c.type.length > 300) throw new Error('Invalid native call type.');
    if (c.caller !== undefined) assertGnoAddress(String(c.caller));
    for (const key of ['packagePath', 'functionName']) if (c[key] !== undefined && (typeof c[key] !== 'string' || c[key].length > 1_000)) throw new Error('Invalid native call name.');
    if (c.args !== undefined && (!Array.isArray(c.args) || c.args.length > 1_000 || !c.args.every(x => typeof x === 'string' && x.length <= 100_000))) throw new Error('Invalid native call arguments.');
    if (c.sendRaw !== undefined) decimal(c.sendRaw);
  }
  for (const action of tx.actions) {
    const a = record(action, 'History action'); if (typeof a.type !== 'string' || typeof a.packagePath !== 'string') throw new Error('Invalid history action.');
    const attrs = record(a.attributes, 'History action attributes'); if (!Object.values(attrs).every(x => typeof x === 'string')) throw new Error('Invalid history attributes.');
  }
  return tx as unknown as HistoryTransaction;
}
function validatePosition(value: unknown, account: string): HistoryPosition {
  const p = record(value, 'History position'); assertMarket(String(p.marketId));
  if (p.account !== account || p.method !== 'block-weighted-average-v1' || typeof p.basisKnown !== 'boolean' || typeof p.active !== 'boolean' || typeof p.chainCostAttributionComplete !== 'boolean') throw new Error('Invalid indexed position.');
  for (const key of ['asOfHeight', 'yesRaw', 'noRaw', 'collateralRaw', 'gasFeeRaw', 'storageDepositRaw', 'storageRefundRaw']) decimal(p[key]);
  for (const key of ['yesCostBasisRaw', 'noCostBasisRaw', 'remainingCostBasisRaw', 'markedShareValueRaw', 'markedPositionValueRaw', 'rewardsEarnedRaw']) if (p[key] !== null) decimal(p[key]);
  for (const key of ['realizedPnlRaw', 'unrealizedPnlRaw']) if (p[key] !== null) decimal(p[key], true);
  for (const key of ['reasons', 'accountingNotes']) if (!Array.isArray(p[key]) || !(p[key] as unknown[]).every(x => typeof x === 'string')) throw new Error('Invalid accounting provenance.');
  const known = p.yesCostBasisRaw !== null && p.noCostBasisRaw !== null && p.remainingCostBasisRaw !== null;
  if (p.basisKnown !== known || (known && BigInt(p.yesCostBasisRaw as string) + BigInt(p.noCostBasisRaw as string) !== BigInt(p.remainingCostBasisRaw as string))) throw new Error('History cost basis does not reconcile.');
  if ((p.remainingCostBasisRaw !== null && !known) || (!known && p.unrealizedPnlRaw !== null)) throw new Error('Unknown history basis cannot expose exact aggregate basis or unrealized P&L.');
  if (!known && !(p.reasons as unknown[]).length) throw new Error('Unknown history basis needs provenance.');
  return p as unknown as HistoryPosition;
}
function assertMarket(value: string): void { if (!market.test(value)) throw new Error('Invalid market ID.'); }
function decimal(value: unknown, negative = false): void { if (typeof value !== 'string' || value.length > 80 || !(negative ? signed : uint).test(value)) throw new Error('History amount must be an exact canonical decimal string.'); }
function count(value: unknown, label: string): void { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error(`Invalid ${label}.`); }
function timestamp(value: unknown): void { if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('Invalid history timestamp.'); }
function cursor(value: unknown): void { if (value !== null && (typeof value !== 'string' || value.length === 0 || value.length > 300)) throw new Error('Invalid history cursor.'); }
function pageLimit(value = 50): number { if (!Number.isInteger(value) || value < 1 || value > 100) throw new Error('History page limit must be 1–100.'); return value; }

async function limitedBody(response: Response): Promise<string> {
  if (!response.body) throw new Error('History service returned no response body.');
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) { const result = await reader.read(); if (result.done) break; size += result.value.byteLength; if (size > 4_000_000) { await reader.cancel(); throw new Error('History service exceeded the response limit.'); } chunks.push(result.value); }
  } finally { reader.releaseLock(); }
  const all = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder('utf-8', { fatal: true }).decode(all);
}
