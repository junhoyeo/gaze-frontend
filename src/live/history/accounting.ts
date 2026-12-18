import type { DeploymentManifest } from '../core/manifest';
import { decodeRouteQuote } from '../data/schema';
import type { LiveMarket, LivePosition, VaultAccounting, BookPosition, RouteQuote } from '../data/types';
import type { HistoryPosition, HistoryTransaction, HistoricalTradePoint } from './types';
import { isAddress, raw } from './wire';
import { orderBucket, orderChange } from './orders';

export type Side = 'yes' | 'no';
export interface Container { side: Side; bid: boolean; inventory: bigint; pending: bigint }
export interface AccountSnapshot {
  account: string; marketId: string; height: string;
  yes: bigint; no: bigint; collateral: bigint;
  containers: Record<string, Container>;
  vault: Record<Side, { shares: bigint; proceeds: bigint | null; rewards: bigint | null }>;
}
export interface Lot { quantity: bigint; cost: bigint | null }
export interface Ledger {
  account: string; marketId: string; yes: Lot; no: Lot;
  realized: bigint | null; rewards: bigint | null;
  gas: bigint; storage: bigint; refund: bigint; feesComplete: boolean;
  reasons: string[]; snapshot: AccountSnapshot;
}
export type Acquisition = { account: string; side: Side; quantity: bigint; cost: bigint | null; reason?: string };
export type Disposal = { account: string; side: Side; quantity: bigint; proceeds: bigint | null; reason?: string };
export type OwnershipTransfer = { from: string; to: string; side: Side; quantity: bigint };
interface Flux { inventoryIn: bigint; inventoryOut: bigint; pendingOut: bigint; rewardOut: bigint }
export interface BlockEffects {
  acquisitions: Acquisition[]; disposals: Disposal[]; transfers: OwnershipTransfer[];
  flux: Map<string, Flux>; uncertain: Map<string, Set<string>>; trades: HistoricalTradePoint[];
}
const SIDES: Side[] = ['yes', 'no'];
const ZERO_FLUX = (): Flux => ({ inventoryIn: 0n, inventoryOut: 0n, pendingOut: 0n, rewardOut: 0n });
const key = (account: string, container: string) => `${account}/${container}`;
export const emptySnapshot = (account: string, marketId: string, height: string): AccountSnapshot => ({ account, marketId, height, yes: 0n, no: 0n, collateral: 0n, containers: {}, vault: { yes: { shares: 0n, proceeds: 0n, rewards: 0n }, no: { shares: 0n, proceeds: 0n, rewards: 0n } } });

/** Authoritative share totals include custody; moving into a vault or a book is not a sale. */
export function makeSnapshot(position: LivePosition, vault: VaultAccounting, book: BookPosition[]): AccountSnapshot {
  if (position.account !== vault.account || position.marketId !== vault.marketId) throw new Error('History snapshot identity mismatch.');
  if (position.claimable !== vault.claimable || position.claimableProceeds !== vault.proceeds || position.rewards !== vault.rewards) throw new Error('History snapshot vault amounts differ.');
  const snapshot = emptySnapshot(position.account, position.marketId, position.observedHeight.toString());
  snapshot.yes = position.walletYes + position.vaultYes; snapshot.no = position.walletNo + position.vaultNo;
  snapshot.collateral = position.claimable;
  snapshot.vault = { yes: { shares: position.vaultYes, proceeds: vault.yes.proceeds, rewards: vault.yes.rewards }, no: { shares: position.vaultNo, proceeds: vault.no.proceeds, rewards: vault.no.rewards } };
  for (const p of book.filter(p => p.marketId === position.marketId)) {
    const side = p.isYes ? 'yes' : 'no';
    const id = `${p.isBid ? 'bid' : 'ask'}:${p.poolId}`;
    if (snapshot.containers[id]) throw new Error('Duplicate maker position in complete snapshot.');
    snapshot.containers[id] = { side, bid: p.isBid, inventory: p.remaining, pending: p.claimable };
    snapshot[side] += p.isBid ? p.claimable : p.remaining;
    snapshot.collateral += p.isBid ? p.remaining : p.claimable;
  }
  if (position.ordersTruncated) throw new Error('Individual order snapshot is incomplete.');
  const seen = new Set<string>();
  for (const order of position.orders ?? []) {
    if (order.marketId !== position.marketId || order.account !== position.account || seen.has(order.id)) throw new Error('Invalid or duplicate individual order in snapshot.');
    seen.add(order.id);
    const side = order.isYes ? 'yes' : 'no', bid = order.isBid;
    const bucket = snapshot.containers[orderBucket(side, bid)] ??= { side, bid, inventory: 0n, pending: 0n };
    bucket.inventory += order.remaining; bucket.pending += order.claimable;
    snapshot[side] += bid ? order.claimable : order.remaining;
    snapshot.collateral += bid ? order.remaining : order.claimable;
  }
  return snapshot;
}

