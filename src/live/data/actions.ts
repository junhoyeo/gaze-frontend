import { int64Amount } from '../core/amounts';
import { assertGnoAddress } from '../core/encoding';
import { unifiedOrders, type DeploymentManifest } from '../core/manifest';
import { makeCall, type MsgCall } from '../core/messages';
import type { IndividualOrder } from './types';

export interface ActionContext {
  manifest: DeploymentManifest;
  account: string;
  recipient?: string;
}

interface MarketAction { marketId: string }
interface TradeParams extends MarketAction {
  input: bigint;
  minOutput: bigint;
  bookLimitBps: number;
  deadline: bigint;
}
export interface BuyParams extends TradeParams { buyYes: boolean }
export interface SellParams extends TradeParams { sellYes: boolean }
export interface MintParams extends MarketAction { keepYes: boolean; input: bigint; deadline: bigint }
export interface LimitParams extends MarketAction { isYes: boolean; input: bigint; priceBps: number }
export interface BookParams extends MarketAction { isYes: boolean; isBid: boolean; priceBps: number }
export interface VaultParams extends MarketAction { isYes: boolean; amount: bigint; deadline: bigint }

/** Ordinary Trade mints nothing unless the UI explicitly enables the fallback. */
export function buyTrade(context: ActionContext, params: BuyParams & { allowVaultMint?: boolean }): MsgCall {
  return buyWithPolicy(context, { ...params, allowVaultMint: params.allowVaultMint ?? false });
}

/** Advanced route policy, requiring a separate explicit confirmation in the UI. */
export function buyWithPolicy(context: ActionContext, params: BuyParams & { allowVaultMint: boolean }): MsgCall {
  return call(context, 'router', unifiedOrders(context.manifest) ? 'BuyUnified' : 'BuyWithPolicy', [
    marketId(params.marketId), boolean(params.buyYes), int64Amount(params.input),
    int64Amount(params.minOutput), bookLimit(params.bookLimitBps), recipient(context),
    boolean(params.allowVaultMint), deadline(params.deadline),
  ], params.input);
}

export function sellTrade(context: ActionContext, params: SellParams): MsgCall {
  return call(context, 'router', unifiedOrders(context.manifest) ? 'SellUnified' : 'SellWithSweep', [
    marketId(params.marketId), boolean(params.sellYes), int64Amount(params.input),
    int64Amount(params.minOutput), bookLimit(params.bookLimitBps), recipient(context), deadline(params.deadline),
  ]);
}

/** Explicit Buy + vault splits the full amount and credits both outcomes. */
export function mintAndVault(context: ActionContext, params: MintParams): MsgCall {
  return call(context, 'router', 'MintAndVaultWithDeadline', [
    marketId(params.marketId), int64Amount(params.input), boolean(params.keepYes), recipient(context), deadline(params.deadline),
  ], params.input);
}

interface OrderTerms {
  shares: bigint;
  collateral: bigint;
  expiresAt: bigint;
  partialFill: boolean;
}

function orderTerms(params: OrderTerms, isBid: boolean): string[] {
  const scaled = params.collateral * 10_000n;
  if (isBid ? scaled < params.shares : scaled > 9_999n * params.shares) {
    // One raw unit fewer of an ask (or more of a bid) would be routable when whole-unit rounding caused this.
    const rounding = isBid ? (params.collateral + 1n) * 10_000n >= params.shares : (params.collateral - 1n) * 10_000n <= 9_999n * params.shares;
    const edge = isBid ? 'A bid below 0.0001 GNOT per share cannot fill through the router.' : 'An ask above 0.9999 GNOT per share cannot fill through the router.';
    throw new Error(rounding ? `${edge} Rounding to whole units pushed this price past the edge; use a larger size.` : `${edge} The price is outside the routable range.`);
  }
  if (params.shares <= params.collateral) throw new Error('The order price must be below one GNOT per share.');
  return [int64Amount(params.shares), int64Amount(params.collateral), deadline(params.expiresAt), boolean(params.partialFill)];
}

function orderId(id: string): string {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid individual order hash.');
  return id;
}

export function createOrder(context: ActionContext, params: OrderTerms & MarketAction & { isYes: boolean; isBid: boolean }): MsgCall {
  return call(context, 'pmrouter', 'MakeOrder', [marketId(params.marketId), boolean(params.isYes), boolean(params.isBid),
    ...orderTerms(params, params.isBid), recipient(context)], params.isBid ? params.collateral : 0n);
}

/** Replacement loses queue priority. Already earned proceeds stay on the old order. */
export function replaceOrder(context: ActionContext, params: OrderTerms & { order: IndividualOrder }): MsgCall {
  const { order } = params;
  if (order.account !== context.account || !order.fillable || recipient(context) !== order.account) throw new Error('Only the owner can replace an active order.');
  const extra = order.isBid && params.collateral > order.remaining ? params.collateral - order.remaining : 0n;
  return call(context, 'pmrouter', 'ReplaceOrder', [orderId(order.id), ...orderTerms(params, order.isBid), int64Amount(order.remaining)], extra);
}

