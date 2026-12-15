import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { decodeText } from '../src/live/core/encoding';
import { decodeEvalResponse, decodeTransactionResult } from '../src/live/core/rpc';
import type { DeploymentManifest } from '../src/live/core/manifest';
import {
  buyTrade, buyWithPolicy, claimBook, depositVault, limitAsk, limitBid, mintAndVault, redeem,
  sellTrade, withdrawBook, withdrawVault,
} from '../src/live/data/actions';
import { LiveApi, type LiveRpc } from '../src/live/data/api';
import {
  conditionalBidShares, formatRatio, maxSpendable, minimumOutput, outcomeValues,
  payoutPreview, quoteOutcomeValues, routePercentages,
} from '../src/live/data/pricing';
import { decodeMarket, decodePosition, decodeReceipts, decodeRouteQuote, receiptForTransaction, receiptFromEvents } from '../src/live/data/schema';
import type { ReceiptExpectation } from '../src/live/core/transactions';
import type { ReceiptBinding } from '../src/live/data/types';

// Canonical addresses from the protocol's native-node fixture. No secrets.
const ACCOUNT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const RECIPIENT = 'g1wfjhxmmvwejhyh6lta047h6lta047h6ly7qcew';
const ID = 'a'.repeat(64);
const NO_ID = 'b'.repeat(64);
const ROUTER = 'gno.land/r/gaze/router';
const EXPIRY = 2_000_000_300n;
const manifest: DeploymentManifest = {
  schemaVersion: 1, deploymentId: 'test-reset-1', chainId: 'dev', rpcUrl: 'http://127.0.0.1:26657',
  protocolRevision: '1'.repeat(40), gnoRevision: '2'.repeat(40), coinDenom: 'ugnot', shareDecimals: 6,
  realms: { router: ROUTER, pamm: 'gno.land/r/gaze/pamm', shares: 'gno.land/r/gaze/shares', orderbook: 'gno.land/r/gaze/orderbook' },
  gas: { feeRaw: '1000000', wanted: '100000000', maxDepositRaw: '250000' },
  capabilities: { qevalJson: true, simulation: true },
};
const context = { manifest, account: ACCOUNT, recipient: RECIPIENT };

function marketWire() {
  return {
    schemaVersion: 1, id: ID, noId: NO_ID, description: 'A market from the chain', creator: ACCOUNT, resolver: ACCOUNT,
    collateral: 'ugnot', close: '2000000100', resolved: false, outcome: false, bootstrapped: true, open: true,
    feeId: 'fee', spotYesBps: 4000, feeBps: 30, resolverFeeBps: 100,
    reserveYesRaw: '9007199254740993', reserveNoRaw: '1000000', vaultYesRaw: '0', vaultNoRaw: '0',
    book: { yes: { asks: [{ priceBps: 3900, depthRaw: '1000000' }], bids: [] }, no: { asks: [], bids: [] } },
    observedHeight: '42', observedAt: '2000000000',
  };
}

function positionWire() {
  return {
    schemaVersion: 1, marketId: ID, account: ACCOUNT, walletYesRaw: '60000000', walletNoRaw: '17',
    vaultYesRaw: '0', vaultNoRaw: '0', claimableRaw: '0', pendingYesRaw: '0', pendingNoRaw: '0',
    saleProceedsRaw: null, rewardsRaw: null, costBasisRaw: null,
    cooldownRemaining: '0', unlockAt: '0', hasYesDeposit: false, hasNoDeposit: false, hasUnrealizedReward: false,
    book: [], bookTruncated: false, observedHeight: '42', observedAt: '2000000000',
  };
}

