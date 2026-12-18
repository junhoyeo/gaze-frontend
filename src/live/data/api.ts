import { int64Amount, rawAmount } from '../core/amounts';
import { assertGnoAddress, gnoString, record } from '../core/encoding';
import { unifiedOrders, verifyFrontendAbi, type DeploymentManifest } from '../core/manifest';
import { bookLimit, deadline, marketId } from './actions';
import { lpShareValue } from './liquidity';
import { hasPosition } from './pricing';
import { decodeOrderDepth, decodeOrderPage, decodeMarket, decodeMarketPage, decodePosition, decodeRouteQuote, decodeVaultAccounting, decodeBookPositionPage } from './schema';
import type {
  IndividualOrder, LiquidityPosition, OrderPage, OrderSnapshot, BuyQuoteRequest, LiveMarket, LivePosition, MarketPage, MintQuoteRequest,
  PortfolioPage, RouteQuote, SellQuoteRequest, VaultAccounting, BookPositionPage,
} from './types';

/** Structural interface keeps the data adapter independently testable. */
export interface LiveRpc {
  evaluateJSON<T>(packagePath: string, expression: string, height?: string): Promise<T>;
  getBalance(account: string, height?: string): Promise<bigint>;
}

/**
 * Current-state contract views. An optional ABCI height is a transport hint,
 * not an archival VM-state guarantee: the pinned Gno store is unversioned.
 * Historical accounting must use execution events, never these views.
 */
export class LiveApi {
  constructor(readonly rpc: LiveRpc, readonly manifest: DeploymentManifest) {}

  async version(): Promise<void> {
    const result = record(await this.read('FrontendVersionJSON()'), 'Frontend ABI');
    verifyFrontendAbi(this.manifest, result);
  }

  get unifiedOrders(): boolean { return unifiedOrders(this.manifest); }

  async markets(start = 0, count = 20, height?: string): Promise<MarketPage> {
    pageBounds(start, count);
    const page = decodeMarketPage(await this.read(`FrontendMarketsJSON(${start}, ${count})`, height));
    if (page.offset !== start || page.count > count) throw new Error('Market pagination response does not match the requested window.');
    // Book-only directory cards display the best indicative ask, not a pool spot.
    if (this.unifiedOrders) await mapBounded(page.markets.filter(market => !market.bootstrapped), 4, market => this.addDepth(market, height));
    return page;
  }

  private async addDepth(market: LiveMarket, height?: string): Promise<void> {
    market.fifo = decodeOrderDepth(await this.readOrders(`FrontendDepthJSON(${gnoString(market.id)})`, height), market.id);
  }

  async market(id: string, height?: string): Promise<LiveMarket> {
    const expected = marketId(id);
    const result = decodeMarket(await this.read(`FrontendMarketJSON(${gnoString(expected)})`, height));
    if (result.id !== expected) throw new Error('Market view returned another market.');
    if (this.unifiedOrders) await this.addDepth(result, height);
    return result;
  }

  private async readPosition(expected: string, account: string, height?: string): Promise<LivePosition> {
    const result = decodePosition(await this.read(`FrontendPositionJSON(${gnoString(expected)}, address(${gnoString(account)}))`, height));
    if (result.marketId !== expected || result.account !== account) throw new Error('Position view returned a different owner or market.');
    return result;
  }

  async position(id: string, account: string, height?: string): Promise<LivePosition> {
    const expected = marketId(id);
    assertGnoAddress(account);
    const result = await this.readPosition(expected, account, height);
    if (this.unifiedOrders) {
      const snapshot = await this.allOrders(account, expected, height);
      result.orders = snapshot.orders;
      result.ordersTruncated = !snapshot.complete;
    }
    return result;
  }

  /** Wallet outcome shares only, for checking an order edit without paging the order history. */
  async walletShares(id: string, account: string, height?: string): Promise<{ yes: bigint; no: bigint }> {
    const position = await this.readPosition(marketId(id), assertGnoAddress(account), height);
    return { yes: position.walletYes, no: position.walletNo };
  }

