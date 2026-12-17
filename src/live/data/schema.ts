import { INT64_MAX, UINT256_MAX } from '../core/amounts';
import { assertGnoAddress, assertRealmPath, record } from '../core/encoding';
import type { TransactionIntent } from '../core/transactions';
import { marketId } from './actions';
import type {
  BookFill, IndividualOrder, OrderDepth, OrderPage, BookLevel, BookPosition, BookPositionPage, LiveMarket, LivePosition, MarketPage, OutcomeBook,
  ReceiptBinding, RouteAllocation, RouteQuote, RouteReason, TradeAction, VaultEffect, Venue, VaultAccounting, VaultAccountingSide,
} from './types';

const VENUES: Venue[] = ['book', 'orders', 'vault', 'amm', 'mint'];

/** Decode the versioned JSON view, not VM struct internals or rendered Markdown. */
export function decodeMarket(value: unknown): LiveMarket {
  const input = versioned(value, 'Market');
  const id = marketId(text(input, 'id'));
  const resolved = bool(input, 'resolved');
  const outcome = bool(input, 'outcome');
  if (text(input, 'collateral') !== 'ugnot') throw new Error('Unsupported live collateral denomination.');
  const book = record(input.book, 'Market book');
  return {
    id, yesId: id, noId: marketId(text(input, 'noId')), title: text(input, 'description', 16_384),
    creator: assertGnoAddress(text(input, 'creator')), resolver: assertGnoAddress(text(input, 'resolver')),
    collateralDenom: 'ugnot', closeTime: integer(input, 'close'),
    resolved, outcome: resolved ? outcome : null, open: bool(input, 'open'),
    bootstrapped: bool(input, 'bootstrapped'), feeId: text(input, 'feeId'),
    spotYesBps: nullableBps(input.spotYesBps), feeBps: nullableBps(input.feeBps), resolverFeeBps: bps(input.resolverFeeBps),
    reserveYes: amount(input, 'reserveYesRaw'), reserveNo: amount(input, 'reserveNoRaw'),
    vaultYes: amount(input, 'vaultYesRaw'), vaultNo: amount(input, 'vaultNoRaw'),
    book: { yes: outcomeBook(book.yes), no: outcomeBook(book.no) },
    observedHeight: integer(input, 'observedHeight'), observedAt: integer(input, 'observedAt'),
  };
}

export function decodeMarketPage(value: unknown): MarketPage {
  const input = versioned(value, 'Market page');
  const markets = array(input.markets, 'Markets', 20).map(decodeMarket);
  const offset = count(input, 'offset');
  const total = count(input, 'total');
  const returned = count(input, 'count');
  if (returned !== markets.length || returned > Math.max(0, total - offset)) throw new Error('Market page count does not match its contents.');
  if (new Set(markets.map(market => market.id)).size !== markets.length) throw new Error('Duplicate market ID in page.');
  return { markets, offset, count: returned, total, nextOffset: offset + returned < total ? offset + returned : null };
}

export function decodePosition(value: unknown): LivePosition {
  const input = versioned(value, 'Position');
  const id = marketId(text(input, 'marketId'));
  const claimable = amount(input, 'claimableRaw');
  const pendingYes = amount(input, 'pendingYesRaw');
  const pendingNo = amount(input, 'pendingNoRaw');
  if (claimable !== pendingYes + pendingNo) throw new Error('Vault claimable amounts do not reconcile.');
  const book = array(input.book, 'Book positions', 100).map(decodeBookPosition);
  if (book.some(position => position.marketId !== id)) throw new Error('Book position belongs to a different market.');
  const accounting = decodeAccountingSide(input, true);
  return {
    marketId: id, account: assertGnoAddress(text(input, 'account')),
    walletYes: amount(input, 'walletYesRaw'), walletNo: amount(input, 'walletNoRaw'),
    vaultYes: amount(input, 'vaultYesRaw'), vaultNo: amount(input, 'vaultNoRaw'),
    claimable, pendingYes, pendingNo,
    claimableProceeds: accounting.proceeds, rewards: accounting.rewards,
    accountingComplete: accounting.accountingComplete,
    accountingReason: accountingReason(input, accounting.accountingComplete),
    cooldownRemaining: integer(input, 'cooldownRemaining'), unlockAt: integer(input, 'unlockAt'),
    hasYesDeposit: bool(input, 'hasYesDeposit'), hasNoDeposit: bool(input, 'hasNoDeposit'),
    hasUnrealizedReward: bool(input, 'hasUnrealizedReward'), book, bookTruncated: bool(input, 'bookTruncated'),
    observedHeight: integer(input, 'observedHeight'), observedAt: integer(input, 'observedAt'),
  };
}