function buyWire() {
  return {
    schemaVersion: 1, kind: 'quote', action: 'buy', marketId: ID, account: ACCOUNT, recipient: RECIPIENT,
    buyYes: true, allowVaultMint: false, inputRaw: '100000000', minimumOutputRaw: '0', refundRaw: '0',
    desiredSharesRaw: '250000000', oppositeVaultSharesRaw: '0',
    deadline: EXPIRY.toString(), observedHeight: '42', observedAt: '2000000000', bookLimitBps: 9999,
    feeBps: 30, resolverFeeBps: 100, feesRaw: null, chainFeesExcluded: true,
    routes: [
      { venue: 'book', collateralRaw: '40000000', sharesRaw: '100000000' },
      { venue: 'vault', collateralRaw: '0', sharesRaw: '0' },
      { venue: 'amm', collateralRaw: '60000000', sharesRaw: '150000000' },
      { venue: 'mint', collateralRaw: '0', sharesRaw: '0' },
    ],
    unavailableReasons: [{ venue: 'vault', reason: 'history-not-ready' }],
    vault: { oppositeIsYes: false, oppositeSharesRaw: '0', previousUnlockAt: '0', unlockAt: '0', cooldownSeconds: '0', extendsCooldown: false },
  };
}

function mintWire() {
  const value = buyWire();
  return {
    ...value, action: 'mint-vault', allowVaultMint: true, desiredSharesRaw: '100000000', oppositeVaultSharesRaw: '100000000', bookLimitBps: 0,
    minimumOutputRaw: '100000000', routes: value.routes.map(route => ({ ...route, collateralRaw: route.venue === 'mint' ? '100000000' : '0', sharesRaw: route.venue === 'mint' ? '100000000' : '0' })),
    vault: { oppositeIsYes: false, oppositeSharesRaw: '100000000', previousUnlockAt: '2000010000', unlockAt: '2000021600', cooldownSeconds: '21600', extendsCooldown: true },
  };
}

function sellWire() {
  return {
    schemaVersion: 1, kind: 'quote', action: 'sell', marketId: ID, account: ACCOUNT, recipient: RECIPIENT,
    buyYes: true, allowVaultMint: false, inputRaw: '100', inputSharesRaw: '100', minimumOutputRaw: '0',
    collateralOutRaw: '50', desiredSharesRaw: '0', refundRaw: '0', oppositeVaultSharesRaw: '0', returnedYesRaw: '1', returnedNoRaw: '2',
    deadline: EXPIRY.toString(), observedHeight: '42', observedAt: '2000000000', bookLimitBps: 1,
    feeBps: 30, resolverFeeBps: 100, feesRaw: null, chainFeesExcluded: true,
    routes: [{ venue: 'book', collateralRaw: '20', sharesRaw: '40' }, { venue: 'amm', collateralRaw: '30', sharesRaw: '59' }],
  };
}

function event(receipt: unknown, path = ROUTER) { return { '@type': '/gno.Event', type: 'TradeReceipt', pkg_path: path, attrs: [{ key: 'receipt', value: JSON.stringify(receipt) }] }; }
const binding: ReceiptBinding = { action: 'buy', marketId: ID, account: ACCOUNT, recipient: RECIPIENT, buyYes: true, input: 100_000_000n, allowVaultMint: false, deadline: EXPIRY, routerPath: ROUTER };