export function openingLedger(snapshot: AccountSnapshot, complete: boolean): Ledger {
  const known = complete && snapshot.yes === 0n && snapshot.no === 0n && snapshot.collateral === 0n;
  return { account: snapshot.account, marketId: snapshot.marketId,
    yes: { quantity: snapshot.yes, cost: snapshot.yes === 0n ? 0n : null }, no: { quantity: snapshot.no, cost: snapshot.no === 0n ? 0n : null },
    realized: known ? 0n : null, rewards: known ? 0n : null, gas: 0n, storage: 0n, refund: 0n, feesComplete: complete,
    reasons: known ? [] : ['Opening history or acquisition basis is unavailable.'], snapshot };
}

/** Normalize only events from explicitly configured realms. Receipts suppress nested taker events. */
export function blockEffects(transactions: HistoryTransaction[], market: LiveMarket, manifest: DeploymentManifest, realmAccounts: Set<string>): BlockEffects {
  const result: BlockEffects = { acquisitions: [], disposals: [], transfers: [], flux: new Map(), uncertain: new Map(), trades: [] };
  const external = (account: string | undefined): account is string => !!account && isAddress(account) && !realmAccounts.has(account);
  const getFlux = (account: string, id: string) => { const k = key(account, id); if (!result.flux.has(k)) result.flux.set(k, ZERO_FLUX()); return result.flux.get(k)!; };
  const transfer = (from: string, to: string, side: Side, quantity: bigint) => {
    if (from !== to && quantity > 0n && external(from) && external(to)) result.transfers.push({ from, to, side, quantity });
  };
  const acquire = (account: string, side: Side, quantity: bigint, cost: bigint | null, reason?: string) => { if (external(account) && quantity > 0n) result.acquisitions.push({ account, side, quantity, cost, reason }); };
  const dispose = (account: string, side: Side, quantity: bigint, proceeds: bigint | null, reason?: string) => { if (external(account) && (quantity > 0n || proceeds !== 0n)) result.disposals.push({ account, side, quantity, proceeds, reason }); };
  const pair = (account: string, quantity: bigint, cost: bigint) => { acquire(account, 'yes', quantity, (cost + 1n) / 2n); acquire(account, 'no', quantity, cost / 2n); };
  const n = (attributes: Record<string, string>, field: string) => BigInt(raw(attributes[field]));
  for (const tx of transactions.filter(tx => tx.success && tx.marketIds.includes(market.id))) {
    const receipts: RouteQuote[] = tx.actions.filter(e => e.packagePath === manifest.realms.router && e.type === 'TradeReceipt')
      .map(e => decodeRouteQuote(JSON.parse(e.attributes.receipt ?? '')));
    if (receipts.some(r => r.kind !== 'receipt')) throw new Error('Execution history cannot use an estimated quote.');
    const routedOrders = receipts.filter(r => r.marketId === market.id).flatMap(r => (r.bookFills ?? [])
      .filter(fill => fill.venue === 'orders').map(fill => ({ ...fill, bid: r.action === 'sell', yes: r.buyYes })));
    let orderIndex = 0;
    for (let receiptIndex = 0; receiptIndex < receipts.length; receiptIndex++) {
      const receipt = receipts[receiptIndex]!; if (receipt.marketId !== market.id) continue;
      const selected = receipt.buyYes ? 'yes' : 'no', opposite = receipt.buyYes ? 'no' : 'yes';
      if (receipt.action === 'sell') {
        const returned = receipt.buyYes ? receipt.returnedYes! : receipt.returnedNo!;
        const oppositeReturned = receipt.buyYes ? receipt.returnedNo! : receipt.returnedYes!;
        dispose(receipt.account, selected, receipt.inputShares - returned, oppositeReturned > 0n ? null : receipt.collateralOut, oppositeReturned > 0n ? 'Returned opposite shares leave the sale cost allocation and realized P&L unknown.' : undefined);
        if (oppositeReturned > 0n) acquire(receipt.account, opposite, oppositeReturned, null, 'The AMM sale returned opposite shares without an independently observed acquisition-cost allocation.');
      } else {
        const mintCost = receipt.allocations.find(a => a.venue === 'mint')?.collateral ?? 0n;
        const oppositeCost = receipt.buyYes ? mintCost / 2n : (mintCost + 1n) / 2n;
        acquire(receipt.recipient, selected, receipt.desiredShares, receipt.inputCollateral - receipt.refund - oppositeCost);
        acquire(receipt.recipient, opposite, receipt.vault.oppositeShares, oppositeCost);
      }
      const shares = receipt.action === 'sell' ? receipt.inputShares - (receipt.buyYes ? receipt.returnedYes! : receipt.returnedNo!) : receipt.desiredShares;
      const collateral = receipt.action === 'sell' ? receipt.collateralOut : receipt.inputCollateral - receipt.refund;
      // Combined mint-and-vault has two assets; this point is a receipt ratio, not a directional return forecast.
      if (shares > 0n) result.trades.push({ hash: tx.hash, transactionIndex: tx.index, receiptIndex, height: tx.height, timestamp: tx.timestamp, account: receipt.account, recipient: receipt.recipient, action: receipt.action,
        outcome: selected, collateralRaw: collateral.toString(), sharesRaw: shares.toString(), averagePriceNumerator: collateral.toString(), averagePriceDenominator: shares.toString(), priceKind: receipt.vault.oppositeShares > 0n ? 'combined-input-ratio' : 'directional-execution', oppositeVaultSharesRaw: receipt.vault.oppositeShares.toString(), source: 'executed-receipt' });
    }
    for (const event of tx.actions) {
      const a = event.attributes;
      if (event.packagePath === manifest.realms.shares && event.type === 'ShareTransfer') {
        const side = a.tokenId === market.yesId ? 'yes' : a.tokenId === market.noId ? 'no' : null;
        if (side && external(a.from) && external(a.to)) transfer(a.from!, a.to!, side, n(a, 'amount'));
        continue;
      }
      const eventMarket = a.marketId ?? (a.id === market.yesId || a.id === market.noId ? market.id : null);
      if (eventMarket !== market.id) continue;
      const caller = a.caller ?? a.user ?? '', recipient = a.recipient ?? (isAddress(a.to ?? '') ? a.to! : a.user ?? caller);
      const side: Side = a.isYes === 'true' ? 'yes' : 'no';
      const covered = receipts.some(r => r.marketId === market.id) && !external(caller);
      if (event.packagePath === manifest.realms.pmrouter) {
        const order = orderChange(event);
        if (!order) continue;
        const { owner, bid, inventory, pending, shares, collateral } = order;
        const flux = getFlux(owner, order.id);
        if (event.type === 'OrderPlaced') {
          flux.inventoryIn += inventory;
          if (!bid) transfer(a.caller!, owner, side, shares);
        } else if (event.type === 'OrderCancelled') {
          flux.inventoryOut += inventory;
          if (!bid) transfer(owner, a.to!, side, shares);
        } else if (event.type === 'ProceedsClaimed') {
          flux.pendingOut += pending;
          if (bid) transfer(owner, a.to!, side, shares);
        } else if (external(a.taker)) {
          // A direct FillOrder may share a tx with a routed execution. Its
          // taker is not covered by the receipt, even for the same market.
          if (bid) dispose(a.taker, side, shares, collateral);
          else acquire(a.to!, side, shares, collateral);
        } else {
          const fill = routedOrders[orderIndex++];
          if (!fill || fill.orderHash !== a.orderHash || fill.bid !== bid || fill.yes !== (side === 'yes')
            || fill.shares !== shares || fill.collateral !== collateral) throw new Error('Individual order fill differs from route receipt.');
        }
        continue;
      }
      if (event.packagePath === manifest.realms.orderbook) {
        const id = `${a.isBid === 'true' ? 'bid' : 'ask'}:${a.poolId ?? a.bidPoolId}`;
        if (['SharesDeposited', 'SharesWithdrawn', 'ProceedsClaimed', 'BidPoolCreated', 'BidSharesClaimed', 'BidCollateralWithdrawn', 'PositionMigrated', 'MintAndPool'].includes(event.type) && (!a.poolId || !a.isYes)) {
          addReason(result, external(caller) ? caller : recipient, 'A legacy maker event is missing pool/side attribution.'); continue;
        }
        if (event.type === 'SharesDeposited') { getFlux(recipient, id).inventoryIn += n(a, 'shares'); transfer(caller, recipient, side, n(a, 'shares')); }
        if (event.type === 'SharesWithdrawn') { getFlux(caller, id).inventoryOut += n(a, 'shares'); transfer(caller, recipient, side, n(a, 'shares')); }
        if (event.type === 'ProceedsClaimed') getFlux(caller, id).pendingOut += n(a, 'collateral');
        if (event.type === 'BidPoolCreated') getFlux(recipient, id).inventoryIn += n(a, 'collateral');
        if (event.type === 'BidSharesClaimed') { getFlux(caller, id).pendingOut += n(a, 'shares'); transfer(caller, recipient, side, n(a, 'shares')); }
        if (event.type === 'BidCollateralWithdrawn') getFlux(caller, id).inventoryOut += n(a, 'collateral');
        if (event.type === 'PositionMigrated') {
          getFlux(caller, id).inventoryOut += n(a, 'amount');
          getFlux(recipient, `${a.isBid === 'true' ? 'bid' : 'ask'}:${a.newPoolId}`).inventoryIn += n(a, 'amount');
          if (a.isBid !== 'true') transfer(caller, recipient, side, n(a, 'amount'));
        }
        if (event.type === 'MintAndPool') { pair(recipient, n(a, 'collateral'), n(a, 'collateral')); getFlux(recipient, id).inventoryIn += n(a, 'collateral'); }
        if (!covered && external(caller)) {
          if (event.type === 'AskFilled') acquire(recipient, side, n(a, 'shares'), n(a, 'collateral'));
          if (event.type === 'BidFilled') dispose(caller, side, n(a, 'shares'), n(a, 'collateral'));
        }
      }
      if (event.packagePath === manifest.realms.router) {
        if (event.type === 'VaultDeposit') {
          getFlux(recipient, `vault:${side}`).inventoryIn += n(a, 'shares');
          if (a.source === 'wallet') transfer(caller, recipient, side, n(a, 'shares'));
        }
        if (event.type === 'VaultWithdraw') { getFlux(caller, `vault:${side}`).inventoryOut += n(a, 'shares'); transfer(caller, recipient, side, n(a, 'shares')); }
        if (event.type === 'MintAndVault' && !receipts.some(r => r.marketId === market.id)) pair(recipient, n(a, 'shares'), n(a, 'shares'));
        if (event.type === 'ProceedsClaimed') {
          for (const s of SIDES) {
            if (a.accountingComplete !== 'true') { addReason(result, caller, 'Legacy vault claims do not separate sale proceeds from rewards.'); continue; }
            getFlux(caller, `vault:${s}`).pendingOut += n(a, `${s}SaleProceedsRaw`);
            getFlux(caller, `vault:${s}`).rewardOut += n(a, `${s}RewardsRaw`);
          }
        }
      }
      if (event.packagePath === manifest.realms.pamm && external(caller) && !covered) {
        if (event.type === 'Split' && external(recipient)) pair(recipient, n(a, 'shares'), n(a, 'used'));
        if (event.type === 'Claimed') dispose(caller, side, n(a, 'shares'), n(a, 'payout'));
        if (event.type === 'Bought') {
          const direct = tx.calls.filter(c => c.caller === caller && c.packagePath === manifest.realms.pamm && ['BuyYes', 'BuyNo'].includes(c.functionName ?? '') && c.args?.[0] === market.id);
          const boughtSide = a.id === market.yesId ? 'yes' : 'no';
          acquire(recipient, boughtSide, n(a, 'amount'), direct.length === 1 ? BigInt(raw(direct[0]!.args![1])) : null, 'Direct PAMM purchase cost is unavailable without an unambiguous native call.');
        }
        if (event.type === 'Merged') {
          const directMerge = tx.calls.some(c => c.caller === caller && c.packagePath === manifest.realms.pamm && /^Merge(?:$|Raw$)/.test(c.functionName ?? ''));
          if (directMerge) { const paid = n(a, 'collateralOut'); dispose(caller, 'yes', n(a, 'merged'), (paid + 1n) / 2n); dispose(caller, 'no', n(a, 'merged'), paid / 2n); }
          else addReason(result, caller, 'Direct AMM merge/sale lacks a route receipt; cost allocation is unavailable.');
        }
      }
    }
    if (orderIndex !== routedOrders.length) throw new Error('Route receipt is missing individual maker fill events.');
  }
  return result;
}