export function decodeVaultAccounting(value: unknown): VaultAccounting {
  const input = versioned(value, 'Vault accounting');
  const total = decodeAccountingSide(input);
  const yes = decodeAccountingSide(record(input.yes, 'YES vault accounting'));
  const no = decodeAccountingSide(record(input.no, 'NO vault accounting'));
  if (total.claimable !== yes.claimable + no.claimable
    || total.accountingComplete !== (yes.accountingComplete && no.accountingComplete)) throw new Error('Vault side accounting does not reconcile.');
  if (total.accountingComplete && (total.proceeds !== yes.proceeds! + no.proceeds! || total.rewards !== yes.rewards! + no.rewards!)) {
    throw new Error('Vault proceeds and rewards do not reconcile across sides.');
  }
  return { ...total, yes, no, marketId: marketId(text(input, 'marketId')), account: assertGnoAddress(text(input, 'account')),
    accountingReason: accountingReason(input, total.accountingComplete), cooldownRemaining: integer(input, 'cooldownRemaining'),
    unlockAt: integer(input, 'unlockAt'), observedHeight: integer(input, 'observedHeight'), observedAt: integer(input, 'observedAt') };
}

export function decodeOrderPage(value: unknown, account: string, market: string, offset: number, limit: number): OrderPage {
  const input = versioned(value, 'Order page');
  const total = count(input, 'total');
  const observedAt = integer(input, 'observedAt');
  if (text(input, 'account') !== account || text(input, 'marketId') !== market || count(input, 'offset') !== offset) {
    throw new Error('Individual order page does not match the requested account or window.');
  }
  const orders = array(input.orders, 'Individual orders', limit).map((value): IndividualOrder => {
    const row = record(value, 'Individual order');
    const id = text(row, 'hash', 64);
    const orderMarket = marketId(text(row, 'marketId'));
    if (!/^[a-f0-9]{64}$/.test(id) || text(row, 'owner') !== account || (market && orderMarket !== market)) throw new Error('Mismatched individual order identity.');
    const shares = integer(row, 'shares'), collateral = integer(row, 'collateral');
    const sharesFilled = integer(row, 'sharesFilled'), collateralFilled = integer(row, 'collateralFilled');
    const isBid = bool(row, 'isBuy'), active = bool(row, 'active'), expiresAt = integer(row, 'deadline');
    const expired = bool(row, 'expired'), fillable = bool(row, 'fillable');
    const remaining = integer(row, isBid ? 'escrowCollateral' : 'escrowShares');
    const claimable = integer(row, isBid ? 'claimableShares' : 'claimableColl');
    if (!shares || !collateral || sharesFilled > shares || collateralFilled > collateral
      || remaining !== (active ? isBid ? collateral - collateralFilled : shares - sharesFilled : 0n)
      || claimable > (isBid ? sharesFilled : collateralFilled) || integer(row, isBid ? 'escrowShares' : 'escrowCollateral') !== 0n
      || integer(row, isBid ? 'claimableColl' : 'claimableShares') !== 0n || expired !== (observedAt > expiresAt)
      || (fillable && (!active || expired))) throw new Error('Individual order escrow or status does not reconcile.');
    const price = collateral * 10000n / shares;
    return { id, marketId: orderMarket, account, isYes: bool(row, 'isYes'), isBid, shares, collateral, sharesFilled, collateralFilled,
      remaining, claimable, active, partialFill: bool(row, 'partialFill'), expiresAt, expired, fillable,
      priceBps: price > Number.MAX_SAFE_INTEGER ? null : Number(price) };
  });
  if (orders.length !== Math.min(limit, Math.max(0, total - offset)) || new Set(orders.map(o => o.id)).size !== orders.length) {
    throw new Error('Invalid or duplicate individual orders in page.');
  }
  return { account, orders, nextOffset: offset + orders.length < total ? offset + orders.length : null,
    total, observedAt, observedHeight: integer(input, 'observedHeight') };
}

