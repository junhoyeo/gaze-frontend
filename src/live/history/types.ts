/** Public index responses use exact decimal strings. Indexed data is never a balance authority. */
export interface HistoryIdentity {
  schemaVersion: 1;
  deploymentId: string;
  chainId: string;
  protocolRevision: string;
  gnoRevision: string;
  anchor: { height: string; blockHash: string };
}

export interface HistoryCoverage {
  fromHeight: string;
  throughHeight: string;
  chainHeight: string;
  /** Every requested block is present; this does not attest the node or an account's opening basis. */
  continuous: boolean;
  caughtUp: boolean;
  gaps: string[];
  updatedAt: string;
}

export interface HistoryStatus {
  identity: HistoryIdentity;
  coverage: HistoryCoverage;
  indexedTransactions: number;
  indexedMarkets: number;
  indexedAccounts: number;
  accountingMethod: 'block-weighted-average-v1';
  balanceAuthority: 'configured-gno-rpc';
}

export interface IndexedCall {
  type: string;
  caller?: string;
  packagePath?: string;
  functionName?: string;
  args?: string[];
  sendRaw?: string;
}

export interface HistoryAction {
  packagePath: string;
  type: string;
  attributes: Record<string, string>;
}

export interface HistoryTransaction {
  hash: string;
  height: string;
  index: number;
  timestamp: string;
  success: boolean;
  error: string | null;
  callers: string[];
  accounts: string[];
  marketIds: string[];
  calls: IndexedCall[];
  actions: HistoryAction[];
  memo: string;
  gasFeeRaw: string | null;
  storageDepositRaw: string;
  storageRefundRaw: string;
  /** Exact included native bytes retained for independent checking. */
  txBytes: string;
}

export interface HistoryPosition {
  account: string;
  marketId: string;
  asOfHeight: string;
  /** Shares across wallet, vault, ask inventory and acquired bid shares. */
  yesRaw: string;
  noRaw: string;
  /** Claimable collateral plus unspent bid collateral. Never labeled profit. */
  collateralRaw: string;
  yesCostBasisRaw: string | null;
  noCostBasisRaw: string | null;
  remainingCostBasisRaw: string | null;
  realizedPnlRaw: string | null;
  unrealizedPnlRaw: string | null;
  markedShareValueRaw: string | null;
  /** Includes claimable collateral and unspent bid escrow, excludes wallet GNOT. */
  markedPositionValueRaw: string | null;
  rewardsEarnedRaw: string | null;
  gasFeeRaw: string;
  storageDepositRaw: string;
  storageRefundRaw: string;
  /** Fee allocation to this market can be unknown for a transaction spanning markets. */
  chainCostAttributionComplete: boolean;
  basisKnown: boolean;
  reasons: string[];
  method: 'block-weighted-average-v1';
  /** Realized P&L excludes reward income, gas and storage; valuation is a spot estimate. */
  accountingNotes: string[];
  active: boolean;
}

export interface HistoryAccount {
  identity: HistoryIdentity;
  coverage: HistoryCoverage;
  account: string;
  transactions: HistoryTransaction[];
  nextCursor: string | null;
  positions: HistoryPosition[];
  positionsNextCursor: string | null;
  totals: {
    gasFeeRaw: string;
    storageDepositRaw: string;
    storageRefundRaw: string;
    feeHistoryComplete: boolean;
  };
}

export interface HistoricalPricePoint {
  height: string;
  timestamp: string;
  /** A queried committed-state spot, never an invented candle or quote. */
  spotYesBps: number | null;
  reserveYesRaw: string;
  reserveNoRaw: string;
  resolved: boolean;
  outcome: boolean | null;
  source: 'committed-state';
}

export interface HistoricalTradePoint {
  hash: string;
  transactionIndex: number;
  receiptIndex: number;
  height: string;
  timestamp: string;
  account: string;
  recipient: string;
  action: 'buy' | 'sell' | 'mint-vault';
  outcome: 'yes' | 'no';
  collateralRaw: string;
  sharesRaw: string;
  /** The receipt's aggregate average price, in collateral raw units / share raw units. */
  averagePriceNumerator: string;
  averagePriceDenominator: string;
  priceKind: 'directional-execution' | 'combined-input-ratio';
  oppositeVaultSharesRaw: string;
  source: 'executed-receipt';
}

export interface HistoryMarket {
  identity: HistoryIdentity;
  coverage: HistoryCoverage;
  marketId: string;
  points: HistoricalPricePoint[];
  trades: HistoricalTradePoint[];
  nextCursor: string | null;
  tradesNextCursor: string | null;
  interpolation: 'step';
}
