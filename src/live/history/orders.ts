import type { Container, Side } from './accounting';
import type { HistoryAction } from './types';
import { isAddress, raw } from './wire';

// FIFO prices and order ids matter for execution, but not for periodic weighted
// average accounting. Keep at most four custody buckets per maker and market.
export function orderBucket(side: Side, bid: boolean): string {
  return `orders:${side}:${bid ? 'bid' : 'ask'}`;
}

export function orderChange(event: HistoryAction) {
  const { type, attributes: a } = event;
  // Replacement already emits a cancellation and a placement. Pruning or
  // passing the deadline removes liquidity, not the maker's right to escrow.
  if (!['OrderPlaced', 'OrderFilled', 'OrderCancelled', 'ProceedsClaimed'].includes(type)) return null;
  const owner = a.owner, to = a.to, taker = a.taker, caller = a.caller;
  if (!owner || !isAddress(owner) || !/^[a-f0-9]{64}$/.test(a.orderHash ?? '')
    || (a.isYes !== 'true' && a.isYes !== 'false') || (a.isBuy !== 'true' && a.isBuy !== 'false')
    || (type !== 'OrderPlaced' && (!to || !isAddress(to)))
    || (type === 'OrderFilled' && (!taker || !isAddress(taker)))
    || (type === 'OrderPlaced' && (!caller || !isAddress(caller)))) {
    throw new Error('Missing or invalid individual order attribution.');
  }
  const side: Side = a.isYes === 'true' ? 'yes' : 'no', bid = a.isBuy === 'true';
  const shares = BigInt(raw(a.shares)), collateral = BigInt(raw(a.collateral));
  const inventory = bid ? collateral : shares, pending = bid ? shares : collateral;
  if ((type === 'OrderCancelled' && pending !== 0n) || (type === 'ProceedsClaimed' && inventory !== 0n)
    || ((type === 'OrderPlaced' || type === 'OrderFilled') && (!shares || !collateral))) {
    throw new Error('Invalid individual order amounts.');
  }
  return { id: orderBucket(side, bid), owner, side, bid, inventory, pending, shares, collateral };
}

export function applyOrderChange(buckets: Record<string, Container>, event: HistoryAction, change: NonNullable<ReturnType<typeof orderChange>>) {
  const { id, side, bid, inventory, pending } = change;
  const bucket = buckets[id] ??= { side, bid, inventory: 0n, pending: 0n };
  if (event.type === 'OrderPlaced') bucket.inventory += inventory;
  if (event.type === 'OrderFilled') { bucket.inventory -= inventory; bucket.pending += pending; }
  if (event.type === 'OrderCancelled') bucket.inventory -= inventory;
  if (event.type === 'ProceedsClaimed') bucket.pending -= pending;
  if (bucket.inventory < 0n || bucket.pending < 0n) throw new Error('Individual order custody exceeds observed history.');
}