export function decodeOrderDepth(value: unknown, market: string): OrderDepth {
  const input = versioned(value, 'Individual order depth');
  if (text(input, 'marketId') !== market) throw new Error('Order depth returned a different market.');
  let truncated = bool(input, 'truncated');
  function side(value: unknown): OutcomeBook {
    const book = record(value, 'Individual order book');
    function levels(key: 'bids' | 'asks'): BookLevel[] {
      return array(book[key], 'Individual order levels', 5).flatMap(value => {
        const level = record(value, 'Order level');
        const price = integer(level, 'priceBps');
        if (price > Number.MAX_SAFE_INTEGER) { truncated = true; return []; }
        return [{ priceBps: Number(price), depth: amount(level, key === 'bids' ? 'collateral' : 'shares') }];
      });
    }
    return { asks: levels('asks'), bids: levels('bids') };
  }
  return { registered: bool(input, 'registered'), yes: side(input.yes), no: side(input.no), truncated };
}

export function decodeBookPositionPage(value: unknown): BookPositionPage {
  const input = versioned(value, 'Pooled position page');
  const positions = array(input.positions, 'Pooled positions', 100).map(decodeBookPosition);
  const hasMore = bool(input, 'hasMore');
  const nextCursor = input.nextCursor === null ? null : text(input, 'nextCursor', 2048);
  if (hasMore !== (nextCursor !== null) || (hasMore && positions.length === 0)) throw new Error('Invalid pooled position continuation.');
  const keys = positions.map(position => `${position.poolId}:${position.isBid}`);
  if (new Set(keys).size !== positions.length) throw new Error('Duplicate pooled position in page.');
  return { account: assertGnoAddress(text(input, 'account')), positions, nextCursor, hasMore,
    observedHeight: integer(input, 'observedHeight'), observedAt: integer(input, 'observedAt') };
}

function decodeAccountingSide(input: Record<string, unknown>, legacy = false): VaultAccountingSide {
  const complete = legacy && input.accountingComplete === undefined ? false : bool(input, 'accountingComplete');
  const claimable = amount(input, 'claimableRaw');
  const proceeds = nullableAmount(input.saleProceedsRaw), rewards = nullableAmount(input.rewardsRaw);
  if (complete && (proceeds === null || rewards === null || proceeds + rewards !== claimable)) throw new Error('Claimable proceeds and rewards do not reconcile.');
  if (!complete && (proceeds !== null || rewards !== null)) throw new Error('Incomplete accounting cannot expose an exact category breakdown.');
  return { accountingComplete: complete, claimable, proceeds, rewards };
}

function accountingReason(input: Record<string, unknown>, complete: boolean): string | null {
  if (complete) {
    if (input.accountingReason !== undefined && input.accountingReason !== null) throw new Error('Complete vault accounting cannot have an unavailable reason.');
    return null;
  }
  return input.accountingReason === undefined ? 'accounting_api_unavailable' : text(input, 'accountingReason', 256);
}

export function decodeRouteQuote(value: unknown): RouteQuote {
  const input = versioned(value, 'Trade route');
  const kind = text(input, 'kind');
  if (kind !== 'quote' && kind !== 'receipt') throw new Error('Unrecognized route kind.');
  const action = text(input, 'action') as TradeAction;
  if (!['buy', 'mint-vault', 'sell'].includes(action)) throw new Error('Unrecognized trade action.');
  const inputAmount = amount(input, 'inputRaw');
  if (inputAmount === 0n || inputAmount > INT64_MAX) throw new Error('Trade input does not fit the native call ABI.');
  const buyYes = bool(input, 'buyYes');
  const allowVaultMint = bool(input, 'allowVaultMint');
  const allocations = array(input.routes, 'Routes', 5).map(decodeAllocation);
  if (new Set(allocations.map(route => route.venue)).size !== allocations.length) throw new Error('Duplicate route venue.');
  const sold = action === 'sell';
  const vault = sold ? emptyVault(buyYes) : decodeVault(input.vault);
  const route: RouteQuote = {
    schemaVersion: 1, kind, action, mode: action === 'mint-vault' ? 'buy-vault' : 'trade',
    marketId: marketId(text(input, 'marketId')), account: assertGnoAddress(text(input, 'account')),
    recipient: assertGnoAddress(text(input, 'recipient')), buyYes, allowVaultMint,
    inputAmount, inputCollateral: sold ? 0n : inputAmount, inputShares: sold ? inputAmount : 0n,
    desiredShares: amount(input, 'desiredSharesRaw'), collateralOut: sold ? amount(input, 'collateralOutRaw') : 0n,
    refund: amount(input, 'refundRaw'), allocations, vault,
    deadline: integer(input, 'deadline'), observedHeight: integer(input, 'observedHeight'), observedAt: integer(input, 'observedAt'),
    bookLimitBps: bps(input.bookLimitBps), feeBps: nullableBps(input.feeBps), resolverFeeBps: bps(input.resolverFeeBps),
    minimumOutput: nullableAmount(input.minimumOutputRaw), fees: nullableAmount(input.feesRaw),
    unavailableReasons: input.unavailableReasons === undefined ? [] : array(input.unavailableReasons, 'Unavailable routes', 5).map(decodeReason),
    returnedYes: sold ? amount(input, 'returnedYesRaw') : null,
    returnedNo: sold ? amount(input, 'returnedNoRaw') : null,
  };
  if (amount(input, 'oppositeVaultSharesRaw') !== vault.oppositeShares) throw new Error('Opposite vault shares do not match the position preview.');
  if (input.bookFills !== undefined || input.bookTruncated !== undefined || allocations.some(a => a.venue === 'orders')) {
    route.bookFills = array(input.bookFills, 'Book fills', 16).map(decodeFill);
    route.bookTruncated = bool(input, 'bookTruncated');
    verifyBookFills(route, route.bookFills);
  }
  validateConservation(route);
  return route;
}