function addReason(effects: BlockEffects, account: string, reason: string) {
  if (!effects.uncertain.has(account)) effects.uncertain.set(account, new Set()); effects.uncertain.get(account)!.add(reason);
}

/** Reconstruct passive fills from exact custody deltas and explicit deposit/claim/withdraw flows. */
export function addPassiveEffects(effects: BlockEffects, before: AccountSnapshot, after: AccountSnapshot): bigint | null {
  let rewards: bigint | null = 0n;
  for (const id of new Set([...Object.keys(before.containers), ...Object.keys(after.containers)])) {
    const definition = before.containers[id] ?? after.containers[id]!;
    const old = before.containers[id] ?? { ...definition, inventory: 0n, pending: 0n }, next = after.containers[id] ?? { ...definition, inventory: 0n, pending: 0n };
    const flux = effects.flux.get(key(after.account, id)) ?? ZERO_FLUX();
    const consumed = old.inventory + flux.inventoryIn - flux.inventoryOut - next.inventory;
    const earned = next.pending + flux.pendingOut - old.pending;
    if (consumed < 0n || earned < 0n) { addReason(effects, after.account, 'Maker custody deltas do not reconcile with observed actions.'); continue; }
    if (definition.bid) {
      if (earned > 0n) effects.acquisitions.push({ account: after.account, side: definition.side, quantity: earned, cost: consumed });
      else if (consumed > 0n) addReason(effects, after.account, 'Bid collateral changed without an attributable share acquisition.');
    } else if (consumed > 0n || earned > 0n) effects.disposals.push({ account: after.account, side: definition.side, quantity: consumed, proceeds: earned });
  }
  for (const side of SIDES) {
    const old = before.vault[side], next = after.vault[side], flux = effects.flux.get(key(after.account, `vault:${side}`)) ?? ZERO_FLUX();
    const consumed = old.shares + flux.inventoryIn - flux.inventoryOut - next.shares;
    const earned = next.proceeds === null || old.proceeds === null ? null : next.proceeds + flux.pendingOut - old.proceeds;
    const reward = next.rewards === null || old.rewards === null ? null : next.rewards + flux.rewardOut - old.rewards;
    if (consumed < 0n || (earned !== null && earned < 0n) || (reward !== null && reward < 0n)) { addReason(effects, after.account, 'Vault custody deltas do not reconcile with observed actions.'); rewards = null; continue; }
    if (consumed > 0n || (earned !== null && earned > 0n)) effects.disposals.push({ account: after.account, side, quantity: consumed, proceeds: earned, reason: earned === null ? 'Legacy vault sale proceeds cannot be separated from rewards.' : undefined });
    rewards = rewards === null || reward === null ? null : rewards + reward;
  }
  return rewards;
}