  async orders(account: string, offset = 0, count = 100, market = '', height?: string): Promise<OrderPage> {
    assertGnoAddress(account);
    if (market !== '') marketId(market);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(count) || count < 1 || count > 100) throw new Error('Invalid order page window.');
    const expression = `FrontendOrdersJSON(address(${gnoString(account)}), ${gnoString(market)}, ${offset}, ${count})`;
    return decodeOrderPage(await this.readOrders(expression, height), account, market, offset, count);
  }

  /**
   * Read every individual order of one market, newest first, including closed history. Escrow and
   * claims can sit on any row and the order of rows says nothing about them, so no page can be
   * skipped; the page budget is a hard bound and an exhausted budget reports an incomplete read.
   * The list only grows, so a new order shifts later rows to higher offsets: rows are keyed by
   * hash, and a changed total restarts the read from the newest page (at most three attempts).
   */
  async allOrders(account: string, market: string, height?: string, maxPages = 10): Promise<OrderSnapshot> {
    if (!Number.isSafeInteger(maxPages) || maxPages < 1) throw new Error('Invalid order page budget.');
    let last: OrderSnapshot = { orders: [], complete: false, reads: [] };
    for (let attempt = 0; attempt < 3; attempt++) {
      const rows = new Map<string, IndividualOrder>(), reads: OrderSnapshot['reads'] = [];
      let offset = 0, total: number | null = null, finished = false, moved = false;
      for (let index = 0; index < maxPages && !finished && !moved; index++) {
        const page = await this.orders(account, offset, 100, market, height);
        reads.push({ observedHeight: page.observedHeight, observedAt: page.observedAt });
        moved = total !== null && page.total !== total;
        if (moved) break;
        total = page.total;
        for (const order of page.orders) rows.set(order.id, order);
        if (page.nextOffset === null) finished = true; else offset = page.nextOffset;
      }
      last = { orders: [...rows.values()], complete: finished && rows.size === total, reads };
      if (!moved) return last;
    }
    return last;
  }

  private readOrders(expression: string, height?: string): Promise<unknown> {
    if (!this.unifiedOrders) throw new Error('This deployment has not verified individual order support.');
    return this.rpc.evaluateJSON(this.manifest.realms.pmrouter!, expression, height);
  }

  async vaultAccounting(id: string, account: string, height?: string): Promise<VaultAccounting> {
    const expected = marketId(id); assertGnoAddress(account);
    const value = decodeVaultAccounting(await this.read(`FrontendVaultAccountingJSON(${gnoString(expected)}, address(${gnoString(account)}))`, height));
    if (value.marketId !== expected || value.account !== account) throw new Error('Vault accounting returned another owner or market.');
    return value;
  }

  async bookPositions(account: string, after = '', count = 100, height?: string): Promise<BookPositionPage> {
    assertGnoAddress(account);
    if (typeof after !== 'string' || after.length > 2048 || !Number.isSafeInteger(count) || count < 1 || count > 100) throw new Error('Invalid pooled position page request.');
    const value = decodeBookPositionPage(await this.read(`FrontendBookPositionsJSON(address(${gnoString(account)}), ${gnoString(after)}, ${count})`, height));
    if (value.account !== account || value.positions.length > count || value.nextCursor === after) throw new Error('Pooled position page does not match the requested owner or cursor.');
    return value;
  }

  /**
   * Scan the bounded market page and query each account balance independently.
   * Vault-only indexes omit ordinary token holders. The explicit nextOffset and
   * bookTruncated flags keep incomplete discovery visible instead of implying zero.
   */
  async portfolio(account: string, start = 0, count = 20, height?: string): Promise<PortfolioPage> {
    assertGnoAddress(account);
    const page = await this.markets(start, count, height);
    const rows = await mapBounded(page.markets, 4, async market => {
      const position = await this.position(market.id, account, height);
      if (market.bootstrapped && market.feeId) position.liquidity = await this.liquidity(market, account, height);
      const redeemableShares = market.resolved ? (market.outcome ? position.walletYes : position.walletNo) : 0n;
      return { market, position, redeemableShares };
    });
    return {
      positions: rows.filter(row => hasPosition(row.position)),
      scannedMarkets: page.count, totalMarkets: page.total, nextOffset: page.nextOffset,
      bookTruncated: rows.some(row => row.position.bookTruncated || row.position.ordersTruncated), costBasis: null,
    };
  }

  /**
   * LP tokens of one account in the market's AMM pool, valued pro rata. Qeval runs in the
   * file scope of one realm, so the pool snapshot (pamm) and the balance (shares) are two reads.
   */
  async liquidity(market: LiveMarket, account: string, height?: string): Promise<LiquidityPosition> {
    const id = marketId(market.id); assertGnoAddress(account);
    if (!market.bootstrapped || !market.feeId) throw new Error('This market has no AMM pool.');
    const fee = gnoString(market.feeId), quoted = gnoString(id);
    const pool = record(await this.rpc.evaluateJSON(this.manifest.realms.pamm, `func() string { id0, _, _, poolId := PoolKey(${quoted}, ${fee}); r0, r1, _, _, supply := GetPoolState(${quoted}, ${fee}, 0); return \`{"id0":"\` + id0 + \`","poolId":"\` + poolId + \`","reserve0":"\` + r0.String() + \`","reserve1":"\` + r1.String() + \`","supply":"\` + supply.String() + \`"}\` }()`, height), 'Pool state');
    const poolId = pool.poolId;
    if (typeof poolId !== 'string' || !/^[a-f0-9]{64}$/.test(poolId) || (pool.id0 !== market.yesId && pool.id0 !== market.noId)) throw new Error('Pool view returned another market.');
    const owned = record(await this.rpc.evaluateJSON(this.manifest.realms.shares, `func() string { return \`{"balance":"\` + BalanceOf(address(${gnoString(account)}), ${gnoString('lp:' + poolId)}).String() + \`"}\` }()`, height), 'LP balance');
    const yesIs0 = pool.id0 === market.yesId;
    const [reserve0, reserve1, lpSupply, lpBalance] = [pool.reserve0, pool.reserve1, pool.supply, owned.balance].map(value => rawAmount(value as string, 'Pool amount'));
    const reserveYes = yesIs0 ? reserve0! : reserve1!, reserveNo = yesIs0 ? reserve1! : reserve0!;
    if (lpBalance! > lpSupply!) throw new Error('LP balance exceeds the pool supply.');
    return { marketId: id, feeId: market.feeId, poolId, yesIs0, lpBalance: lpBalance!, lpSupply: lpSupply!, reserveYes, reserveNo,
      ...lpShareValue(lpBalance!, lpSupply!, reserveYes, reserveNo) };
  }

  balance(account: string, height?: string): Promise<bigint> {
    return this.rpc.getBalance(assertGnoAddress(account), height);
  }

  async quoteBuy(request: BuyQuoteRequest, height?: string): Promise<RouteQuote> {
    const account = assertGnoAddress(request.account);
    const recipient = assertGnoAddress(request.recipient ?? account);
    const allowVaultMint = request.allowVaultMint ?? false;
    const expectedId = marketId(request.marketId);
    const expression = `${this.unifiedOrders ? 'QuoteBuyUnifiedJSON' : 'QuoteBuyWithPolicyJSON'}(${gnoString(expectedId)}, ${nativeBool(request.buyYes)}, ${int64Amount(request.input)}, ${bookLimit(request.bookLimitBps)}, address(${gnoString(account)}), address(${gnoString(recipient)}), ${nativeBool(allowVaultMint)}, ${deadline(request.deadline)})`;
    const quote = decodeRouteQuote(await this.read(expression, height));
    if (this.unifiedOrders !== !!quote.bookFills) throw new Error('Unexpected buy route ABI.');
    bindQuote(quote, { action: 'buy', marketId: expectedId, account, recipient, buyYes: request.buyYes, input: request.input, allowVaultMint, deadline: request.deadline, bookLimitBps: request.bookLimitBps });
    return quote;
  }

  async quoteMint(request: MintQuoteRequest, height?: string): Promise<RouteQuote> {
    const account = assertGnoAddress(request.account);
    const recipient = assertGnoAddress(request.recipient ?? account);
    const expectedId = marketId(request.marketId);
    const expression = `QuoteMintAndVaultJSON(${gnoString(expectedId)}, ${int64Amount(request.input)}, ${nativeBool(request.keepYes)}, address(${gnoString(account)}), address(${gnoString(recipient)}), ${deadline(request.deadline)})`;
    const quote = decodeRouteQuote(await this.read(expression, height));
    bindQuote(quote, { action: 'mint-vault', marketId: expectedId, account, recipient, buyYes: request.keepYes, input: request.input, allowVaultMint: true, deadline: request.deadline, bookLimitBps: 0 });
    return quote;
  }

  async quoteSell(request: SellQuoteRequest, height?: string): Promise<RouteQuote> {
    const account = assertGnoAddress(request.account);
    const recipient = assertGnoAddress(request.recipient ?? account);
    const expectedId = marketId(request.marketId);
    const expression = `${this.unifiedOrders ? 'QuoteSellUnifiedJSON' : 'QuoteSellWithPolicyJSON'}(${gnoString(expectedId)}, ${nativeBool(request.sellYes)}, ${int64Amount(request.input)}, ${bookLimit(request.bookLimitBps)}, address(${gnoString(account)}), address(${gnoString(recipient)}), ${deadline(request.deadline)})`;
    const quote = decodeRouteQuote(await this.read(expression, height));
    if (this.unifiedOrders !== !!quote.bookFills) throw new Error('Unexpected sale route ABI.');
    bindQuote(quote, { action: 'sell', marketId: expectedId, account, recipient, buyYes: request.sellYes, input: request.input, allowVaultMint: false, deadline: request.deadline, bookLimitBps: request.bookLimitBps });
    return quote;
  }

  private read(expression: string, height?: string): Promise<unknown> {
    if (!this.manifest.capabilities.qevalJson) throw new Error('This deployment does not enable the required structured query capability.');
    return this.rpc.evaluateJSON(this.manifest.realms.router, expression, height);
  }
}