describe('exact live views and route accounting', () => {
  test('retains large raw balances, pool depth units, and unavailable accounting as null', () => {
    const market = decodeMarket(marketWire());
    expect(market.reserveYes).toBe(9_007_199_254_740_993n);
    expect(market.book.yes.asks[0]).toEqual({ priceBps: 3900, depth: 1_000_000n });
    expect(market.outcome).toBeNull();
    const position = decodePosition(positionWire());
    expect(position.walletYes).toBe(60_000_000n);
    expect(position.walletNo).toBe(17n);
    expect(position.claimableProceeds).toBeNull();
    expect(position.rewards).toBeNull();
    expect(() => decodeMarket({ ...marketWire(), reserveYesRaw: 9007199254740993 })).toThrow('canonical decimal string');
    expect(() => decodePosition({ ...positionWire(), claimableRaw: '1' })).toThrow('reconcile');
  });

  test('uses spent collateral after refund and reconciles per-venue percentages', () => {
    const wire = buyWire();
    wire.refundRaw = '20000000';
    wire.routes[2] = { venue: 'amm', collateralRaw: '40000000', sharesRaw: '100000000' };
    wire.desiredSharesRaw = '200000000';
    const quote = decodeRouteQuote(wire);
    const percentages = routePercentages(quote);
    expect(percentages.map(row => [row.venue, row.bps])).toEqual([['book', 4000], ['vault', 0], ['amm', 4000], ['mint', 0], ['refund', 2000]]);
    expect(percentages.reduce((sum, row) => sum + row.bps, 0)).toBe(10_000);
    expect(payoutPreview(quote, 100, 1_000_000n)).toMatchObject({ cost: 80_000_000n, averagePrice: '0.400000', grossMultiple: '2.50', settlementFee: 2_000_000n, estimatedWinningProfit: 117_000_000n });
    expect(quote.fees).toBeNull();
  });

  test('accepts a fallback quote whose mint venue creates the opposite vault position', () => {
    const wire = buyWire();
    wire.allowVaultMint = true;
    wire.routes[2] = { venue: 'amm', collateralRaw: '30000000', sharesRaw: '75000000' };
    wire.routes[3] = { venue: 'mint', collateralRaw: '30000000', sharesRaw: '30000000' };
    wire.desiredSharesRaw = '205000000';
    wire.oppositeVaultSharesRaw = '30000000';
    wire.vault = { oppositeIsYes: false, oppositeSharesRaw: '30000000', previousUnlockAt: '0', unlockAt: '2000021600', cooldownSeconds: '21600', extendsCooldown: false };
    const quote = decodeRouteQuote(wire);
    expect(quote.allowVaultMint).toBeTrue();
    expect(quote.vault.oppositeShares).toBe(30_000_000n);
    expect(quote.vault.oppositeIsYes).toBeFalse();
    expect(routePercentages(quote).map(row => [row.venue, row.bps])).toEqual([['book', 4000], ['vault', 0], ['amm', 3000], ['mint', 3000], ['refund', 0]]);
    expect(() => decodeRouteQuote({ ...wire, allowVaultMint: false })).toThrow('forbids');
    expect(() => decodeRouteQuote({ ...wire, vault: { ...wire.vault, oppositeIsYes: true } })).toThrow('opposite outcome');
  });

  test('rejects missing collateral, inconsistent output shares, or a forbidden mint', () => {
    expect(() => decodeRouteQuote({ ...buyWire(), refundRaw: '1' })).toThrow('reconcile');
    expect(() => decodeRouteQuote({ ...buyWire(), desiredSharesRaw: '1' })).toThrow('reconcile');
    expect(() => decodeRouteQuote({ ...mintWire(), action: 'buy', allowVaultMint: false })).toThrow('forbids');
    expect(() => decodeRouteQuote({ ...buyWire(), inputRaw: '0100000000' })).toThrow('canonical');
  });

  test('rounds display percentages to 100% without changing exact quantities', () => {
    const wire = buyWire();
    wire.inputRaw = '3'; wire.refundRaw = '1'; wire.desiredSharesRaw = '2';
    wire.routes = [{ venue: 'book', collateralRaw: '1', sharesRaw: '1' }, { venue: 'amm', collateralRaw: '1', sharesRaw: '1' }];
    const percentages = routePercentages(decodeRouteQuote(wire));
    expect(percentages.map(row => row.bps)).toEqual([3334, 0, 3333, 0, 3333]);
    expect(percentages.map(row => row.amount)).toEqual([1n, 0n, 1n, 0n, 1n]);
  });

  test('shows both outcome assets for Buy + vault and no directional multiple', () => {
    const quote = decodeRouteQuote(mintWire());
    expect(quote.vault.extendsCooldown).toBe(true);
    expect(quote.vault.unlockAt).toBe(2_000_021_600n);
    expect(payoutPreview(quote, 100, 1n)).toBeNull();
    expect(quoteOutcomeValues(quote, 100).map(value => [value.outcome, value.walletWinningShares, value.vaultWinningShares, value.estimatedTotal])).toEqual([
      ['yes', 100_000_000n, 0n, 99_000_000n], ['no', 0n, 100_000_000n, 99_000_000n],
    ]);
  });

  test('accounts for both sale leftovers rather than subtracting the requested input', () => {
    const quote = decodeRouteQuote(sellWire());
    expect(quote.collateralOut).toBe(50n);
    expect(quote.returnedYes).toBe(1n);
    expect(quote.returnedNo).toBe(2n);
    expect(routePercentages(quote)).toEqual([]);
    expect(payoutPreview(quote, 100, 0n)).toBeNull();
    expect(() => decodeRouteQuote({ ...sellWire(), returnedYesRaw: '0' })).toThrow('reconcile');
  });

  test('projected portfolio value includes each outcome and combined claimable only once', () => {
    const position = decodePosition({ ...positionWire(), vaultNoRaw: '5000000', claimableRaw: '3000000', pendingYesRaw: '1000000', pendingNoRaw: '2000000' });
    expect(outcomeValues(position, decodeMarket(marketWire())).map(value => value.estimatedTotal)).toEqual([62_400_000n, 7_950_017n]);
    expect(conditionalBidShares(100_000_000n, 4000)).toBe(250_000_000n);
  });

  test('keeps exact price arithmetic and reserves the full explicit signing budget', () => {
    expect(formatRatio(9_007_199_254_740_993n, 3n, 2)).toBe('3002399751580331.00');
    expect(minimumOutput(250_000_000n, 50)).toBe(248_750_000n);
    expect(minimumOutput(1n, 9999)).toBe(1n);
    expect(() => minimumOutput(1n, 10000)).toThrow();
    expect(maxSpendable(100_000_000n, 1_000_000n, 250_000n, 2)).toBe(98_500_000n);
  });
});

