/** Test-only HTTP history responses; this fixture is not native indexing evidence. */
import type { DeploymentManifest } from '../../../src/live/core/manifest';
import { decodeNativeTransaction } from '../../../src/live/core/native-transaction';
import type { HistoryAccount, HistoryMarket, HistoryPosition, HistoryTransaction, HistoricalTradePoint } from '../../../src/live/history/types';
import { LIVE_ACCOUNT, LIVE_MARKET, type LiveNodeFixture } from './node';

export function historyResponse(fixture: LiveNodeFixture, manifest: DeploymentManifest, url: URL): HistoryAccount | HistoryMarket {
  const identity = { schemaVersion: 1 as const, deploymentId: manifest.deploymentId, chainId: manifest.chainId,
    protocolRevision: manifest.protocolRevision, gnoRevision: manifest.gnoRevision, anchor: manifest.anchor! };
  const coverage = { fromHeight: '1', throughHeight: String(fixture.height), chainHeight: String(fixture.height), continuous: true, caughtUp: true, gaps: [], updatedAt: new Date().toISOString() };
  const transactions: HistoryTransaction[] = [], trades: HistoricalTradePoint[] = [];
  for (const [hash, raw] of fixture.transactions) {
    const tx = raw as unknown as { height: string; tx: string; tx_result: { ResponseBase: { Events: Array<{ attrs: Array<{ key: string; value: string }> }> } } };
    const native = decodeNativeTransaction(tx.tx);
    const receipt = JSON.parse(tx.tx_result.ResponseBase.Events[0]!.attrs[0]!.value) as Record<string, string | boolean>;
    const timestamp = new Date(Date.now() - Number(fixture.height - BigInt(tx.height)) * 2_000).toISOString();
    const calls = native.messages.map(message => {
      if (message.type !== '/vm.m_call') throw new Error('Unexpected fixture call type');
      return { type: message.type, caller: message.value.caller, packagePath: message.value.pkg_path, functionName: message.value.func, args: message.value.args,
        sendRaw: message.value.send.replace('ugnot', '') || '0' };
    });
    const accounts = [...new Set([String(receipt.account), String(receipt.recipient)])];
    transactions.push({ hash, height: tx.height, index: 0, timestamp, success: true, error: null, callers: [String(receipt.account)], accounts,
      marketIds: [LIVE_MARKET], calls, actions: [], memo: native.memo, gasFeeRaw: native.fee.gasFeeRaw,
      storageDepositRaw: '0', storageRefundRaw: '0', txBytes: tx.tx });
    const sell = receipt.action === 'sell';
    const shares = sell ? BigInt(String(receipt.inputSharesRaw)) - BigInt(String(receipt.buyYes ? receipt.returnedYesRaw : receipt.returnedNoRaw)) : BigInt(String(receipt.desiredSharesRaw));
    const collateral = sell ? BigInt(String(receipt.collateralOutRaw)) : BigInt(String(receipt.inputRaw)) - BigInt(String(receipt.refundRaw));
    if (shares > 0n) trades.push({ hash, transactionIndex: 0, receiptIndex: 0, height: tx.height, timestamp, account: String(receipt.account), recipient: String(receipt.recipient),
      action: receipt.action as HistoricalTradePoint['action'], outcome: receipt.buyYes ? 'yes' : 'no', collateralRaw: collateral.toString(), sharesRaw: shares.toString(),
      averagePriceNumerator: collateral.toString(), averagePriceDenominator: shares.toString(), source: 'executed-receipt',
      priceKind: receipt.action === 'mint-vault' ? 'combined-input-ratio' : 'directional-execution', oppositeVaultSharesRaw: String(receipt.oppositeVaultSharesRaw ?? '0') });
  }
  transactions.reverse(); trades.reverse();
  if (url.pathname.includes('/v1/markets/')) {
    return { identity, coverage, marketId: LIVE_MARKET, interpolation: 'step', nextCursor: null, tradesNextCursor: null, trades,
      points: Array.from({ length: 12 }, (_, i) => ({ height: (fixture.height - 11n + BigInt(i)).toString(), timestamp: new Date(Date.now() - (11 - i) * 2_000).toISOString(),
        spotYesBps: 3_700 + i * 30, reserveYesRaw: String(6_000_000_000n - BigInt(i) * 1_000_000n), reserveNoRaw: String(4_000_000_000n + BigInt(i) * 1_000_000n), resolved: false, outcome: null, source: 'committed-state' as const })) };
  }
  const owned = fixture.assets(), ambiguous = trades.some(trade => trade.action === 'sell');
  const cost = trades.filter(trade => trade.action !== 'sell').reduce((total, trade) => total + BigInt(trade.collateralRaw), 0n);
  const fee = transactions.reduce((total, tx) => total + BigInt(tx.gasFeeRaw!), 0n);
  const sharesValue = (owned.yes + owned.vaultYes) * 4n / 10n + (owned.no + owned.vaultNo) * 6n / 10n;
  const collateral = fixture.vaultProceeds + fixture.vaultRewards;
  const position: HistoryPosition = { account: LIVE_ACCOUNT, marketId: LIVE_MARKET, asOfHeight: String(fixture.height),
    yesRaw: String(owned.yes + owned.vaultYes), noRaw: String(owned.no + owned.vaultNo), collateralRaw: String(collateral),
    yesCostBasisRaw: ambiguous ? null : cost.toString(), noCostBasisRaw: ambiguous ? null : '0', remainingCostBasisRaw: ambiguous ? null : cost.toString(),
    realizedPnlRaw: ambiguous ? null : '0', unrealizedPnlRaw: ambiguous ? null : String(sharesValue - cost), markedShareValueRaw: String(sharesValue),
    markedPositionValueRaw: String(sharesValue + collateral), rewardsEarnedRaw: String(fixture.vaultRewards), gasFeeRaw: String(fee), storageDepositRaw: '0', storageRefundRaw: '0',
    chainCostAttributionComplete: true, basisKnown: !ambiguous, reasons: ambiguous ? ['opposite_sale_remainder_cost_allocation_unknown'] : [],
    method: 'block-weighted-average-v1', accountingNotes: ['UI fixture only. Native index verification is recorded separately.'], active: owned.yes + owned.no + owned.vaultYes + owned.vaultNo > 0n };
  return { identity, coverage, account: LIVE_ACCOUNT, transactions, nextCursor: null, positions: [position], positionsNextCursor: null,
    totals: { gasFeeRaw: String(fee), storageDepositRaw: '0', storageRefundRaw: '0', feeHistoryComplete: true } };
}