function bindQuote(quote: RouteQuote, expected: {
  action: RouteQuote['action']; marketId: string; account: string; recipient: string;
  buyYes: boolean; input: bigint; allowVaultMint: boolean; deadline: bigint; bookLimitBps: number;
}): void {
  if (quote.kind !== 'quote' || quote.action !== expected.action || quote.marketId !== expected.marketId || quote.account !== expected.account
    || quote.recipient !== expected.recipient || quote.buyYes !== expected.buyYes || quote.inputAmount !== expected.input
    || quote.allowVaultMint !== expected.allowVaultMint || quote.deadline !== expected.deadline || quote.bookLimitBps !== expected.bookLimitBps) {
    throw new Error('The returned quote does not match the requested account, policy, or trade.');
  }
}

function nativeBool(value: boolean): string {
  if (typeof value !== 'boolean') throw new Error('Outcome and policy must be explicit booleans.');
  return value ? 'true' : 'false';
}

function pageBounds(start: number, count: number): void {
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(count) || count < 1 || count > 20) {
    throw new Error('Market queries require a nonnegative offset and a page size of 1–20.');
  }
}

async function mapBounded<T, R>(values: T[], concurrency: number, mapper: (value: T) => Promise<R>): Promise<R[]> {
  const output = new Array<R>(values.length);
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(values.length, concurrency) }, async () => {
    while (index < values.length) {
      const position = index++;
      output[position] = await mapper(values[position]!);
    }
  }));
  return output;
}