describe('native wallet message boundaries', () => {
  test('encodes ordinary buys with explicit false policy, exact send, deadline, and storage cap', () => {
    const message = buyTrade(context, { marketId: ID, buyYes: true, input: 9_007_199_254_740_993n, minOutput: 1n, bookLimitBps: 9999, deadline: EXPIRY });
    expect(message.value).toEqual({ caller: ACCOUNT, send: '9007199254740993ugnot', max_deposit: '250000ugnot', pkg_path: ROUTER, func: 'BuyWithPolicy', args: [ID, 'true', '9007199254740993', '1', '9999', RECIPIENT, 'false', EXPIRY.toString()] });
    expect(() => buyTrade(context, { marketId: ID, buyYes: true, input: 1n, minOutput: 0n, bookLimitBps: 9999, deadline: EXPIRY })).toThrow();
    expect(() => buyTrade(context, { marketId: ID, buyYes: true, input: 1n, minOutput: 1n, bookLimitBps: 10000, deadline: EXPIRY })).toThrow();
  });

  test('the explicit fallback policy flips only the mint argument of the same routed call', () => {
    const base = { marketId: ID, buyYes: true, input: 40n, minOutput: 1n, bookLimitBps: 9999, deadline: EXPIRY };
    const plain = buyTrade(context, base), enabled = buyTrade(context, { ...base, allowVaultMint: true });
    expect(plain.value.args[6]).toBe('false');
    expect(enabled.value.args[6]).toBe('true');
    expect(enabled.value.args.slice(0, 6)).toEqual(plain.value.args.slice(0, 6));
    expect(enabled.value.func).toBe('BuyWithPolicy');
    expect(buyWithPolicy(context, { ...base, allowVaultMint: false }).value.args[6]).toBe('false');
  });

  test('sells and vault operations attach no collateral and omit implicit realm', () => {
    const sale = sellTrade(context, { marketId: ID, sellYes: true, input: 40n, minOutput: 12n, bookLimitBps: 1, deadline: EXPIRY });
    expect(sale.value.args).toEqual([ID, 'true', '40', '12', '1', RECIPIENT, EXPIRY.toString()]);
    expect(sale.value.send).toBe('');
    expect(depositVault(context, { marketId: ID, isYes: false, amount: 50n, deadline: EXPIRY }).value.args).toEqual([ID, 'false', '50', RECIPIENT, EXPIRY.toString()]);
    expect(() => withdrawVault(context, { marketId: ID, isYes: true, amount: 0n, deadline: EXPIRY })).toThrow();
  });

  test('distinguishes explicit mint, pooled bid escrow, ask inventory, and claims', () => {
    expect(mintAndVault(context, { marketId: ID, keepYes: false, input: 100n, deadline: EXPIRY }).value.args).toEqual([ID, '100', 'false', RECIPIENT, EXPIRY.toString()]);
    const bid = limitBid(context, { marketId: ID, isYes: true, input: 100n, priceBps: 4000 });
    expect(bid.value.func).toBe('CreateBidPool'); expect(bid.value.send).toBe('100ugnot');
    const ask = limitAsk(context, { marketId: ID, isYes: true, input: 100n, priceBps: 6000 });
    expect(ask.value.func).toBe('DepositShares'); expect(ask.value.send).toBe('');
    const book = { marketId: ID, isYes: true, isBid: true, priceBps: 4000 };
    expect(claimBook(context, book).value.func).toBe('ClaimBidShares');
    expect(withdrawBook(context, book).value.args).toEqual([ID, 'true', '4000', '0', RECIPIENT]);
    expect(redeem(context, { marketId: ID }).value.func).toBe('Claim');
    expect(redeem(context, { marketId: ID, amount: 7n }).value.args).toEqual([ID, '7', RECIPIENT]);
  });
});