/** Reconcile allocations at the boundary before displaying any route or payout. */
export function validateConservation(route: RouteQuote): void {
  const collateral = route.allocations.reduce((sum, row) => sum + row.collateral, 0n);
  const shares = route.allocations.reduce((sum, row) => sum + row.shares, 0n);
  if (route.action === 'sell') {
    const selectedReturn = route.buyYes ? route.returnedYes : route.returnedNo;
    if (selectedReturn === null || shares + selectedReturn !== route.inputShares) throw new Error('Consumed and returned sale shares do not reconcile.');
    if (collateral !== route.collateralOut || route.refund !== 0n || route.desiredShares !== 0n) throw new Error('Sale outputs do not reconcile.');
    if (route.allowVaultMint || route.allocations.some(row => row.venue === 'mint' || row.venue === 'vault')) throw new Error('Unexpected sell venue.');
    return;
  }
  if (collateral + route.refund !== route.inputCollateral) throw new Error('Input collateral does not reconcile with venues and refund.');
  if (shares !== route.desiredShares) throw new Error('Desired shares do not reconcile with venue outputs.');
  const minted = route.allocations.find(row => row.venue === 'mint');
  if ((minted?.shares ?? 0n) !== route.vault.oppositeShares || (minted?.collateral ?? 0n) !== route.vault.oppositeShares) throw new Error('Mint route does not create a complete outcome pair.');
  if (!route.allowVaultMint && route.vault.oppositeShares > 0n) throw new Error('Trade policy forbids the quoted vault mint.');
  if (route.vault.oppositeIsYes === route.buyYes) throw new Error('Vault position must contain the opposite outcome.');
  if (route.action === 'mint-vault' && (!route.allowVaultMint || route.vault.oppositeShares !== route.inputCollateral || route.desiredShares !== route.inputCollateral || route.refund !== 0n)) throw new Error('Explicit Buy + vault must split the full input.');
}

/**
 * Decode only receipts emitted by the configured router inside the verified tx.
 * Native Gno event attributes are UTF-8 strings, not Tendermint base64 fields.
 * An account's latest receipt is intentionally never used as execution evidence.
 */
export function decodeReceipts(events: unknown[], routerPath = 'gno.land/r/gaze/router'): RouteQuote[] {
  assertRealmPath(routerPath);
  if (!Array.isArray(events)) throw new Error('Execution events must be an array.');
  const output: RouteQuote[] = [];
  for (const candidate of events) {
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) continue;
    const event = candidate as Record<string, unknown>;
    if (event.type !== 'TradeReceipt' || event.pkg_path !== routerPath) continue;
    const attributes = array(event.attrs, 'TradeReceipt attributes', 32).map(value => record(value, 'Event attribute'));
    const receipts = attributes.filter(attribute => attribute.key === 'receipt');
    if (receipts.length !== 1) throw new Error('Executed receipt event must contain exactly one receipt attribute.');
    const json = text(receipts[0]!, 'value', 65_536);
    let decoded: unknown;
    try { decoded = JSON.parse(json); } catch { throw new Error('Executed trade receipt is not valid JSON.'); }
    const receipt = decodeRouteQuote(decoded);
    if (receipt.kind !== 'receipt') throw new Error('An estimated quote cannot be used as an executed receipt.');
    output.push(receipt);
  }
  return output;
}

