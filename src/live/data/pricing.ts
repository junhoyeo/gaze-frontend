import { formatUnits } from '../core/amounts';
import type { BookLevel, LiveMarket, LivePosition, OutcomeValue, PayoutPreview, RoutePercentage, RouteQuote, Venue } from './types';

const BPS = 10_000n;
const VENUES: Venue[] = ['book', 'vault', 'amm', 'mint'];

/** An exact ratio formatted with integer arithmetic, rounded half up. */
export function formatRatio(numerator: bigint, denominator: bigint, places = 4): string {
  if (denominator <= 0n) throw new Error('A ratio requires a positive denominator.');
  if (!Number.isSafeInteger(places) || places < 0 || places > 12) throw new Error('Unsupported ratio precision.');
  const negative = numerator < 0n;
  const amount = negative ? -numerator : numerator;
  const scale = 10n ** BigInt(places);
  const rounded = (amount * scale * 2n + denominator) / (2n * denominator);
  const fraction = places ? `.${(rounded % scale).toString().padStart(places, '0')}` : '';
  return `${negative ? '-' : ''}${rounded / scale}${fraction}`;
}

/** Floor an output quote by explicit slippage. Never silently remove protection. */
export function minimumOutput(quoted: bigint, slippageBps: number): bigint {
  if (quoted <= 0n) throw new Error('The quote has no output.');
  if (!Number.isSafeInteger(slippageBps) || slippageBps < 0 || slippageBps >= 10_000) throw new Error('Slippage must be 0–9,999 bps.');
  const floor = quoted * (BPS - BigInt(slippageBps)) / BPS;
  return floor > 0n ? floor : 1n;
}

/**
 * Buy routes use the original collateral input as one common denominator.
 * A refund is a visible allocation. Largest-remainder rounding totals 100.00%.
 * Sell output has different units and is deliberately not fed into this graph.
 */
export function routePercentages(quote: RouteQuote): RoutePercentage[] {
  if (quote.action === 'sell') return [];
  const input = quote.inputCollateral;
  if (input <= 0n) throw new Error('A buy route requires a positive collateral input.');
  const venues: Venue[] = quote.bookFills ? ['book', 'orders', 'vault', 'amm', 'mint'] : VENUES;
  const amounts = venues.map(venue => ({ venue, amount: quote.allocations.filter(row => row.venue === venue).reduce((sum, row) => sum + row.collateral, 0n) }));
  const entries: Array<{ venue: Venue | 'refund'; amount: bigint; quotient: bigint; remainder: bigint; order: number }> = [
    ...amounts, { venue: 'refund' as const, amount: quote.refund },
  ].map((row, order) => ({ ...row, quotient: row.amount * BPS / input, remainder: row.amount * BPS % input, order }));
  if (entries.reduce((sum, row) => sum + row.amount, 0n) !== input) throw new Error('Route allocations do not reconcile with the original input.');
  const undistributed = BPS - entries.reduce((sum, row) => sum + row.quotient, 0n);
  const priority = [...entries].sort((a, b) => a.remainder === b.remainder ? a.order - b.order : a.remainder > b.remainder ? -1 : 1);
  for (let index = 0; BigInt(index) < undistributed; index++) priority[index]!.quotient += 1n;
  return entries.map(row => ({
    venue: row.venue, amount: row.amount, bps: Number(row.quotient),
    percent: `${row.quotient / 100n}.${(row.quotient % 100n).toString().padStart(2, '0')}%`,
  }));
}

/** A single directional multiple is valid only when the trade creates no opposite vault position. */
export function payoutPreview(quote: RouteQuote, resolverFeeBps: number, chainFee: bigint): PayoutPreview | null {
  if (quote.action !== 'buy' || quote.vault.oppositeShares > 0n) return null;
  const cost = quote.inputCollateral - quote.refund;
  if (cost <= 0n || quote.desiredShares <= 0n) return null;
  if (chainFee < 0n) throw new Error('Chain fee cannot be negative.');
  const settlementFee = fee(quote.desiredShares, resolverFeeBps);
  const netWinningPayout = quote.desiredShares - settlementFee;
  return {
    cost, acquiredShares: quote.desiredShares,
    averagePrice: formatRatio(cost, quote.desiredShares, 6),
    grossWinningPayout: quote.desiredShares,
    grossMultiple: formatRatio(quote.desiredShares, cost, 2),
    settlementFee, netWinningPayout, chainFee,
    estimatedWinningProfit: netWinningPayout - cost - chainFee,
  };
}