/** Deterministic periodic weighted average. All acquisitions within a block precede transfers/disposals. */
export function applyBlockAccounting(ledgers: Map<string, Ledger>, after: Map<string, AccountSnapshot>, effects: BlockEffects, transactions: HistoryTransaction[]): void {
  const rewardChanges = new Map<string, bigint | null>();
  for (const [account, snapshot] of after) {
    const ledger = ledgers.get(account); if (!ledger) throw new Error('Missing opening account ledger.');
    rewardChanges.set(account, addPassiveEffects(effects, ledger.snapshot, snapshot));
  }
  for (const op of effects.acquisitions) {
    const ledger = ledgers.get(op.account); if (!ledger) continue;
    const lot = ledger[op.side]; lot.quantity += op.quantity;
    lot.cost = lot.cost === null || op.cost === null ? null : lot.cost + op.cost;
    if (op.cost === null) reason(ledger, op.reason ?? 'Acquisition basis is unknown.');
  }
  // Order transfers as emitted. A transfer requiring shares not yet available is explicitly unknown.
  for (const op of effects.transfers) {
    const from = ledgers.get(op.from), to = ledgers.get(op.to); if (!from || !to) continue;
    const basis = remove(from, op.side, op.quantity);
    const lot = to[op.side]; lot.quantity += op.quantity; lot.cost = lot.cost === null || basis === null ? null : lot.cost + basis;
    if (basis === null) reason(to, 'Incoming transfer basis is unavailable from the sender history.');
  }
  for (const op of effects.disposals) {
    const ledger = ledgers.get(op.account); if (!ledger) continue;
    const basis = remove(ledger, op.side, op.quantity);
    ledger.realized = ledger.realized === null || basis === null || op.proceeds === null ? null : ledger.realized + op.proceeds - basis;
    if (basis === null || op.proceeds === null) reason(ledger, op.reason ?? 'A disposal has an unknown acquisition basis.');
  }
  for (const tx of transactions) {
    const ledger = ledgers.get(tx.calls[0]?.caller ?? ''); if (!ledger || !tx.marketIds.includes(ledger.marketId)) continue;
    if (tx.marketIds.length !== 1 || tx.gasFeeRaw === null || !tx.calls.every(call => call.caller === tx.calls[0]?.caller)) { ledger.feesComplete = false; continue; }
    ledger.gas += BigInt(tx.gasFeeRaw); ledger.storage += BigInt(tx.storageDepositRaw); ledger.refund += BigInt(tx.storageRefundRaw);
  }
  for (const [account, snapshot] of after) {
    const ledger = ledgers.get(account)!;
    for (const message of effects.uncertain.get(account) ?? []) {
      reason(ledger, message); ledger.realized = null;
      for (const side of SIDES) if (ledger[side].quantity > 0n) ledger[side].cost = null;
    }
    for (const side of SIDES) {
      if (ledger[side].quantity !== snapshot[side]) {
        reason(ledger, 'Indexed economic share changes differ from authoritative chain state; no balancing trade was invented.');
        ledger[side] = { quantity: snapshot[side], cost: snapshot[side] === 0n ? 0n : null }; ledger.realized = null;
      }
      if (snapshot[side] === 0n) ledger[side].cost = 0n;
    }
    const reward = rewardChanges.get(account) ?? null;
    ledger.rewards = ledger.rewards === null || reward === null ? null : ledger.rewards + reward;
    ledger.snapshot = snapshot;
  }
}