describe('chain-bound quote and receipt reads', () => {
  test('decodes real local-node query envelopes and actual buy/sell receipts', () => {
    const read = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/live/native/${name}.json`, import.meta.url), 'utf8'));
    const query = (name: string): unknown => {
      const wire = read(name);
      const values = decodeEvalResponse(JSON.parse(decodeText(wire.result.response.ResponseBase.Data)));
      if (typeof values[0] !== 'string') throw new Error('Expected a native JSON-string result');
      return JSON.parse(values[0]);
    };
    const market = decodeMarket(query('market-final'));
    const position = decodePosition(query('position-reloaded'));
    const buy = decodeRouteQuote(query('buy-quote-current'));
    const sell = decodeRouteQuote(query('sell-quote'));
    expect(market.id).toBe(position.marketId);
    expect(position.walletYes).toBe(9_913_732n);
    expect(position.walletNo).toBe(0n);
    expect(buy.desiredShares).toBe(19_827_462n);
    expect(sell.inputShares).toBe(9_913_731n);
    expect(sell.returnedYes).toBe(1n);
    const transactions = ['buy-tx', 'sell-tx'].map(name => decodeTransactionResult(read(name).result));
    expect(transactions.every(tx => tx.success)).toBe(true);
    // Captured local-node receipts predate the gauge→gaze realm rename.
    const receipts = transactions.map(tx => decodeReceipts(tx.events, 'gno.land/r/gauge/router')[0]!);
    expect(receipts.map(receipt => receipt.action)).toEqual(['buy', 'sell']);
    expect(receipts[0]!.desiredShares - receipts[1]!.inputShares + receipts[1]!.returnedYes!).toBe(position.walletYes);
    expect(receipts[1]!.collateralOut).toBe(4_975_106n);
  });

  test('takes executed allocations only from an event in the configured router', () => {
    const actual = { ...buyWire(), kind: 'receipt', minimumOutputRaw: '248750000' };
    expect(decodeReceipts([event(actual, 'gno.land/r/elsewhere/router')])).toEqual([]);
    expect(receiptFromEvents([event(actual)], { ...binding, minimumOutput: 248_750_000n }).kind).toBe('receipt');
    expect(() => receiptFromEvents([event(actual)], { ...binding, recipient: ACCOUNT })).toThrow('unique');
    expect(() => receiptFromEvents([event(actual), event(actual)], binding)).toThrow('unique');
    expect(() => receiptFromEvents([event(buyWire())], binding)).toThrow('estimated quote');
  });

  test('uses every persisted reviewed trade field when confirming a recovered receipt', () => {
    const actual = { ...buyWire(), kind: 'receipt', minimumOutputRaw: '248750000' };
    const receiptExpectation: ReceiptExpectation = {
      action: 'buy', buyYes: true, inputRaw: '100000000', allowVaultMint: false,
      minimumOutputRaw: '248750000', bookLimitBps: 9999, deadline: EXPIRY.toString(),
    };
    const pending = { account: ACCOUNT, recipient: RECIPIENT, marketId: ID, expectsReceipt: true, receiptExpectation };
    expect(receiptForTransaction([event(actual)], pending, ROUTER)?.kind).toBe('receipt');
    const mismatches: Partial<ReceiptExpectation>[] = [
      { action: 'sell' }, { buyYes: false }, { inputRaw: '1' }, { allowVaultMint: true },
      { minimumOutputRaw: '248749999' }, { bookLimitBps: 9998 }, { deadline: (EXPIRY + 1n).toString() },
    ];
    for (const changed of mismatches) {
      expect(() => receiptForTransaction([event(actual)], { ...pending, receiptExpectation: { ...receiptExpectation, ...changed } }, ROUTER)).toThrow('unique');
    }
    expect(() => receiptForTransaction([event(actual)], { ...pending, receiptExpectation: undefined }, ROUTER)).toThrow('complete reviewed parameters');
    expect(() => receiptForTransaction([event(actual)], { ...pending, expectsReceipt: false }, ROUTER)).toThrow('different reviewed action');
    expect(receiptForTransaction([], { account: ACCOUNT }, ROUTER)).toBeNull();
  });

  test('queries the exact policy ABI and rejects a quote bound to another account', async () => {
    const queries: string[] = [];
    let response: unknown = buyWire();
    const rpc: LiveRpc = { evaluateJSON: async <T>(_path: string, expression: string) => { queries.push(expression); return response as T; }, getBalance: async () => 0n };
    const api = new LiveApi(rpc, manifest);
    const request = { marketId: ID, buyYes: true, input: 100_000_000n, bookLimitBps: 9999, account: ACCOUNT, recipient: RECIPIENT, deadline: EXPIRY };
    const quote = await api.quoteBuy(request);
    expect(quote.allowVaultMint).toBe(false);
    expect(queries[0]).toBe(`QuoteBuyWithPolicyJSON("${ID}", true, 100000000, 9999, address("${ACCOUNT}"), address("${RECIPIENT}"), false, ${EXPIRY})`);
    response = { ...buyWire(), account: RECIPIENT };
    await expect(api.quoteBuy(request)).rejects.toThrow('does not match');
  });

  test('discovers ordinary holders through bounded current-state market queries', async () => {
    const reads: Array<{ expression: string; height?: string }> = [];
    const rpc: LiveRpc = {
      evaluateJSON: async <T>(_path: string, expression: string, height?: string) => {
        reads.push({ expression, height });
        return (expression.startsWith('FrontendMarketsJSON')
          ? { schemaVersion: 1, offset: 0, count: 1, total: 21, markets: [marketWire()] }
          : positionWire()) as T;
      }, getBalance: async () => 0n,
    };
    const portfolio = await new LiveApi(rpc, manifest).portfolio(ACCOUNT);
    expect(portfolio.positions).toHaveLength(1);
    expect(portfolio.positions[0]!.position.walletYes).toBe(60_000_000n);
    expect(portfolio.positions[0]!.position.hasYesDeposit).toBe(false);
    expect(portfolio.nextOffset).toBe(1);
    expect(portfolio.costBasis).toBeNull();
    expect(reads[1]!.height).toBeUndefined();
  });
});