export function claimOrder(context: ActionContext, params: { id: string }): MsgCall {
  return call(context, 'pmrouter', 'ClaimProceeds', [orderId(params.id), recipient(context)]);
}

export function cancelOrder(context: ActionContext, params: { id: string }): MsgCall {
  return call(context, 'pmrouter', 'CancelOrder', [orderId(params.id), recipient(context)]);
}

/** Deposit owned shares into the pooled ask level. This creates no new pair. */
export function limitAsk(context: ActionContext, params: LimitParams): MsgCall {
  return call(context, 'orderbook', 'DepositShares', [
    marketId(params.marketId), boolean(params.isYes), int64Amount(params.input), price(params.priceBps), recipient(context),
  ]);
}

/** Bid input is collateral escrow, not a desired-share quantity. */
export function limitBid(context: ActionContext, params: LimitParams): MsgCall {
  return call(context, 'orderbook', 'CreateBidPool', [
    marketId(params.marketId), int64Amount(params.input), boolean(params.isYes), price(params.priceBps), recipient(context),
  ], params.input);
}

export function claimBook(context: ActionContext, params: BookParams): MsgCall {
  return call(context, 'orderbook', params.isBid ? 'ClaimBidShares' : 'ClaimProceeds', [
    marketId(params.marketId), boolean(params.isYes), price(params.priceBps), recipient(context),
  ]);
}

/** Zero explicitly selects all whole remaining units in this pooled position. */
export function withdrawBook(context: ActionContext, params: BookParams & { amount?: bigint }): MsgCall {
  return call(context, 'orderbook', params.isBid ? 'WithdrawFromBidPool' : 'WithdrawFromPool', [
    marketId(params.marketId), boolean(params.isYes), price(params.priceBps), int64Amount(params.amount ?? 0n, true), recipient(context),
  ]);
}

/** Close a depleted cycle and collect its remaining payout. */
export function exitBook(context: ActionContext, params: BookParams): MsgCall {
  return call(context, 'orderbook', params.isBid ? 'ExitDepletedBidPool' : 'ExitDepletedAskPool', [
    marketId(params.marketId), boolean(params.isYes), price(params.priceBps), recipient(context),
  ]);
}

export function migrateBook(context: ActionContext, params: BookParams & { newPriceBps: number; amount?: bigint }): MsgCall {
  if (params.priceBps === params.newPriceBps) throw new Error('Choose a different pooled price level.');
  return call(context, 'orderbook', params.isBid ? 'MigrateBidPosition' : 'MigrateAskPosition', [
    marketId(params.marketId), boolean(params.isYes), price(params.priceBps), price(params.newPriceBps),
    int64Amount(params.amount ?? 0n, true), recipient(context),
  ]);
}

export function depositVault(context: ActionContext, params: VaultParams): MsgCall {
  return call(context, 'router', 'DepositToVaultWithDeadline', [
    marketId(params.marketId), boolean(params.isYes), int64Amount(params.amount), recipient(context), deadline(params.deadline),
  ]);
}

/** This amount is a positive upper bound; zero is not the vault's all sentinel. */
export function withdrawVault(context: ActionContext, params: VaultParams): MsgCall {
  return call(context, 'router', 'WithdrawFromVaultWithDeadline', [
    marketId(params.marketId), boolean(params.isYes), int64Amount(params.amount), recipient(context), deadline(params.deadline),
  ]);
}

/** A single existing API collects proceeds and rewards across both vault sides. */
export function claimVault(context: ActionContext, params: MarketAction): MsgCall {
  return call(context, 'router', 'ClaimProceeds', [marketId(params.marketId), recipient(context)]);
}

export function split(context: ActionContext, params: MarketAction & { amount: bigint }): MsgCall {
  return call(context, 'pamm', 'Split', [marketId(params.marketId), int64Amount(params.amount), recipient(context)], params.amount);
}

/** Up to amount pairs are merged, bounded by actual YES and NO wallet balances. */
export function merge(context: ActionContext, params: MarketAction & { amount: bigint }): MsgCall {
  return call(context, 'pamm', 'Merge', [marketId(params.marketId), int64Amount(params.amount), recipient(context)]);
}

/** No amount means all winning wallet shares; an amount redeems that exact size. */
export function redeem(context: ActionContext, params: MarketAction & { amount?: bigint }): MsgCall {
  return params.amount === undefined
    ? call(context, 'pamm', 'Claim', [marketId(params.marketId), recipient(context)])
    : call(context, 'pamm', 'ClaimAmount', [marketId(params.marketId), int64Amount(params.amount), recipient(context)]);
}

