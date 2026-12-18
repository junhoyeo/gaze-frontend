/** Live values are chain-derived. All asset quantities remain raw bigint. */
export type Outcome = 'yes' | 'no';
export type Venue = 'book' | 'orders' | 'vault' | 'amm' | 'mint';
export type TradeAction = 'buy' | 'mint-vault' | 'sell';

export interface BookLevel {
  priceBps: number;
  /** Ask depth is shares. Bid depth is collateral. */
  depth: bigint;
}

export interface OutcomeBook {
  asks: BookLevel[];
  bids: BookLevel[];
}

export interface OrderDepth {
  registered: boolean;
  truncated: boolean;
  yes: OutcomeBook;
  no: OutcomeBook;
}

export interface IndividualOrder {
  id: string;
  marketId: string;
  account: string;
  isYes: boolean;
  isBid: boolean;
  /** Indicative only. Null if outside the display range. */
  priceBps: number | null;
  shares: bigint;
  collateral: bigint;
  sharesFilled: bigint;
  collateralFilled: bigint;
  /** Bid collateral or ask shares still held in escrow, including expired orders. */
  remaining: bigint;
  /** Acquired shares for bids, earned collateral for asks. */
  claimable: bigint;
  active: boolean;
  partialFill: boolean;
  fillable: boolean;
  expiresAt: bigint;
  expired: boolean;
}

export interface OrderPage {
  account: string;
  orders: IndividualOrder[];
  total: number;
  nextOffset: number | null;
  observedAt: bigint;
  observedHeight: bigint;
}

/** One account's individual orders for a market, read across every page the budget allowed. */
export interface OrderSnapshot {
  orders: IndividualOrder[];
  /** False when the page budget ran out or new orders kept moving the window. The rows are partial. */
  complete: boolean;
  reads: Array<{ observedHeight: bigint; observedAt: bigint }>;
}

export interface LiveMarket {
  id: string;
  yesId: string;
  noId: string;
  title: string;
  creator: string;
  resolver: string;
  collateralDenom: 'ugnot';
  closeTime: bigint;
  resolved: boolean;
  outcome: boolean | null;
  open: boolean;
  bootstrapped: boolean;
  feeId: string;
  /** Informational pool spot price. Never use as an average trade fill. */
  spotYesBps: number | null;
  feeBps: number | null;
  resolverFeeBps: number;
  reserveYes: bigint;
  reserveNo: bigint;
  vaultYes: bigint;
  vaultNo: bigint;
  book: { yes: OutcomeBook; no: OutcomeBook };
  fifo?: OrderDepth;
  observedHeight: bigint;
  observedAt: bigint;
}

export interface MarketPage {
  markets: LiveMarket[];
  offset: number;
  count: number;
  total: number;
  nextOffset: number | null;
}

/** A maker position belongs to a pooled price level, not an individual order. */
export interface BookPosition {
  marketId: string;
  poolId: string;
  isYes: boolean;
  isBid: boolean;
  priceBps: number;
  units: bigint;
  /** Shares for asks; collateral for bids. */
  remaining: bigint;
  /** Collateral for asks; acquired shares for bids. */
  claimable: bigint;
  /** Existing API exposes folded units, not a stable individual order/cycle ID. */
  cycle: string | null;
}

export interface BookPositionPage {
  account: string;
  positions: BookPosition[];
  nextCursor: string | null;
  hasMore: boolean;
  observedHeight: bigint;
  observedAt: bigint;
}

export interface LivePosition {
  marketId: string;
  account: string;
  walletYes: bigint;
  walletNo: bigint;
  vaultYes: bigint;
  vaultNo: bigint;
  /** Combined sale proceeds and rewards. ClaimProceeds collects both sides. */
  claimable: bigint;
  pendingYes: bigint;
  pendingNo: bigint;
  /** Null only when legacy pending collateral cannot be attributed exactly. */
  claimableProceeds: bigint | null;
  rewards: bigint | null;
  accountingComplete: boolean;
  accountingReason: string | null;
  cooldownRemaining: bigint;
  unlockAt: bigint;
  hasYesDeposit: boolean;
  hasNoDeposit: boolean;
  hasUnrealizedReward: boolean;
  book: BookPosition[];
  orders?: IndividualOrder[];
  ordersTruncated?: boolean;
  /** AMM LP holdings, attached by the portfolio scan for bootstrapped markets. */
  liquidity?: LiquidityPosition;
  bookTruncated: boolean;
  observedHeight: bigint;
  observedAt: bigint;
}

export interface VaultAccountingSide {
  accountingComplete: boolean;
  claimable: bigint;
  proceeds: bigint | null;
  rewards: bigint | null;
}

export interface VaultAccounting extends VaultAccountingSide {
  marketId: string;
  account: string;
  accountingReason: string | null;
  yes: VaultAccountingSide;
  no: VaultAccountingSide;
  cooldownRemaining: bigint;
  unlockAt: bigint;
  observedHeight: bigint;
  observedAt: bigint;
}