/** Current assets under each settlement outcome, before future vault fills. */
export function outcomeValues(position: LivePosition, market: LiveMarket): OutcomeValue[] {
  return ([true, false] as const).map(isYes => outcomeValue(
    isYes,
    isYes ? position.walletYes : position.walletNo,
    isYes ? position.vaultYes : position.vaultNo,
    position.claimable, market.resolverFeeBps,
  ));
}

/** New assets created by a Buy + vault quote, separate from existing holdings. */
export function quoteOutcomeValues(quote: RouteQuote, resolverFeeBps: number): OutcomeValue[] {
  if (quote.action === 'sell') return [];
  return ([true, false] as const).map(isYes => outcomeValue(
    isYes,
    quote.buyYes === isYes ? quote.desiredShares : 0n,
    quote.vault.oppositeIsYes === isYes ? quote.vault.oppositeShares : 0n,
    0n, resolverFeeBps,
  ));
}

/** Reserve the explicit fee and per-message storage cap before offering Max. */
export function maxSpendable(balance: bigint, gasFee: bigint, maxDepositPerMessage: bigint, messages = 1): bigint {
  if (balance < 0n || gasFee < 0n || maxDepositPerMessage < 0n) throw new Error('Budgets must be nonnegative.');
  if (!Number.isSafeInteger(messages) || messages < 1 || messages > 16) throw new Error('Invalid native message count.');
  const available = balance - gasFee - maxDepositPerMessage * BigInt(messages);
  return available > 0n ? available : 0n;
}

/**
 * Lowest ask across pooled and individual books. Pooled prices are exact. The depth view floors
 * individual prices to whole basis points, so an individual ask that beats every pooled ask is
 * only indicative: the true price is within one basis point above the displayed one.
 */
export function bestAsk(market: LiveMarket, side: 'yes' | 'no'): { priceBps: number; indicative: boolean } | null {
  const lowest = (levels: BookLevel[]) => levels.reduce<number | null>((best, level) => best === null || level.priceBps < best ? level.priceBps : best, null);
  const pooled = lowest(market.book[side].asks), individual = lowest(market.fifo?.[side].asks ?? []);
  if (individual !== null && (pooled === null || individual < pooled)) return { priceBps: individual, indicative: true };
  return pooled === null ? null : { priceBps: pooled, indicative: false };
}

/** One status vocabulary for the directory, market page and portfolio. */
export function marketStatus(market: Pick<LiveMarket, 'resolved' | 'outcome' | 'open'>): string {
  if (market.resolved) return market.outcome === null ? 'Resolved' : `Resolved ${market.outcome ? 'YES' : 'NO'}`;
  return market.open ? 'Trading open' : 'Awaiting resolution';
}

export function hasPosition(position: LivePosition): boolean {
  return position.walletYes > 0n || position.walletNo > 0n || position.vaultYes > 0n || position.vaultNo > 0n
    || position.claimable > 0n || position.hasYesDeposit || position.hasNoDeposit || position.hasUnrealizedReward
    || !!position.ordersTruncated || !!position.orders?.some(order => order.remaining > 0n || order.claimable > 0n)
    || position.book.some(order => order.units > 0n || order.remaining > 0n || order.claimable > 0n)
    || (position.liquidity?.lpBalance ?? 0n) > 0n;
}

/** Unfilled bid size is conditional; it is never an acquired wallet balance. */
export function conditionalBidShares(collateral: bigint, priceBps: number): bigint {
  if (collateral < 0n || !Number.isSafeInteger(priceBps) || priceBps <= 0 || priceBps >= 10_000) throw new Error('Invalid pooled bid estimate.');
  return collateral * BPS / BigInt(priceBps);
}

export function formatBps(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0 || value > 10_000) throw new Error('Invalid basis points.');
  return `${Math.floor(value / 100)}.${String(value % 100).padStart(2, '0')}%`;
}

export function formatGnot(raw: bigint): string { return `${formatUnits(raw)} GNOT`; }

function fee(gross: bigint, bps: number): bigint {
  if (gross < 0n || !Number.isSafeInteger(bps) || bps < 0 || bps > 10_000) throw new Error('Invalid settlement fee.');
  return gross * BigInt(bps) / BPS;
}

function outcomeValue(isYes: boolean, wallet: bigint, vault: bigint, claimable: bigint, resolverFeeBps: number): OutcomeValue {
  const grossWinningRedemption = wallet + vault;
  const estimatedRedemptionAfterFee = grossWinningRedemption - fee(grossWinningRedemption, resolverFeeBps);
  return {
    outcome: isYes ? 'yes' : 'no', walletWinningShares: wallet, vaultWinningShares: vault,
    grossWinningRedemption, estimatedRedemptionAfterFee, claimableCollateral: claimable,
    estimatedTotal: estimatedRedemptionAfterFee + claimable,
  };
}
