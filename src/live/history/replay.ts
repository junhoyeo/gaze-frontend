import { record } from '../core/encoding';
import type { DeploymentManifest } from '../core/manifest';
import type { LiveMarket } from '../data/types';
import { emptySnapshot, type AccountSnapshot, type Container, type Side } from './accounting';
import { applyOrderChange, orderChange } from './orders';
import { bookPosition, vaultPosition, type BookPool, type BookCycle, type BookStake, type VaultSide, type VaultStake } from './pool-math';
import type { HistoryTransaction } from './types';
import { raw, isAddress } from './wire';
interface ReplayBook extends BookPool { isYes: boolean; isBid: boolean }
interface ReplayVaultSide extends VaultSide { ownedTime: bigint; unowned: bigint; awarded: boolean; pot: bigint }
interface ReplayVault { budget: Record<string, unknown>; yes: ReplayVaultSide; no: ReplayVaultSide; positions: Record<string, { yes: VaultStake | null; no: VaultStake | null }>; initialized: boolean }
export interface ReplayState {
  version: 1; wallets: Record<string, { yes: bigint; no: bigint; orders?: Record<string, Container> }>;
  books: Record<string, ReplayBook>; vault: ReplayVault | null;
  pools: Record<string, { attributes: Record<string, string>; height: string }>; selectedPool: string | null;
  marketObserved: boolean; priceHeight: string | null; complete: boolean; reasons: string[];
}
export const newReplayState = (): ReplayState => ({ version: 1, wallets: {}, books: {}, vault: null, pools: {}, selectedPool: null, marketObserved: false, priceHeight: null, complete: true, reasons: [] });
const SIDES: Side[] = ['yes', 'no'];
const UINT256_MAX = (1n << 256n) - 1n;
function amount(value: unknown): bigint { const n = BigInt(raw(value)); if (n > UINT256_MAX) throw new Error('Checkpoint amount exceeds uint256.'); return n; }
function scalar(value: unknown): number { const n = amount(value); if (n > 1_000_000n) throw new Error('Checkpoint index exceeds supported resource bound.'); return Number(n); }
function boolean(value: unknown): boolean { if (typeof value !== 'boolean') throw new Error('Checkpoint boolean is malformed.'); return value; }
function attrBoolean(value: string | undefined): boolean { if (value !== 'true' && value !== 'false') throw new Error('Checkpoint boolean attribute is malformed.'); return value === 'true'; }
function json(value: string | undefined): Record<string, unknown> { if (typeof value !== 'string' || value.length > 16_384) throw new Error('Checkpoint JSON exceeds the bounded schema.'); return record(JSON.parse(value), 'Execution checkpoint'); }
function indices(value: unknown, allowTime: boolean): { scale: number; sum: bigint; time?: bigint }[] {
  if (!Array.isArray(value) || value.length > 12) throw new Error('Checkpoint scale deltas exceed the bounded schema.');
  const output = value.map(v => { const r = record(v, 'Checkpoint scale'); return { scale: scalar(r.scale), sum: amount(r.sum), ...(allowTime ? { time: amount(r.time) } : {}) }; });
  if (new Set(output.map(x => x.scale)).size !== output.length) throw new Error('Duplicate checkpoint scale.'); return output;
}
function blankBook(): ReplayBook { return { isYes: true, isBid: false, cycle: '0', inventory: 0n, earned: 0n, claimed: 0n, cycles: {}, positions: {} }; }
function emptySide(): ReplayVaultSide { return { ownedTime: 0n, unowned: 0n, awarded: false, pot: 0n, total: 0n, product: 10n ** 36n, scale: 0, sums: {}, times: {}, collateral: 0n, award: { pot: 0n, exposure: 0n, dt: 0n } }; }
function parseCycle(value: Record<string, unknown>, old?: BookCycle): BookCycle {
  const sums = { ...old?.sums }; for (const i of indices(value.indices, false)) sums[String(i.scale)] = i.sum;
  return { scale: scalar(value.scale), product: amount(value.product), segmentDepth: amount(value.segmentDepth), segmentEarned: amount(value.segmentEarned), earned: amount(value.earned), sums };
}
function parseBookStake(value: Record<string, unknown>): BookStake {
  return { cycle: raw(value.cycle), amount: amount(value.amount), product: amount(value.product), sum: amount(value.sum), scale: scalar(value.scale), taken: amount(value.taken), accrued: amount(value.accrued) };
}
function parseVaultStake(value: unknown): VaultStake | null {
  if (value === null) return null;
  const v = record(value, 'Vault stake checkpoint');
  return { amount: amount(v.amount), product: amount(v.product), sum: amount(v.sum), time: amount(v.time), scale: scalar(v.scale), pending: amount(v.pending), pendingRewards: v.pendingRewards === null ? null : amount(v.pendingRewards), claimed: amount(v.claimed), score: amount(v.score), realized: boolean(v.realized) };
}
function parseVaultSide(v: Record<string, unknown>, previous: ReplayVaultSide): ReplayVaultSide {
  const reset = boolean(v.resetIndices), sums = reset ? {} : { ...previous.sums }, times = reset ? {} : { ...previous.times };
  for (const i of indices(v.indices, true)) { sums[String(i.scale)] = i.sum; times[String(i.scale)] = i.time!; }
  const awarded = boolean(v.awarded);
  const award = v.award === undefined ? { pot: awarded ? amount(v.pot) : 0n, exposure: awarded ? amount(v.ownedTime) : 0n, dt: 0n } : (() => { const a = record(v.award, 'Vault award checkpoint'); return { pot: amount(a.pot), exposure: amount(a.exposure), dt: amount(a.dt) }; })();
  return { ownedTime: amount(v.ownedTime), unowned: amount(v.unowned), awarded, pot: amount(v.pot), total: amount(v.total), product: amount(v.product), scale: scalar(v.scale), collateral: amount(v.collateral), sums, times, award };
}
function uncertain(state: ReplayState, reason: string): void { state.complete = false; if (!state.reasons.includes(reason) && state.reasons.length < 64) state.reasons.push(reason); }
/** Replay successful execution checkpoints. Querying an old height is not an archival state source. */
export function replayTransactions(state: ReplayState, market: LiveMarket, transactions: HistoryTransaction[], manifest: DeploymentManifest, custody: Set<string>, height: string, blockTime: bigint): void {
  const external = (a: string | undefined): a is string => !!a && isAddress(a) && !custody.has(a);
  const wallet = (account: string) => state.wallets[account] ??= { yes: 0n, no: 0n };
  for (const tx of transactions.filter(t => t.success && t.marketIds.includes(market.id))) {
    const bookIds = new Set([...Object.keys(state.books), ...tx.actions.filter(e => e.attributes.marketId === market.id && e.packagePath === manifest.realms.orderbook).map(e => e.attributes.poolId).filter((x): x is string => !!x)]);
    const vaultActivity = tx.actions.some(e => e.packagePath === manifest.realms.router && e.attributes.marketId === market.id && ['VaultDeposit', 'VaultWithdraw', 'ProceedsClaimed', 'BudgetSettled', 'VaultWinningSharesRedeemed', 'MarketFinalized', 'BudgetFunded'].includes(e.type));
    const bookActivity = tx.actions.some(e => e.packagePath === manifest.realms.orderbook && e.attributes.marketId === market.id && !e.type.endsWith('Snapshot'));
    if (vaultActivity && !tx.actions.some(e => e.type === 'VaultAccountingSnapshot' && e.packagePath === manifest.realms.router && e.attributes.marketId === market.id)) uncertain(state, 'Historical vault accounting checkpoints are missing from this deployment.');
    if (bookActivity && !tx.actions.some(e => e.type === 'BookAccountingSnapshot' && e.packagePath === manifest.realms.orderbook && e.attributes.marketId === market.id)) uncertain(state, 'Historical maker accounting checkpoints are missing from this deployment.');
    for (const event of tx.actions) {
      const a = event.attributes;
      const ammPath = manifest.realms.amm ?? manifest.realms.pamm.replace(/\/pamm$/, '/amm');
      if (event.packagePath === ammPath && event.type === 'PoolSnapshot' && a.marketId === market.id) {
        if (a.version !== '1' || !a.poolId) throw new Error('Unsupported pool price checkpoint.');
        state.pools[a.poolId] = { attributes: a, height: tx.height };
      }
      if (event.packagePath === manifest.realms.pamm && a.marketId === market.id) {
        if (event.type === 'Closed') market.closeTime = amount(a.closedAt);
        if (event.type === 'Resolved') { market.resolved = true; market.outcome = attrBoolean(a.outcome); }
      }
      if (event.packagePath === manifest.realms.shares && ['ShareMint', 'ShareBurn', 'ShareTransfer'].includes(event.type)) {
        if (a.version !== '1') { uncertain(state, 'Unsupported share ownership event version.'); continue; }
        const side = a.tokenId === market.yesId ? 'yes' : a.tokenId === market.noId ? 'no' : null; if (!side) continue;
        const quantity = amount(a.amount);
        if (external(a.from)) { const w = wallet(a.from); if (w[side] < quantity) { uncertain(state, 'Share events begin after the source account opening balance.'); w[side] = 0n; } else w[side] -= quantity; }
        if (external(a.to)) wallet(a.to)[side] += quantity;
      }
      if (event.packagePath === manifest.realms.pmrouter && a.marketId === market.id) {
        const change = orderChange(event);
        if (change && external(change.owner)) applyOrderChange(wallet(change.owner).orders ??= {}, event, change);
      }
      if (event.packagePath === manifest.realms.orderbook && bookIds.has(a.poolId ?? '') && ['BookAccountingSnapshot', 'BookCycleSnapshot', 'BookPositionSnapshot'].includes(event.type)) {
        if (a.version !== '1') throw new Error('Unsupported book checkpoint version.');
        const id = a.poolId!; const pool = state.books[id] ??= blankBook();
        if (event.type === 'BookCycleSnapshot') { const cycle = raw(a.cycle); pool.cycles[cycle] = parseCycle(json(a.state), pool.cycles[cycle]); }
        if (event.type === 'BookAccountingSnapshot') {
          if (a.marketId !== market.id) continue;
          pool.isYes = attrBoolean(a.isYes); pool.isBid = attrBoolean(a.isBid);
          const level = json(a.level); pool.cycle = raw(level.cycle); pool.inventory = amount(level.inventory); pool.earned = amount(level.earned); pool.claimed = amount(level.claimed);
          pool.cycles[pool.cycle] = parseCycle(json(a.live), pool.cycles[pool.cycle]);
        }
        if (event.type === 'BookPositionSnapshot' && external(a.owner)) { pool.positions[a.owner] = parseBookStake(json(a.state)); wallet(a.owner); }
      }
      if (event.packagePath === manifest.realms.router && a.marketId === market.id && ['VaultAccountingSnapshot', 'VaultPositionSnapshot'].includes(event.type)) {
        if (a.version !== '1') throw new Error('Unsupported vault checkpoint version.');
        const vault = state.vault ??= { budget: {}, yes: emptySide(), no: emptySide(), positions: {}, initialized: false };
        if (event.type === 'VaultAccountingSnapshot') { vault.budget = json(a.budget); if (a.poolId) state.selectedPool = a.poolId; if (a.feeId) market.feeId = a.feeId; market.bootstrapped = true; vault.yes = parseVaultSide(json(a.yes), vault.yes); vault.no = parseVaultSide(json(a.no), vault.no); vault.initialized = true; }
        if (event.type === 'VaultPositionSnapshot' && external(a.owner)) {
          if (a.exists === 'false') delete vault.positions[a.owner];
          else { if (a.exists !== 'true') throw new Error('Malformed vault position existence.'); vault.positions[a.owner] = { yes: parseVaultStake(JSON.parse(a.yes ?? 'null')), no: parseVaultStake(JSON.parse(a.no ?? 'null')) }; }
          wallet(a.owner);
        }
      }
    }
  }
  refreshPriceAndAwards(state, market, height, blockTime);
}
export function replayOwners(state: ReplayState): string[] { return [...new Set([...Object.keys(state.wallets), ...Object.values(state.books).flatMap(p => Object.keys(p.positions)), ...Object.keys(state.vault?.positions ?? {})])]; }
export function replaySnapshot(state: ReplayState, marketId: string, account: string, height: string): AccountSnapshot {
  const snapshot = emptySnapshot(account, marketId, height), wallet = state.wallets[account]; snapshot.yes = wallet?.yes ?? 0n; snapshot.no = wallet?.no ?? 0n;
  for (const [id, bucket] of Object.entries(wallet?.orders ?? {})) {
    snapshot.containers[id] = { ...bucket };
    snapshot[bucket.side] += bucket.bid ? bucket.pending : bucket.inventory;
    snapshot.collateral += bucket.bid ? bucket.inventory : bucket.pending;
  }
  for (const [poolId, pool] of Object.entries(state.books)) {
    const stake = pool.positions[account]; if (!stake) continue;
    const { remaining, pending } = bookPosition(pool, stake), side = pool.isYes ? 'yes' : 'no';
    snapshot.containers[`${pool.isBid ? 'bid' : 'ask'}:${poolId}`] = { side, bid: pool.isBid, inventory: remaining, pending };
    snapshot[side] += pool.isBid ? pending : remaining; snapshot.collateral += pool.isBid ? remaining : pending;
  }
  const position = state.vault?.positions[account];
  if (position) {
    if (!state.vault!.initialized) throw new Error('Owner vault checkpoint has no corresponding global accounting state.');
    for (const side of SIDES) { const stake = position[side]; if (!stake) continue; const view = vaultPosition(state.vault![side], stake); snapshot[side] += view.shares; snapshot.collateral += view.claimable; snapshot.vault[side] = { shares: view.shares, proceeds: view.proceeds, rewards: view.rewards }; }
  }
  return snapshot;
}