/** Permissionless after trading closes; it does not resolve the market. */
export function settleBudget(context: ActionContext, params: MarketAction): MsgCall {
  return call(context, 'router', 'SettleRebalanceBudget', [marketId(params.marketId)]);
}

/** Treasury settlement after resolution; user-owned deposits remain claimable. */
export function finalizeMarket(context: ActionContext, params: MarketAction): MsgCall {
  return call(context, 'router', 'FinalizeMarket', [marketId(params.marketId)]);
}

export function fundIncentives(context: ActionContext, params: MarketAction & { amount: bigint }): MsgCall {
  return call(context, 'router', 'FundBudget', [marketId(params.marketId), int64Amount(params.amount)], params.amount);
}

/** Liquidity calls are offered only where the deployment budgets both of them. */
export function liquiditySupported(manifest: DeploymentManifest): boolean {
  return !!manifest.gas.actions?.['router.ProvideLiquidity'] && !!manifest.gas.actions['pamm.RemoveLiquidityToCollateral'];
}

/**
 * Split one collateral amount and offer it all to the AMM. No vault deposit is made.
 * The minimums are in YES/NO terms and are mapped to the canonical pool order here.
 */
export function provideLiquidity(context: ActionContext, params: MarketAction & {
  collateral: bigint; minYes: bigint; minNo: bigint; yesIs0: boolean; deadline: bigint;
}): MsgCall {
  const [min0, min1] = params.yesIs0 ? [params.minYes, params.minNo] : [params.minNo, params.minYes];
  return call(context, 'router', 'ProvideLiquidity', [
    marketId(params.marketId), int64Amount(params.collateral), '0', '0', int64Amount(params.collateral),
    int64Amount(min0, true), int64Amount(min1, true), recipient(context), deadline(params.deadline),
  ], params.collateral);
}

/** Burn LP tokens for collateral. Unpaired or losing shares return to the caller's wallet. */
export function removeLiquidity(context: ActionContext, params: MarketAction & {
  feeId: string; liquidity: bigint; minYes: bigint; minNo: bigint; minCollateral: bigint; yesIs0: boolean; deadline: bigint;
}): MsgCall {
  const [min0, min1] = params.yesIs0 ? [params.minYes, params.minNo] : [params.minNo, params.minYes];
  if (!params.feeId) throw new Error('This market has no AMM fee tier.');
  return call(context, 'pamm', 'RemoveLiquidityToCollateral', [
    marketId(params.marketId), params.feeId, int64Amount(params.liquidity),
    int64Amount(min0, true), int64Amount(min1, true), int64Amount(params.minCollateral, true), recipient(context), deadline(params.deadline),
  ]);
}

/**
 * MsgCall cannot carry the []string argument of pamm.ClaimMany (the VM only converts
 * primitive and byte-slice arguments), so each market gets its own Claim in one transaction.
 */
export function redeemMany(context: ActionContext, marketIds: string[]): MsgCall[] {
  if (marketIds.length < 1 || marketIds.length > 16) throw new Error('Redeem between 1 and 16 markets per transaction.');
  return [...new Set(marketIds)].map(id => redeem(context, { marketId: id }));
}

export function marketId(value: string): string {
  if (!/^[a-f0-9]{64}$/.test(value)) throw new Error('Market ID must be the canonical 32-byte on-chain ID.');
  return value;
}

export function bookLimit(value: number): string {
  // The router's 0 sentinel skips the book. 10,000 is also accepted on-chain,
  // but disallowed here because it deceptively resembles an unrestricted ceiling.
  if (!Number.isSafeInteger(value) || value < 0 || value >= 10_000) throw new Error('Book limit must be 0 (skip) or 1–9,999 bps.');
  return String(value);
}

export function deadline(value: bigint): string {
  return int64Amount(value);
}

function price(value: number): string {
  if (value === 0) throw new Error('A pooled limit price must be 1–9,999 bps.');
  return bookLimit(value);
}

function boolean(value: boolean): string {
  if (typeof value !== 'boolean') throw new Error('Native boolean arguments must be explicit.');
  return value ? 'true' : 'false';
}

function recipient(context: ActionContext): string {
  return assertGnoAddress(context.recipient ?? context.account);
}

function call(context: ActionContext, realm: 'router' | 'pamm' | 'orderbook' | 'pmrouter', functionName: string, args: string[], sendRaw = 0n): MsgCall {
  if (realm === 'pmrouter' && !unifiedOrders(context.manifest)) throw new Error('This deployment has not verified individual order support.');
  return makeCall({
    caller: context.account,
    packagePath: context.manifest.realms[realm]!, functionName, args, sendRaw,
    maxDepositRaw: context.manifest.gas.maxDepositRaw,
  });
}
