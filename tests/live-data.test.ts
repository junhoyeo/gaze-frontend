import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { decodeText } from '../src/live/core/encoding';
import { decodeEvalResponse, decodeTransactionResult } from '../src/live/core/rpc';
import type { DeploymentManifest } from '../src/live/core/manifest';
import {
  createOrder, replaceOrder, claimOrder, cancelOrder, buyTrade, buyWithPolicy, claimBook, depositVault, limitAsk, limitBid, mintAndVault, redeem,
  sellTrade, withdrawBook, withdrawVault,
} from '../src/live/data/actions';
import { LiveApi, type LiveRpc } from '../src/live/data/api';
import {
  bestAsk, conditionalBidShares, formatRatio, maxSpendable, minimumOutput, outcomeValues,
  payoutPreview, quoteOutcomeValues, routePercentages,
} from '../src/live/data/pricing';
import { decodeMarket, decodePosition, decodeReceipts, decodeRouteQuote, receiptForTransaction, receiptFromEvents } from '../src/live/data/schema';
import type { ReceiptExpectation } from '../src/live/core/transactions';
import { valueLivePosition } from '../src/live/data/portfolio-value';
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

describe('verified unified execution', () => {
  const pmrouter = 'gno.land/r/gaze/pmrouter';
  const hash = 'c'.repeat(64);
  const version = { schemaVersion: 1, chainId: 'dev', abi: 'gauge-live-v1', coinDenom: 'ugnot', shareDecimals: 6 };
  const maker = { marketId: ID, isYes: true, isBid: true, shares: 100n, collateral: 40n, expiresAt: EXPIRY, partialFill: true };
  const buy = { marketId: ID, account: ACCOUNT, recipient: RECIPIENT, buyYes: true, input: 100000000n, bookLimitBps: 9999, deadline: EXPIRY, minOutput: 1n };
  function setup() {
    const next = structuredClone(manifest);
    next.realms.pmrouter = pmrouter;
    const ctx = { manifest: next, account: ACCOUNT };
    const reads: string[] = [];
    let response: unknown = { ...version, unifiedExecution: true, pmrouterPath: pmrouter };
    const api = new LiveApi({ getBalance: async () => 0n, evaluateJSON: async <T>(path: string, expression: string) => {
      reads.push(`${path}.${expression}`);
      return response as T;
    } }, next);
    return { api, ctx, reads, reply: (value: unknown) => { response = value; } };
  }
  const order = { hash, owner: ACCOUNT, marketId: ID, isYes: true, isBuy: true, partialFill: true, active: true, expired: false, fillable: true,
    deadline: EXPIRY.toString(), shares: '100', collateral: '40', sharesFilled: '25', collateralFilled: '10', escrowShares: '0', escrowCollateral: '30', claimableColl: '0', claimableShares: '25' };
  const orders = { schemaVersion: 1, marketId: ID, account: ACCOUNT, offset: 0, total: 1, observedHeight: '1', observedAt: '2000000000', orders: [order] };
  function unifiedBuy() {
    const wire = buyWire();
    wire.routes[0] = { venue: 'book', sharesRaw: '50000000', collateralRaw: '20000000' };
    wire.routes.splice(1, 0, { venue: 'orders', sharesRaw: '50000000', collateralRaw: '20000000' });
    return { ...wire, bookTruncated: false, bookFills: [
      { ...wire.routes[0]!, priceSharesRaw: '10000', priceCollateralRaw: '4000', orderHash: '' },
      { ...wire.routes[1]!, priceSharesRaw: '5', priceCollateralRaw: '2', orderHash: hash },
    ] };
  }
  test('a manifest alone cannot opt into writes and a different path invalidates verification', async () => {
    const { api, ctx, reply } = setup();
    expect(() => createOrder(ctx, maker)).toThrow(/verified/);
    await api.version();
    expect(api.unifiedOrders).toBe(true);
    expect(() => createOrder(structuredClone(ctx), maker)).toThrow(/verified/);
    ctx.manifest.realms.pmrouter = 'gno.land/r/gaze/elsewhere';
    expect(api.unifiedOrders).toBe(false);
    await expect(api.version()).rejects.toThrow(/pmrouter/);
    reply(version); await api.version();
    expect(buyTrade(ctx, buy).value.func).toBe('BuyWithPolicy');
    await expect(api.orders(ACCOUNT)).rejects.toThrow(/verified/);
  });
  test('quotes, signing and a transaction-bound receipt use the same ABI; invalid price order and fill sums fail', async () => {
    const { api, ctx, reads, reply } = setup(); await api.version();
    const wire = unifiedBuy(); reply(wire);
    const quote = await api.quoteBuy(buy);
    expect(reads.at(-1)).toContain('QuoteBuyUnifiedJSON(');
    expect(buyTrade(ctx, buy).value.func).toBe('BuyUnified');
    expect(routePercentages(quote).find(r => r.venue === 'orders')?.bps).toBe(2000);
    expect(receiptFromEvents([event({ ...wire, kind: 'receipt' })], { ...binding, unified: true }).bookFills).toEqual(quote.bookFills);
    expect(() => receiptFromEvents([event({ ...buyWire(), kind: 'receipt' })], { ...binding, unified: true })).toThrow(/unique/);
    expect(() => decodeRouteQuote({ ...wire, bookFills: wire.bookFills.toReversed() })).toThrow(/priority/);
    expect(() => decodeRouteQuote({ ...wire, bookLimitBps: 3999 })).toThrow(/limit/);
    expect(() => decodeRouteQuote({ ...wire, bookFills: wire.bookFills.slice(1) })).toThrow(/reconcile/);
    reply(buyWire()); await expect(api.quoteBuy(buy)).rejects.toThrow(/ABI/);
  });
  test('pooled liquidity precedes an individual order at the same price and never the reverse', () => {
    const wire = unifiedBuy();
    const [pooled, individual] = wire.bookFills;
    const equal = { ...individual!, priceSharesRaw: pooled!.priceSharesRaw, priceCollateralRaw: pooled!.priceCollateralRaw };
    expect(decodeRouteQuote({ ...wire, bookFills: [pooled, equal] }).bookFills?.map(fill => fill.venue)).toEqual(['book', 'orders']);
    expect(() => decodeRouteQuote({ ...wire, bookFills: [equal, pooled] })).toThrow(/priority/);
    // A better individual price may go first.
    const better = { ...individual!, priceSharesRaw: '10000', priceCollateralRaw: '3000' };
    expect(decodeRouteQuote({ ...wire, bookFills: [better, pooled] }).bookFills?.map(fill => fill.venue)).toEqual(['orders', 'book']);
  });
  test('a unified receipt without book fills is rejected for a unified trade', () => {
    const wire = unifiedBuy();
    const { bookFills: _fills, bookTruncated: _truncated, ...stripped } = wire;
    // Unified venues without their fills cannot be decoded at all.
    expect(() => receiptFromEvents([event({ ...stripped, kind: 'receipt' })], { ...binding, unified: true })).toThrow(/bounded array/);
    // A legacy-shaped receipt never satisfies a unified trade, and a unified one never satisfies a legacy trade.
    const legacy = { ...buyWire(), kind: 'receipt' };
    expect(() => receiptFromEvents([event(legacy)], { ...binding, unified: true })).toThrow(/unique/);
    expect(() => receiptFromEvents([event({ ...wire, kind: 'receipt' })], { ...binding, unified: false })).toThrow(/unique/);
    expect(receiptFromEvents([event(legacy)], { ...binding, unified: false }).bookFills).toBeUndefined();
    // Recovery after a reload applies the same rule through the stored expectation.
    const expected = { action: 'buy', buyYes: true, inputRaw: '100000000', allowVaultMint: false, unified: true, minimumOutputRaw: '0', bookLimitBps: 9999, deadline: EXPIRY.toString() } satisfies ReceiptExpectation;
    const intent = { account: ACCOUNT, recipient: RECIPIENT, marketId: ID, expectsReceipt: true, receiptExpectation: expected };
    expect(() => receiptForTransaction([event(legacy)], intent, ROUTER)).toThrow(/unique/);
    expect(receiptForTransaction([event({ ...wire, kind: 'receipt' })], intent, ROUTER)?.bookFills).toHaveLength(2);
  });
  test('a market card labels an individual best ask as indicative because the depth view floors its price', () => {
    const base = decodeMarket({ ...marketWire(), bootstrapped: false });
    const level = (priceBps: number) => ({ priceBps, depth: 1n });
    const market = { ...base, book: { ...base.book, yes: { asks: [level(4100)], bids: [] } } };
    expect(bestAsk(market, 'yes')).toEqual({ priceBps: 4100, indicative: false });
    const fifo = { registered: true, truncated: false, yes: { asks: [level(4000)], bids: [] }, no: { asks: [], bids: [] } };
    expect(bestAsk({ ...market, fifo }, 'yes')).toEqual({ priceBps: 4000, indicative: true });
    expect(bestAsk({ ...market, fifo: { ...fifo, yes: { asks: [level(4100)], bids: [] } } }, 'yes')).toEqual({ priceBps: 4100, indicative: false });
    expect(bestAsk(market, 'no')).toBeNull();
  });
  test('unified sale sorts higher bids first and preserves returned shares', async () => {
    const { api, ctx, reads, reply } = setup(); await api.version();
    const sell = { ...buy, sellYes: true, input: 100n, bookLimitBps: 1 };
    const wire = sellWire();
    wire.routes[0] = { venue: 'book', sharesRaw: '20', collateralRaw: '8' };
    wire.routes.splice(1, 0, { venue: 'orders', sharesRaw: '20', collateralRaw: '12' });
    reply({ ...wire, bookTruncated: true, bookFills: [
      { ...wire.routes[1], orderHash: hash, priceSharesRaw: '20', priceCollateralRaw: '12' },
      { ...wire.routes[0], orderHash: '', priceSharesRaw: '10000', priceCollateralRaw: '4000' },
    ] });
    expect(await api.quoteSell(sell)).toMatchObject({ bookTruncated: true, returnedYes: 1n, collateralOut: 50n });
    expect(reads.at(-1)).toContain('QuoteSellUnifiedJSON(');
    expect(sellTrade(ctx, sell).value.func).toBe('SellUnified');
  });
  test('discovers order-only accounts, checks registration and marks incomplete previews without extra scans', async () => {
    const next = structuredClone(manifest);
    next.realms.pmrouter = pmrouter;
    const market = { ...marketWire(), bootstrapped: false };
    const responses: Record<string, unknown> = {
      FrontendVersionJSON: { ...version, unifiedExecution: true, pmrouterPath: pmrouter },
      FrontendMarketsJSON: { schemaVersion: 1, total: 1, count: 1, offset: 0, markets: [market] },
      FrontendDepthJSON: { schemaVersion: 1, marketId: ID, registered: true, truncated: false,
        yes: { bids: [{ priceBps: '4000', collateral: '30', shares: '0' }], asks: [] }, no: { asks: [], bids: [] } },
      FrontendPositionJSON: { ...positionWire(), walletYesRaw: '0', walletNoRaw: '0' },
      FrontendOrdersJSON: orders,
    };
    let orderReads = 0;
    const api = new LiveApi({ getBalance: async () => 0n, evaluateJSON: async <T>(_path: string, expression: string) => {
      const method = expression.split('(')[0]!;
      if (method === 'FrontendOrdersJSON') {
        orderReads++;
        const [, , offset, limit] = expression.slice(expression.indexOf('(') + 1, -1).split(', ');
        return history(1001, Number(offset), Number(limit)) as T;
      }
      return responses[method] as T;
    } }, next);
    await api.version();
    const page = await api.portfolio(ACCOUNT);
    expect(page.positions[0]?.market.fifo).toMatchObject({ registered: true, yes: { bids: [{ priceBps: 4000, depth: 30n }] } });
    expect(page.positions[0]?.position.orders).toHaveLength(1000);
    expect(page.positions[0]?.position.ordersTruncated).toBe(true);
    expect(page.bookTruncated).toBe(true);
    expect(orderReads).toBe(10);
  });
  const hashOf = (index: number) => index.toString(16).padStart(64, '0');
  /** The account's newest-first order history, as the router serves it. */
  function history(total: number, offset: number, limit: number) {
    const rows = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => ({ ...order, hash: hashOf(total - 1 - offset - i), escrowCollateral: '0', claimableShares: '0', sharesFilled: '100', collateralFilled: '40', active: false, fillable: false }));
    return { ...orders, offset, total, orders: rows };
  }
  /** A verified unified API whose order views come from `serve(offset, limit)`. */
  async function ordersApi(serve: (offset: number, limit: number, height?: string) => unknown) {
    const next = structuredClone(manifest); next.realms.pmrouter = pmrouter;
    const api = new LiveApi({ getBalance: async () => 0n, evaluateJSON: async <T>(_path: string, expression: string, height?: string) => {
      if (expression.startsWith('FrontendVersionJSON')) return { ...version, unifiedExecution: true, pmrouterPath: pmrouter } as T;
      const [, , offset, limit] = expression.slice(expression.indexOf('(') + 1, -1).split(', ');
      return serve(Number(offset), Number(limit), height) as T;
    } }, next);
    await api.version();
    return api;
  }
  test('valuation pages through every order of a market, de-duplicates by hash and restarts when new orders arrive', async () => {
    const served: Array<[number, string | undefined]> = [];
    const api = await ordersApi((offset, limit, height) => {
      served.push([offset, height]);
      return history(served.length > 1 ? 251 : 250, offset, limit); // the owner places an order after the first page
    });
    const snapshot = await api.allOrders(ACCOUNT, ID, '77');
    expect(snapshot.complete).toBe(true);
    expect(snapshot.orders).toHaveLength(251);
    expect(new Set(snapshot.orders.map(row => row.id)).size).toBe(251);
    expect(served.map(([offset]) => offset)).toEqual([0, 100, 0, 100, 200]);
    expect(served.every(([, height]) => height === '77')).toBe(true);
  });
  test('a repeated hash with an unchanged total leaves the read incomplete', async () => {
    const api = await ordersApi((offset, limit) => {
      const page = history(150, offset, limit);
      // The second page serves the newest row again, and so never reaches the oldest one.
      if (offset === 100) page.orders[0] = history(150, 0, 1).orders[0]!;
      return page;
    });
    const snapshot = await api.allOrders(ACCOUNT, ID);
    expect(snapshot.complete).toBe(false);
    expect(snapshot.orders).toHaveLength(149);
    expect(snapshot.reads).toHaveLength(2);
  });
  test('an order budget that runs out reports an incomplete read instead of dropping rows', async () => {
    const api = await ordersApi((offset, limit) => history(450, offset, limit));
    const snapshot = await api.allOrders(ACCOUNT, ID, undefined, 3);
    expect(snapshot.complete).toBe(false);
    expect(snapshot.orders).toHaveLength(300);
    expect((await api.allOrders(ACCOUNT, ID, undefined, 5)).complete).toBe(true);
    await expect(api.allOrders(ACCOUNT, ID, undefined, 0)).rejects.toThrow(/budget/);
  });
  test('replacing an ask binds the share escrow, and a bid binds the collateral escrow', async () => {
    const { api, ctx, reply } = setup(); await api.version();
    reply({ ...orders, orders: [{ ...order, isBuy: false, escrowShares: '75', escrowCollateral: '0', claimableShares: '0', claimableColl: '10' }] });
    const ask = (await api.orders(ACCOUNT, 0, 100, ID)).orders[0]!;
    expect(ask).toMatchObject({ isBid: false, remaining: 75n, claimable: 10n });
    expect(replaceOrder(ctx, { ...maker, order: ask }).value).toMatchObject({ func: 'ReplaceOrder', send: '', args: [hash, '100', '40', String(EXPIRY), 'true', '75'] });
    reply(orders);
    const bid = (await api.orders(ACCOUNT, 0, 100, ID)).orders[0]!;
    expect(replaceOrder(ctx, { ...maker, order: bid }).value.args.at(-1)).toBe('30');
  });
  test('validates bounded maker discovery, collateral delta, expiry, claims and custody', async () => {
    const { api, ctx, reply, reads } = setup(); await api.version(); reply(orders);
    const page = await api.orders(ACCOUNT, 0, 100, ID);
    expect(reads.at(-1)).toContain(`${pmrouter}.FrontendOrdersJSON(address("${ACCOUNT}"), "${ID}", 0, 100)`);
    const current = page.orders[0]!;
    expect(createOrder(ctx, maker).value).toMatchObject({ func: 'MakeOrder', send: '40ugnot', args: [ID, 'true', 'true', '100', '40', String(EXPIRY), 'true', ACCOUNT] });
    expect(createOrder(ctx, { ...maker, isBid: false }).value.send).toBe('');
    expect(() => createOrder(ctx, { ...maker, shares: 1_000_000n, collateral: 99n })).toThrow(/below 0.0001/);
    expect(() => createOrder(ctx, { ...maker, isBid: false, shares: 1_000_000n, collateral: 999_901n })).toThrow(/above 0.9999/);
    expect(createOrder(ctx, { ...maker, shares: 1_000_000n, collateral: 100n }).value.send).toBe('100ugnot');
    expect(replaceOrder(ctx, { ...maker, order: current }).value).toMatchObject({ func: 'ReplaceOrder', send: '10ugnot', args: [hash, '100', '40', String(EXPIRY), 'true', '30'] });
    expect(replaceOrder(ctx, { ...maker, order: current, collateral: 20n }).value.send).toBe('');
    expect(cancelOrder(ctx, { id: hash }).value).toMatchObject({ func: 'CancelOrder', args: [hash, ACCOUNT] });
    expect(claimOrder(ctx, { id: hash }).value).toMatchObject({ func: 'ClaimProceeds', args: [hash, ACCOUNT] });
    const position = { ...decodePosition(positionWire()), walletYes: 0n, walletNo: 0n, orders: page.orders };
    expect(valueLivePosition({ position, market: decodeMarket(marketWire()) })).toEqual({ estimated: 40n, reserved: 30n, claimable: 0n });
    expect(valueLivePosition({ position: { ...position, ordersTruncated: true }, market: decodeMarket(marketWire()) }).estimated).toBeNull();
    reply({ ...orders, observedAt: String(EXPIRY + 1n), orders: [{ ...order, expired: true, fillable: false }] });
    const expired = (await api.orders(ACCOUNT, 0, 100, ID)).orders[0]!;
    expect(expired.remaining).toBe(30n);
    expect(() => replaceOrder(ctx, { ...maker, order: expired })).toThrow(/active/);
    reply({ ...orders, orders: [{ ...order, escrowCollateral: '31' }] });
    await expect(api.orders(ACCOUNT, 0, 100, ID)).rejects.toThrow(/escrow/);
    await expect(api.orders(ACCOUNT, 0, 101)).rejects.toThrow(/window/);
    await expect(api.orders(RECIPIENT)).rejects.toThrow(/account/);
  });
});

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
      evaluateJSON: async <T>(path: string, expression: string, height?: string) => {
        if (path === manifest.realms.pamm) return { id0: ID, poolId: 'c'.repeat(64), reserve0: '1', reserve1: '1', supply: '1' } as T;
        if (path === manifest.realms.shares) return { balance: '0' } as T;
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