function refreshPriceAndAwards(state: ReplayState, market: LiveMarket, height: string, blockTime: bigint): void {
  const pool = state.selectedPool ? state.pools[state.selectedPool] : undefined;
  if (pool) {
    const a = pool.attributes, yes0 = attrBoolean(a.yesIsToken0);
    if ((yes0 ? a.id0 : a.id1) !== market.yesId || (yes0 ? a.id1 : a.id0) !== market.noId) throw new Error('AMM checkpoint tokens differ from market outcomes.');
    const price = amount(a.spotYesBps); if (price > 10000n) throw new Error('AMM checkpoint price exceeds one.');
    market.reserveYes = amount(yes0 ? a.reserve0 : a.reserve1); market.reserveNo = amount(yes0 ? a.reserve1 : a.reserve0);
    market.spotYesBps = attrBoolean(a.liquid) ? Number(price) : null;
    // Created/Closed events own close time; a stale pool cannot undo an early close.
    market.feeId = a.feeId ?? market.feeId;
    state.marketObserved = true;
    if (pool.height === height) state.priceHeight = height;
  }
  market.observedHeight = BigInt(height); market.observedAt = blockTime; market.open = !market.resolved && blockTime < market.closeTime;
  const vault = state.vault; if (!vault?.initialized) return;
  const budget = vault.budget;
  if (boolean(budget.frozen)) { for (const side of SIDES) vault[side].award = { pot: vault[side].pot, exposure: vault[side].ownedTime, dt: 0n }; return; }
  if (blockTime < market.closeTime) { for (const side of SIDES) vault[side].award = { pot: 0n, exposure: 0n, dt: 0n }; return; }
  const start = amount(budget.start), last = amount(budget.last), close = market.closeTime, duration = close > start ? close - start : 0n;
  const dt = close > last ? close - last : 0n;
  const exposure = (side: ReplayVaultSide) => side.ownedTime + (side.total * (10n ** 36n) - side.unowned) * dt;
  const yesL = exposure(vault.yes), noL = exposure(vault.no);
  let price = 5000n;
  if (boolean(budget.priced) && duration > 0n) {
    if (!pool) throw new Error('Unfrozen vault award lacks its price accumulator checkpoint.');
    const a = pool.attributes;
    if (a.probabilityScale !== '1000000000000000000') throw new Error('Unsupported price accumulator scale.');
    const lastTime = amount(a.lastTime);
    let end: bigint;
    if (lastTime <= close) end = amount(a.yesCumulative) + (attrBoolean(a.liquid) ? amount(a.yesProbability) * (close - lastTime) : 0n);
    else { if (amount(a.close) !== close) throw new Error('Pool close accumulator does not match the executed market close.'); end = amount(a.cumulativeAtClose); }
    const baseline = amount(budget.baseline);
    if (end < baseline) throw new Error('Price accumulator precedes the vault baseline.');
    price = (end - baseline) * 10000n / (duration * (10n ** 18n));
    if (price < 1n) price = 1n; if (price > 9999n) price = 9999n;
  }
  const yesA = duration > 0n ? yesL / duration : 0n, noA = duration > 0n ? noL / duration : 0n, floor = 10n ** 18n;
  const qualifiesYes = yesA >= floor, qualifiesNo = noA >= floor, available = amount(budget.amount);
  let yesPot = 0n, noPot = 0n;
  if (qualifiesYes && qualifiesNo) { yesPot = available * (yesA * price) / (yesA * price + noA * (10000n - price)); noPot = available - yesPot; }
  else if (qualifiesYes) yesPot = available; else if (qualifiesNo) noPot = available;
  vault.yes.award = { pot: yesPot, exposure: yesL, dt }; vault.no.award = { pot: noPot, exposure: noL, dt };
}