/** One account's AMM LP tokens with the pool snapshot used to value them. */
export interface LiquidityPosition {
  marketId: string;
  feeId: string;
  poolId: string;
  /** True when YES is token0 of the canonical pool pair. */
  yesIs0: boolean;
  lpBalance: bigint;
  lpSupply: bigint;
  reserveYes: bigint;
  reserveNo: bigint;
  /** Pro-rata pool shares behind the LP balance, rounded down as the pool does. */
  yes: bigint;
  no: bigint;
}

export interface PayoutCondition {
  registered: boolean;
  blockNumberMin: bigint;
  blockNumber: bigint;
  numerator: string;
  denominator: string;
  settled: boolean;
  outcome: boolean;
}

export interface PortfolioEntry {
  market: LiveMarket;
  position: LivePosition;
  redeemableShares: bigint;
}

export interface PortfolioPage {
  positions: PortfolioEntry[];
  scannedMarkets: number;
  totalMarkets: number;
  nextOffset: number | null;
  bookTruncated: boolean;
  /** No cost basis is inferred from current balances alone. */
  costBasis: null;
}

export interface RouteAllocation {
  venue: Venue;
  /** Spent collateral for buys; received collateral for sells. */
  collateral: bigint;
  /** Received desired shares for buys; shares offered to the venue for sells. */
  shares: bigint;
}

export interface VaultEffect {
  oppositeIsYes: boolean;
  oppositeShares: bigint;
  previousUnlockAt: bigint;
  unlockAt: bigint;
  cooldownSeconds: bigint;
  extendsCooldown: boolean;
}

export interface RouteReason {
  venue: Venue;
  reason: string;
}

export interface BookFill {
  venue: 'book' | 'orders';
  orderHash: string;
  shares: bigint;
  collateral: bigint;
  priceShares: bigint;
  priceCollateral: bigint;
}

export interface RouteQuote {
  bookFills?: BookFill[];
  bookTruncated?: boolean;
  schemaVersion: 1;
  kind: 'quote' | 'receipt';
  action: TradeAction;
  mode: 'trade' | 'buy-vault';
  marketId: string;
  account: string;
  recipient: string;
  buyYes: boolean;
  allowVaultMint: boolean;
  /** Collateral for buy/mint-vault, shares for sell. */
  inputAmount: bigint;
  inputCollateral: bigint;
  inputShares: bigint;
  desiredShares: bigint;
  collateralOut: bigint;
  refund: bigint;
  allocations: RouteAllocation[];
  vault: VaultEffect;
  deadline: bigint;
  observedHeight: bigint;
  observedAt: bigint;
  bookLimitBps: number;
  feeBps: number | null;
  resolverFeeBps: number;
  minimumOutput: bigint | null;
  /** Null means unavailable, not zero. Included in venue output when known. */
  fees: bigint | null;
  unavailableReasons: RouteReason[];
  returnedYes: bigint | null;
  returnedNo: bigint | null;
}

export interface BuyQuoteRequest {
  marketId: string;
  buyYes: boolean;
  input: bigint;
  bookLimitBps: number;
  account: string;
  recipient?: string;
  allowVaultMint?: boolean;
  deadline: bigint;
}

export interface MintQuoteRequest {
  marketId: string;
  keepYes: boolean;
  input: bigint;
  account: string;
  recipient?: string;
  deadline: bigint;
}

export interface SellQuoteRequest {
  marketId: string;
  sellYes: boolean;
  input: bigint;
  bookLimitBps: number;
  account: string;
  recipient?: string;
  deadline: bigint;
}

export interface ReceiptBinding {
  action: TradeAction;
  marketId: string;
  account: string;
  recipient: string;
  buyYes: boolean;
  input: bigint;
  allowVaultMint: boolean;
  routerPath?: string;
  unified?: boolean;
  deadline?: bigint;
  minimumOutput?: bigint;
  bookLimitBps?: number;
}

export interface RoutePercentage {
  venue: Venue | 'refund';
  amount: bigint;
  /** Number conversion is limited to this bounded presentation value. */
  bps: number;
  percent: string;
}

export interface PayoutPreview {
  cost: bigint;
  acquiredShares: bigint;
  averagePrice: string;
  grossWinningPayout: bigint;
  grossMultiple: string;
  settlementFee: bigint;
  netWinningPayout: bigint;
  chainFee: bigint;
  estimatedWinningProfit: bigint;
}

export interface OutcomeValue {
  outcome: Outcome;
  walletWinningShares: bigint;
  vaultWinningShares: bigint;
  grossWinningRedemption: bigint;
  estimatedRedemptionAfterFee: bigint;
  claimableCollateral: bigint;
  /** Estimated final assets before gas and changes from future inventory sales. */
  estimatedTotal: bigint;
}