export function receiptFromEvents(events: unknown[], binding: ReceiptBinding): RouteQuote {
  const candidates = decodeReceipts(events, binding.routerPath);
  const matches = candidates.filter(receipt => receipt.action === binding.action && receipt.marketId === binding.marketId
    && receipt.account === binding.account && receipt.recipient === binding.recipient && receipt.buyYes === binding.buyYes
    && receipt.inputAmount === binding.input && receipt.allowVaultMint === binding.allowVaultMint
    && (binding.unified === undefined || binding.unified === !!receipt.bookFills)
    && (binding.deadline === undefined || receipt.deadline === binding.deadline)
    && (binding.minimumOutput === undefined || receipt.minimumOutput === binding.minimumOutput)
    && (binding.bookLimitBps === undefined || receipt.bookLimitBps === binding.bookLimitBps));
  if (matches.length !== 1) throw new Error('No unique executed receipt matches the signed trade. Refresh balances and inspect this transaction; do not resubmit automatically.');
  return matches[0]!;
}

/** Uses the same reviewed parameters during submission and query-only recovery. */
export function receiptForTransaction(events: unknown[], context: Pick<TransactionIntent,
  'account' | 'recipient' | 'marketId' | 'expectsReceipt' | 'receiptExpectation'>, routerPath: string): RouteQuote | null {
  if (!context.expectsReceipt) {
    if (decodeReceipts(events, routerPath).length > 0) throw new Error('The transaction emitted a trade receipt for a different reviewed action.');
    return null;
  }
  const expected = context.receiptExpectation;
  if (!expected || !context.marketId || !context.recipient) {
    throw new Error('This pending trade has no complete reviewed parameters. Its receipt cannot be confirmed automatically; inspect the original transaction.');
  }
  return receiptFromEvents(events, {
    action: expected.action, marketId: context.marketId, account: context.account, recipient: context.recipient,
    unified: expected.unified ?? false, buyYes: expected.buyYes, input: BigInt(expected.inputRaw), allowVaultMint: expected.allowVaultMint,
    deadline: BigInt(expected.deadline), minimumOutput: BigInt(expected.minimumOutputRaw), bookLimitBps: expected.bookLimitBps, routerPath,
  });
}

function decodeFill(value: unknown): BookFill {
  const row = record(value, 'Book fill');
  const venue = row.venue;
  const orderHash = text(row, 'orderHash', 64);
  if (venue !== 'orders' && venue !== 'book') throw new Error('Unsupported book fill venue.');
  if (venue === 'orders' ? !/^[a-f0-9]{64}$/.test(orderHash) : orderHash !== '') throw new Error('Invalid order hash for book fill.');
  const fill = { venue, orderHash, shares: amount(row, 'sharesRaw'), collateral: amount(row, 'collateralRaw'),
    priceShares: amount(row, 'priceSharesRaw'), priceCollateral: amount(row, 'priceCollateralRaw') } satisfies BookFill;
  if (!fill.shares || !fill.collateral || !fill.priceShares || !fill.priceCollateral) throw new Error('Empty book fill quantity or price.');
  return fill;
}

function verifyBookFills(route: RouteQuote, fills: BookFill[]): void {
  const sell = route.action === 'sell';
  const expected = sell ? 'book,orders,amm' : 'book,orders,vault,amm,mint';
  if (route.action === 'mint-vault' || route.allocations.map(a => a.venue).join(',') !== expected) throw new Error('Unexpected unified route venues.');
  const ids = new Set<string>();
  let last: BookFill | undefined;
  for (const row of fills) {
    if (row.orderHash && ids.has(row.orderHash)) throw new Error('Duplicate individual order fill.');
    ids.add(row.orderHash);
    const limitDelta = row.priceCollateral * 10000n - row.priceShares * BigInt(route.bookLimitBps);
    if (!route.bookLimitBps || (sell ? limitDelta < 0n : limitDelta > 0n)) throw new Error('Book fill exceeds the reviewed price limit.');
    if (last) {
      const delta = row.priceCollateral * last.priceShares - last.priceCollateral * row.priceShares;
      if ((sell ? delta > 0n : delta < 0n) || (delta === 0n && last.venue === 'orders' && row.venue === 'book')) {
        throw new Error('Book fills are not in price priority order.');
      }
    }
    last = row;
  }
  for (const venue of ['book', 'orders'] as const) {
    const allocation = route.allocations.find(a => a.venue === venue)!;
    const rows = fills.filter(row => row.venue === venue);
    if (rows.reduce((n, row) => n + row.shares, 0n) !== allocation.shares
      || rows.reduce((n, row) => n + row.collateral, 0n) !== allocation.collateral) throw new Error('Book fills do not reconcile with venue totals.');
  }
}