function remove(ledger: Ledger, side: Side, quantity: bigint): bigint | null {
  const lot = ledger[side];
  if (quantity < 0n) throw new Error('Negative accounting disposal.');
  if (quantity === 0n) return 0n;
  if (quantity > lot.quantity) { reason(ledger, 'A disposal exceeds indexed inventory; opening or intermediate history is incomplete.'); lot.quantity = 0n; lot.cost = 0n; return null; }
  const basis = lot.cost === null ? null : quantity === lot.quantity ? lot.cost : lot.cost * quantity / lot.quantity;
  lot.quantity -= quantity; lot.cost = lot.quantity === 0n ? 0n : lot.cost === null || basis === null ? null : lot.cost - basis;
  return basis;
}
function reason(ledger: Ledger, message: string): void { if (!ledger.reasons.includes(message) && ledger.reasons.length < 64) ledger.reasons.push(message); }

export function publicPosition(ledger: Ledger, market: LiveMarket): HistoryPosition {
  const basis = ledger.yes.cost === null || ledger.no.cost === null ? null : ledger.yes.cost + ledger.no.cost;
  const mark = market.resolved ? (market.outcome ? ledger.yes.quantity : ledger.no.quantity)
    : market.spotYesBps === null ? null : (ledger.yes.quantity * BigInt(market.spotYesBps) + ledger.no.quantity * BigInt(10_000 - market.spotYesBps)) / 10_000n;
  return { account: ledger.account, marketId: ledger.marketId, asOfHeight: ledger.snapshot.height,
    yesRaw: ledger.yes.quantity.toString(), noRaw: ledger.no.quantity.toString(), collateralRaw: ledger.snapshot.collateral.toString(),
    yesCostBasisRaw: nullable(ledger.yes.cost), noCostBasisRaw: nullable(ledger.no.cost), remainingCostBasisRaw: nullable(basis), realizedPnlRaw: nullable(ledger.realized),
    unrealizedPnlRaw: basis === null || mark === null ? null : (mark - basis).toString(), markedShareValueRaw: nullable(mark), markedPositionValueRaw: mark === null ? null : (mark + ledger.snapshot.collateral).toString(),
    rewardsEarnedRaw: nullable(ledger.rewards), gasFeeRaw: ledger.gas.toString(), storageDepositRaw: ledger.storage.toString(), storageRefundRaw: ledger.refund.toString(), chainCostAttributionComplete: ledger.feesComplete,
    basisKnown: basis !== null, reasons: ledger.reasons, method: 'block-weighted-average-v1',
    accountingNotes: ['Block-period weighted-average acquisition cost; not a tax statement.', 'Complete-set cost is split equally; an odd raw unit is assigned to YES.', 'Realized trading P&L excludes reward income, gas, and storage changes.', 'Unrealized P&L uses committed spot or gross settlement value; execution impact and future settlement fees are excluded.', 'Claiming already attributed proceeds or moving assets between wallet, vault, and book does not create profit.'],
    active: ledger.yes.quantity > 0n || ledger.no.quantity > 0n || ledger.snapshot.collateral > 0n };
}
function nullable(value: bigint | null): string | null { return value === null ? null : value.toString(); }
/** JSON checkpoints preserve arbitrary precision; only tagged bigint values are revived. */
export function encodeCheckpoint(value: unknown): string { return JSON.stringify(value, (_key, v) => typeof v === 'bigint' ? { $rawBigInt: v.toString() } : v); }
export function decodeCheckpoint<T>(value: string): T { return JSON.parse(value, (_key, v) => v && typeof v === 'object' && Object.keys(v).length === 1 && typeof v.$rawBigInt === 'string' && /^-?(0|[1-9]\d*)$/.test(v.$rawBigInt) ? BigInt(v.$rawBigInt) : v) as T; }