function decodeAllocation(value: unknown): RouteAllocation {
  const input = record(value, 'Route allocation');
  return { venue: venue(text(input, 'venue')), collateral: amount(input, 'collateralRaw'), shares: amount(input, 'sharesRaw') };
}

function decodeReason(value: unknown): RouteReason {
  const input = record(value, 'Route availability');
  return { venue: venue(text(input, 'venue')), reason: text(input, 'reason', 512) };
}

function decodeVault(value: unknown): VaultEffect {
  const input = record(value, 'Vault effect');
  return {
    oppositeIsYes: bool(input, 'oppositeIsYes'), oppositeShares: amount(input, 'oppositeSharesRaw'),
    previousUnlockAt: integer(input, 'previousUnlockAt'), unlockAt: integer(input, 'unlockAt'),
    cooldownSeconds: integer(input, 'cooldownSeconds'), extendsCooldown: bool(input, 'extendsCooldown'),
  };
}

function emptyVault(buyYes: boolean): VaultEffect {
  return { oppositeIsYes: !buyYes, oppositeShares: 0n, previousUnlockAt: 0n, unlockAt: 0n, cooldownSeconds: 0n, extendsCooldown: false };
}

function decodeBookPosition(value: unknown): BookPosition {
  const input = record(value, 'Pooled position');
  return {
    marketId: marketId(text(input, 'marketId')), poolId: text(input, 'poolId'), isYes: bool(input, 'isYes'), isBid: bool(input, 'isBid'),
    priceBps: bps(input.priceBps, false), units: amount(input, 'unitsRaw'), remaining: amount(input, 'remainingRaw'), claimable: amount(input, 'claimableRaw'),
    cycle: input.cycle === undefined ? null : text(input, 'cycle'),
  };
}

function outcomeBook(value: unknown): OutcomeBook {
  const input = record(value, 'Outcome book');
  const levels = (value: unknown): BookLevel[] => array(value, 'Book levels', 5).map(value => {
    const level = record(value, 'Book level');
    return { priceBps: bps(level.priceBps, false), depth: amount(level, 'depthRaw') };
  });
  return { asks: levels(input.asks), bids: levels(input.bids) };
}

function versioned(value: unknown, label: string): Record<string, unknown> {
  const input = record(value, label);
  if (input.schemaVersion !== 1) throw new Error(`${label} requires gauge-live-v1; check the deployment manifest and protocol revision.`);
  return input;
}

function text(input: Record<string, unknown>, key: string, max = 1_024): string {
  const value = input[key];
  if (typeof value !== 'string' || value.length > max) throw new Error(`Invalid ${key} string in live response.`);
  return value;
}

function bool(input: Record<string, unknown>, key: string): boolean {
  if (typeof input[key] !== 'boolean') throw new Error(`Invalid ${key} boolean in live response.`);
  return input[key] as boolean;
}

function raw(value: unknown, label: string, max = UINT256_MAX): bigint {
  if (typeof value !== 'string' || value.length > 78 || !/^(0|[1-9]\d*)$/.test(value)) throw new Error(`${label} must be a canonical decimal string.`);
  const parsed = BigInt(value);
  if (parsed > max) throw new Error(`${label} exceeds the supported integer range.`);
  return parsed;
}

function amount(input: Record<string, unknown>, key: string): bigint { return raw(input[key], key); }
function integer(input: Record<string, unknown>, key: string): bigint { return raw(input[key], key, INT64_MAX); }
function nullableAmount(value: unknown): bigint | null { return value === null || value === undefined ? null : raw(value, 'Optional amount'); }
function nullableBps(value: unknown): number | null { return value === null ? null : bps(value); }

function count(input: Record<string, unknown>, key: string): number {
  const value = input[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error(`Invalid ${key} count.`);
  return value;
}

function bps(value: unknown, endpoints = true): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < (endpoints ? 0 : 1) || value > (endpoints ? 10_000 : 9_999)) throw new Error('Invalid basis points in live response.');
  return value;
}

function array(value: unknown, label: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new Error(`${label} must be a bounded array.`);
  return value;
}

function venue(value: string): Venue {
  if (!VENUES.includes(value as Venue)) throw new Error('Unsupported route venue.');
  return value as Venue;
}
