/**
 * Test-only transport fixture. This is not a Gno VM, wallet signature, or chain
 * acceptance test. Its wire envelopes follow the pinned native Gno/Adena API.
 * No application module imports this file.
 */
import type { DeploymentManifest } from '../../../src/live/core/manifest';
import type { WalletTransactionRequest } from '../../../src/live/core/messages';
import { decodeNativeTransaction, nativeFieldBytes, nativeFieldText, nativeFieldVarint, nativeJoin, type NativeTransaction } from '../../../src/live/core/native-transaction';
import { fixtureTransaction } from './transaction';

export const LIVE_ACCOUNT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
export const LIVE_MARKET = 'a'.repeat(64);
export const LIVE_NO_ID = 'b'.repeat(64);
export const LIVE_CHAIN_ID = 'gaze-browser-test';
const ROUTER = 'gno.land/r/gaze/router';
const PMROUTER = 'gno.land/r/gaze/pmrouter';
const ANCHOR = 'E'.repeat(64);

interface Assets { balance: bigint; yes: bigint; no: bigint; vaultYes: bigint; vaultNo: bigint; unlockAt: bigint }
type Wire = Record<string, unknown>;
type MarketDefinition = { id: string; description: string; creator: string; resolver: string; close: string };

// gnoland-1 v3 submission heights from the verified publication record.
const mainnetHeights: Record<string, number> = {
  shares: 2359008, pamm: 2359022, orderbook: 2359029, pmrouter: 2359033, router: 2359042, markets: 2359046,
};

export class LiveNodeFixture {
  pendingActivation = false;
  mainnetMarkets: MarketDefinition[] = [];
  constructor(readonly deployment?: DeploymentManifest) {
    if (deployment?.anchor) this.height = BigInt(deployment.anchor.height);
    this.unified = deployment?.chainId === 'gnoland-1';
  }

  readonly accounts = new Map<string, Assets>([[LIVE_ACCOUNT, { balance: 1_000_000_000n, yes: 0n, no: 0n, vaultYes: 0n, vaultNo: 0n, unlockAt: 0n }]]);
  readonly transactions = new Map<string, Wire>();
  readonly walletCalls: WalletTransactionRequest[] = [];
  readonly simulationCalls: NativeTransaction[] = [];
  nextSimulationOutcome: 'success' | 'failure' | 'unsupported' = 'success';
  vaultProceeds = 0n;
  vaultRewards = 0n;
  makerPositions: Wire[] = [];
  makerPageSize = 100;
  unified = false;
  registered = true;
  readonly reads: Array<{ method: string; query?: string; height?: string }> = [];
  readonly errors: string[] = [];
  height = 42n;
  nextWalletOutcome: 'success' | 'reject' | 'lookup-unavailable' | 'hashless' | 'closed-after-submit' = 'success';
  unavailableHash: string | null = null;
  origin = '';
  get rpcUrl() { return `${this.origin}/__test/rpc`; }
  get now() { return BigInt(Math.floor(Date.now() / 1000)); }

  manifest(origin: string): DeploymentManifest {
    this.origin = origin;
    return {
      schemaVersion: 1, deploymentId: 'browser-test-generation-1', chainId: LIVE_CHAIN_ID, rpcUrl: this.rpcUrl,
      label: 'Browser integration fixture', protocolRevision: '1'.repeat(40), gnoRevision: '2'.repeat(40),
      coinDenom: 'ugnot', shareDecimals: 6,
      realms: { router: ROUTER, pmrouter: PMROUTER, pamm: 'gno.land/r/gaze/pamm', shares: 'gno.land/r/gaze/shares', orderbook: 'gno.land/r/gaze/orderbook' },
      gas: { feeRaw: '1000000', wanted: '100000000', maxDepositRaw: '250000', actions: {
        'router.ProvideLiquidity': { feeRaw: '250000', wanted: '25000000', maxDepositRaw: '250000' },
        'pamm.RemoveLiquidityToCollateral': { feeRaw: '250000', wanted: '25000000', maxDepositRaw: '100000' },
      } },
      capabilities: { qevalJson: true, simulation: true }, anchor: { height: '1', blockHash: ANCHOR },
      historyUrl: origin + '/__test/history',
    };
  }

  assets(account = LIVE_ACCOUNT): Assets {
    let value = this.accounts.get(account);
    if (!value) {
      value = { balance: 0n, yes: 0n, no: 0n, vaultYes: 0n, vaultNo: 0n, unlockAt: 0n };
      this.accounts.set(account, value);
    }
    return value;
  }

  rpc(body: { id: number; method: string; params: Record<string, unknown> }): Wire {
    const envelope = (result: unknown) => ({ jsonrpc: '2.0', id: body.id, result });
    const failure = (message: string) => ({ jsonrpc: '2.0', id: body.id, error: { code: -32603, message } });
    this.reads.push({ method: body.method });
    if (body.method === 'status') return envelope({
      node_info: { network: this.deployment?.chainId ?? LIVE_CHAIN_ID, version: 'browser-test-fixture' },
      sync_info: { latest_block_height: this.height.toString(), latest_block_time: new Date().toISOString(), catching_up: false },
    });
    if (body.method === 'block') return envelope({ block_meta: { block_id: { hash: base64Hex(this.deployment?.anchor?.blockHash ?? ANCHOR) } } });
    if (body.method === 'consensus_params') return envelope({ block_height: this.height.toString(), consensus_params: { Block: { MaxGas: '3000000000' } } });
    if (body.method === 'tx') {
      const hash = Buffer.from(String(body.params.hash), 'base64').toString('hex').toUpperCase();
      if (hash === this.unavailableHash) return failure('Execution lookup temporarily unavailable');
      return this.transactions.has(hash) ? envelope(this.transactions.get(hash)) : failure('Transaction not found');
    }
    if (body.method !== 'abci_query') return failure(`Unsupported test RPC method ${body.method}`);
    const path = String(body.params.path);
    if (path === 'auth/gasprice') return envelope(this.abciData('{"gas":"1000","price":"1ugnot"}'));
    if (path === `auth/accounts/${LIVE_ACCOUNT}`) return envelope(this.abciData(JSON.stringify({ BaseAccount: { address: LIVE_ACCOUNT,
      public_key: { '@type': '/tm.PubKeySecp256k1', value: 'A+FhNtsXHjLfSJk1lB8FbiL4mGPjc50Kt81J7EKDnJ2y' } } })));
    if (path === '.app/simulate') {
      const outcome = this.nextSimulationOutcome; this.nextSimulationOutcome = 'success';
      if (outcome === 'unsupported') return failure('Native simulation disabled in this test fixture');
      const decoded = decodeNativeTransaction(String(body.params.data));
      this.simulationCalls.push(decoded);
      const base = outcome === 'failure' ? nativeJoin([nativeFieldBytes(1, nativeJoin([nativeFieldText(1, '/abci.StringError'), nativeFieldBytes(2, nativeFieldText(1, 'minimum output not met'))])), nativeFieldText(4, 'minimum output not met')]) : new Uint8Array();
      const encoded = nativeJoin([nativeFieldBytes(1, base), nativeFieldVarint(2, BigInt(decoded.fee.gasWantedRaw) * 2n), nativeFieldVarint(3, 2_469_134n)]);
      return envelope({ response: { ResponseBase: { Error: null, Data: null, Events: null, Log: '', Info: '' }, Value: Buffer.from(encoded).toString('base64'), Height: '0' } });
    }
    if (path.startsWith('bank/balances/')) {
      const account = path.slice('bank/balances/'.length);
      return envelope(this.abciData(JSON.stringify(`${this.assets(account).balance}ugnot`)));
    }
    if (path === 'vm/qpkgmeta_json' && this.deployment?.chainId === 'gnoland-1') {
      const realm = Buffer.from(String(body.params.data), 'base64').toString('utf8');
      const name = Object.keys(this.deployment.realms).find(key => this.deployment!.realms[key] === realm);
      if (!name || !mainnetHeights[name]) return failure(`Unexpected mainnet realm ${realm}`);
      return envelope(this.abciData(JSON.stringify({ path: realm, height: mainnetHeights[name],
        creator: 'g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl', status: this.pendingActivation ? 'inert' : 'live', pending: this.pendingActivation })));
    }
    if (path !== 'vm/qeval_json') return failure(`Unsupported test query path ${path}`);
    const query = Buffer.from(String(body.params.data), 'base64').toString('utf8');
    this.reads.push({ method: 'qeval_json', query, height: String(body.params.height) });
    try {
      const router = this.deployment?.realms.router ?? ROUTER;
      const pmrouter = this.deployment?.realms.pmrouter ?? PMROUTER;
      if (query === `${router}.int64(1)`) {
        const bytes = Buffer.alloc(8); bytes.writeBigInt64LE(1n);
        return envelope(this.abciData(JSON.stringify([{ T: { '@type': '/gno.PrimitiveType', value: '1024' }, N: bytes.toString('base64') }])));
      }
      const extra = this.extraQuery(query);
      if (extra) return envelope(this.abciData(JSON.stringify(extra)));
      const realm = this.unified && query.startsWith(`${pmrouter}.`) ? pmrouter : router;
      if (!query.startsWith(`${realm}.`)) throw new Error('Unconfigured realm queried');
      const match = /^([A-Za-z]+)\((.*)\)$/.exec(query.slice(realm.length + 1));
      if (!match) throw new Error(`Unsupported fixture expression ${query}`);
      const args = match[2] ? match[2].split(',').map(value => argument(value.trim())) : [];
      const value = this.evaluate(match[1]!, args);
      return envelope(this.abciData(JSON.stringify([{ T: { '@type': '/gno.PrimitiveType', value: '16' }, V: { '@type': '/gno.StringValue', value: JSON.stringify(value) } }])));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // The contract's own not-found answer is an expected reply, not a fixture gap.
      if (!message.startsWith('gaze: NOT_FOUND')) this.errors.push(message);
      return envelope({ response: { ResponseBase: { Error: { '@type': '/test.QueryError', message }, Log: message }, Height: this.height.toString() } });
    }
  }

  wallet(request: WalletTransactionRequest): Wire {
    this.walletCalls.push(structuredClone(request));
    const outcome = this.nextWalletOutcome;
    this.nextWalletOutcome = 'success';
    if (outcome === 'reject') return { code: 4000, status: 'failure', type: 'TRANSACTION_REJECTED', message: 'Request rejected by test wallet', data: null };
    if (request.networkInfo.chainId !== LIVE_CHAIN_ID || request.networkInfo.rpcUrl !== this.rpcUrl) throw new Error('Fixture received mismatched networkInfo');
    if (request.messages.length !== 1) throw new Error('This fixture expects one reviewed native trade');
    const message = request.messages[0]!;
    if (message.type !== '/vm.m_call' || message.value.pkg_path !== ROUTER) throw new Error('Unexpected native message or package');
    const caller = message.value.caller;
    const owner = this.assets(caller);
    const args = message.value.args;
    if (args[0] !== LIVE_MARKET) throw new Error('Unknown market');
    let receipt: Wire;
    if (message.value.func === (this.unified ? 'BuyUnified' : 'BuyWithPolicy')) {
      const input = BigInt(args[2]!);
      const buyYes = args[1] === 'true';
      const to = args[5]!;
      if (args[6] !== 'false') throw new Error('Ordinary Trade did not disable mint on chain');
      if (message.value.send !== `${input}ugnot`) throw new Error('Incorrect exact buy payment');
      receipt = this.buy(input, buyYes, caller, to, Number(args[4]), false, args[7]!);
      if (BigInt(String(receipt.desiredSharesRaw)) < BigInt(args[3]!)) throw new Error('Fixture buy minimum not met');
      const receiver = this.assets(to);
      receiver[buyYes ? 'yes' : 'no'] += BigInt(String(receipt.desiredSharesRaw));
      owner.balance -= input;
      receipt.minimumOutputRaw = args[3];
    } else if (message.value.func === (this.unified ? 'SellUnified' : 'SellWithSweep')) {
      if (message.value.send !== '') throw new Error('Sale attached unexpected coins');
      const input = BigInt(args[2]!);
      const sellYes = args[1] === 'true';
      if (owner[sellYes ? 'yes' : 'no'] < input) throw new Error('Fixture has insufficient sale inventory');
      receipt = this.sell(input, sellYes, caller, args[5]!, Number(args[4]), args[6]!);
      if (BigInt(String(receipt.collateralOutRaw)) < BigInt(args[3]!)) throw new Error('Fixture sale minimum not met');
      owner[sellYes ? 'yes' : 'no'] -= input;
      owner.yes += BigInt(String(receipt.returnedYesRaw)); owner.no += BigInt(String(receipt.returnedNoRaw));
      this.assets(args[5]!).balance += BigInt(String(receipt.collateralOutRaw));
      receipt.minimumOutputRaw = args[3];
    } else if (message.value.func === 'MintAndVaultWithDeadline') {
      const input = BigInt(args[1]!);
      const keepYes = args[2] === 'true';
      if (message.value.send !== `${input}ugnot`) throw new Error('Incorrect exact mint payment');
      receipt = this.mint(input, keepYes, caller, args[3]!, args[4]!);
      const receiver = this.assets(args[3]!);
      receiver[keepYes ? 'yes' : 'no'] += input;
      receiver[keepYes ? 'vaultNo' : 'vaultYes'] += input;
      receiver.unlockAt = BigInt(String((receipt.vault as Wire).unlockAt));
      owner.balance -= input;
    } else throw new Error(`Unimplemented test-only native call ${message.value.func}`);
    owner.balance -= BigInt(request.gasFee);
    this.height += 1n;
    const { hash, tx } = fixtureTransaction(request);
    receipt.kind = 'receipt'; receipt.observedHeight = this.height.toString();
    const transaction = {
      hash: base64Hex(hash), height: this.height.toString(), tx,
      tx_result: { ResponseBase: { Error: null, Log: '', Data: '', Events: [{ '@type': '/gno.Event', type: 'TradeReceipt', pkg_path: ROUTER, attrs: [{ key: 'receipt', value: JSON.stringify(receipt) }] }] }, GasWanted: String(request.gasWanted), GasUsed: '1234567' },
    };
    this.transactions.set(hash, transaction);
    if (outcome === 'lookup-unavailable') this.unavailableHash = hash;
    if (outcome === 'hashless') return { code: 0, status: 'success', type: 'CONTRACT_EXECUTION_SUCCESS', message: '', data: {} };
    if (outcome === 'closed-after-submit') return { code: 4000, status: 'failure', type: 'TRANSACTION_REJECTED', message: 'Request rejected by test wallet', data: null };
    return { code: 0, status: 'success', type: 'CONTRACT_EXECUTION_SUCCESS', message: '', data: { hash: base64Hex(hash) } };
  }

  lpBalance = 0n;
  payoutSettled = false;

  /** Func-literal reads of pamm, shares and the mainnet payout resolver. */
  private extraQuery(query: string): unknown[] | null {
    const realms = this.deployment?.realms ?? this.manifest(this.origin).realms;
    const text = (value: string) => ({ T: { '@type': '/gno.PrimitiveType', value: '16' }, V: { '@type': '/gno.StringValue', value } });
    const number = (flag: string, value: bigint) => { const bytes = Buffer.alloc(8); bytes.writeBigUInt64LE(value); return { T: { '@type': '/gno.PrimitiveType', value: flag }, N: bytes.toString('base64') }; };
    const bool = (value: boolean) => number('4', value ? 1n : 0n);
    if (query.startsWith(`${realms.pamm}.func() string { id0, _, _, poolId := PoolKey(`)) {
      const market = this.market();
      const id0 = /PoolKey\("([a-f0-9]{64})"/.exec(query)![1]!;
      return [text(JSON.stringify({ id0, poolId: 'f'.repeat(64), reserve0: market.reserveYesRaw, reserve1: market.reserveNoRaw, supply: '10000000000' }))];
    }
    if (query.startsWith(`${realms.shares}.func() string { return`)) {
      if (!query.includes(`"lp:${'f'.repeat(64)}"`)) throw new Error('Unexpected LP token id');
      return [text(JSON.stringify({ balance: this.lpBalance.toString() }))];
    }
    if (query.startsWith('gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v3/payoutresolver.func() (bool, uint64, uint64, string, string, bool, bool)')) {
      const settled = this.payoutSettled;
      return [bool(true), number('65536', 99116440n), number('65536', settled ? 99200000n : 0n), text(settled ? '1000000000000000000' : ''), text(settled ? '1000000000000000000' : ''), bool(settled), bool(settled)];
    }
    return null;
  }

  private evaluate(fn: string, args: string[]): unknown {
    switch (fn) {
      case 'FrontendVersionJSON': return { ...(this.unified ? { unifiedExecution: true, pmrouterPath: this.deployment?.realms.pmrouter ?? PMROUTER } : {}), schemaVersion: 1, abi: 'gauge-live-v1', chainId: this.deployment?.chainId ?? LIVE_CHAIN_ID, coinDenom: 'ugnot', shareDecimals: 6 };
      case 'FrontendDepthJSON': return {
        schemaVersion: 1, marketId: args[0], observedHeight: String(this.height), observedAt: String(this.now), registered: this.registered, truncated: false,
        yes: { bids: [], asks: this.registered ? [{ priceBps: '4000', shares: '10000000', collateral: '4000000', count: 1 }] : [] }, no: { bids: [], asks: [] },
      };
      case 'FrontendOrdersJSON': {
        const orders = [false, true].map(expired => ({
          hash: (expired ? 'e' : 'c').repeat(64), owner: LIVE_ACCOUNT, marketId: LIVE_MARKET, isYes: true, isBuy: true, shares: '10000000', collateral: '4000000',
          sharesFilled: '2000000', collateralFilled: '800000', deadline: String(this.now + (expired ? -3600n : 3600n)), partialFill: true, active: true,
          escrowShares: '0', escrowCollateral: '3200000', claimableShares: expired ? '0' : '2000000', claimableColl: '0', expired, fillable: !expired,
        }));
        const offset = Number(args[2]);
        return { schemaVersion: 1, account: args[0], marketId: args[1], observedHeight: String(this.height), observedAt: String(this.now), offset,
          total: orders.length, orders: orders.slice(offset, offset + Number(args[3])) };
      }
      case 'FrontendMarketsJSON':
        if (this.deployment?.chainId === 'gnoland-1') {
          const offset = Number(args[0]);
          const markets = this.mainnetMarkets.slice(offset, offset + Number(args[1])).map(row => this.market(row));
          return { schemaVersion: 1, offset, count: markets.length, total: this.mainnetMarkets.length, markets };
        }
        return { schemaVersion: 1, offset: Number(args[0]), count: args[0] === '0' ? 1 : 0, total: 1, markets: args[0] === '0' ? [this.market()] : [] };
      case 'FrontendMarketJSON': {
        if (this.deployment?.chainId === 'gnoland-1') {
          const row = this.mainnetMarkets.find(row => row.id === args[0]);
          if (!row) throw new Error('gaze: NOT_FOUND market not found');
          return this.market(row);
        }
        if (args[0] !== LIVE_MARKET) throw new Error('Unknown test market');
        return this.market();
      }
      case 'FrontendPositionJSON': if (args[0] !== LIVE_MARKET) throw new Error('Unknown test position'); return this.position(args[1]!);
      case 'FrontendVaultAccountingJSON': {
        const position = this.position(args[1]!);
        const empty = { accountingComplete: true, claimableRaw: '0', saleProceedsRaw: '0', rewardsRaw: '0' };
        return { schemaVersion: 1, marketId: LIVE_MARKET, account: args[1], accountingComplete: true, accountingReason: null,
          claimableRaw: position.claimableRaw, saleProceedsRaw: position.saleProceedsRaw, rewardsRaw: position.rewardsRaw,
          yes: empty, no: { accountingComplete: true, claimableRaw: position.claimableRaw, saleProceedsRaw: position.saleProceedsRaw, rewardsRaw: position.rewardsRaw },
          cooldownRemaining: position.cooldownRemaining, unlockAt: position.unlockAt, observedHeight: this.height.toString(), observedAt: this.now.toString() };
      }
      case 'FrontendBookPositionsJSON': {
        const start = args[1] ? Number(args[1]!.replace('cursor-', '')) : 0;
        const count = Math.min(Number(args[2]), this.makerPageSize), positions = this.makerPositions.slice(start, start + count), hasMore = start + count < this.makerPositions.length;
        return { schemaVersion: 1, account: args[0], positions, hasMore, nextCursor: hasMore ? `cursor-${start + count}` : null,
          observedHeight: this.height.toString(), observedAt: this.now.toString() };
      }
      case 'QuoteBuyUnifiedJSON':
      case 'QuoteBuyWithPolicyJSON': return this.buy(BigInt(args[2]!), args[1] === 'true', args[4]!, args[5]!, Number(args[3]), args[6] === 'true', args[7]!);
      case 'QuoteMintAndVaultJSON': return this.mint(BigInt(args[1]!), args[2] === 'true', args[3]!, args[4]!, args[5]!);
      case 'QuoteSellUnifiedJSON':
      case 'QuoteSellWithPolicyJSON': return this.sell(BigInt(args[2]!), args[1] === 'true', args[4]!, args[5]!, Number(args[3]), args[6]!);
      default: throw new Error(`Unsupported fixture function ${fn}`);
    }
  }

  private market(row: MarketDefinition = {
    id: LIVE_MARKET, description: 'Will the local wallet integration pass?', creator: LIVE_ACCOUNT, resolver: LIVE_ACCOUNT, close: (this.now + 604800n).toString(),
  }): Wire {
    const mainnet = this.deployment?.chainId === 'gnoland-1';
    return {
      schemaVersion: 1, ...row, noId: LIVE_NO_ID, collateral: 'ugnot', resolved: false, outcome: false, bootstrapped: true, open: this.now < BigInt(row.close),
      feeId: mainnet ? '30' : 'browser-fixture-fee', spotYesBps: mainnet ? 5000 : 4000, feeBps: 30, resolverFeeBps: mainnet ? 0 : 100,
      reserveYesRaw: mainnet ? '20000000' : '6000000000', reserveNoRaw: mainnet ? '20000000' : '4000000000', vaultYesRaw: this.assets().vaultYes.toString(), vaultNoRaw: this.assets().vaultNo.toString(),
      book: {
        yes: { asks: [{ priceBps: 4000, depthRaw: '100000000' }, { priceBps: 4100, depthRaw: '200000000' }], bids: [{ priceBps: 3900, depthRaw: '100000000' }] },
        no: { asks: [{ priceBps: 6000, depthRaw: '100000000' }], bids: [{ priceBps: 5900, depthRaw: '100000000' }] },
      }, observedHeight: this.height.toString(), observedAt: this.now.toString(),
    };
  }

  private position(account: string): Wire {
    const owned = this.assets(account);
    return {
      schemaVersion: 1, marketId: LIVE_MARKET, account, walletYesRaw: owned.yes.toString(), walletNoRaw: owned.no.toString(),
      vaultYesRaw: owned.vaultYes.toString(), vaultNoRaw: owned.vaultNo.toString(), claimableRaw: (this.vaultProceeds + this.vaultRewards).toString(), pendingYesRaw: '0', pendingNoRaw: (this.vaultProceeds + this.vaultRewards).toString(),
      saleProceedsRaw: this.vaultProceeds.toString(), rewardsRaw: this.vaultRewards.toString(), accountingComplete: true, accountingReason: null, costBasisRaw: null,
      cooldownRemaining: (owned.unlockAt > this.now ? owned.unlockAt - this.now : 0n).toString(), unlockAt: owned.unlockAt.toString(),
      hasYesDeposit: owned.vaultYes > 0n, hasNoDeposit: owned.vaultNo > 0n, hasUnrealizedReward: owned.vaultYes > 0n || owned.vaultNo > 0n,
      redeemableGrossRaw: '0', redeemableNetRaw: '0', book: [], bookTruncated: false,
      observedHeight: this.height.toString(), observedAt: this.now.toString(),
    };
  }

  private base(action: string, input: bigint, buyYes: boolean, account: string, recipient: string, bookLimitBps: number, deadline: string): Wire {
    if (BigInt(deadline) < this.now) throw new Error('Fixture quote expired');
    return {
      schemaVersion: 1, kind: 'quote', action, marketId: LIVE_MARKET, account, recipient, buyYes, allowVaultMint: false,
      inputRaw: input.toString(), minimumOutputRaw: '0', refundRaw: '0', desiredSharesRaw: '0', oppositeVaultSharesRaw: '0',
      deadline, observedHeight: this.height.toString(), observedAt: this.now.toString(), bookLimitBps,
      feeBps: 30, resolverFeeBps: 100, feesRaw: null, chainFeesExcluded: true,
    };
  }

  private bookRoutes(collateral: bigint, shares: bigint, rest: Wire[]): Wire {
    if (!this.unified) return { routes: [route('book', collateral, shares), ...rest] };
    const orders = route('orders', collateral / 2n, shares / 2n);
    const pooled = route('book', collateral - collateral / 2n, shares - shares / 2n);
    return { routes: [pooled, orders, ...rest], bookTruncated: false,
      bookFills: [pooled, orders].filter(row => row.sharesRaw !== '0').map(row => ({ ...row, orderHash: row.venue === 'orders' ? 'd'.repeat(64) : '',
        priceSharesRaw: '10000', priceCollateralRaw: '4000' })) };
  }

  private buy(input: bigint, buyYes: boolean, account: string, recipient: string, bookLimit: number, allowVaultMint: boolean, deadline: string): Wire {
    const book = bookLimit ? input * 2n / 5n : 0n;
    const remainder = input - book;
    // With the fallback enabled the fixture leaves part of the routed remainder
    // unserved, so the response exercises the mint venue and its vault effect.
    const mint = allowVaultMint ? remainder / 2n : 0n;
    const amm = remainder - mint;
    const bookShares = book * 5n / 2n, ammShares = amm * 5n / 2n;
    return {
      ...this.base('buy', input, buyYes, account, recipient, bookLimit, deadline), allowVaultMint,
      desiredSharesRaw: (bookShares + ammShares + mint).toString(),
      oppositeVaultSharesRaw: mint.toString(),
      ...this.bookRoutes(book, bookShares, [route('vault', 0n, 0n), route('amm', amm, ammShares), route('mint', mint, mint)]),
      unavailableReasons: [{ venue: 'vault', reason: 'history-not-ready' }, ...(allowVaultMint ? [] : [{ venue: 'mint', reason: 'disabled-by-policy' }])],
      vault: this.vaultPreview(mint, buyYes, recipient),
    };
  }

  private mint(input: bigint, keepYes: boolean, account: string, recipient: string, deadline: string): Wire {
    return {
      ...this.base('mint-vault', input, keepYes, account, recipient, 0, deadline), allowVaultMint: true,
      minimumOutputRaw: input.toString(), desiredSharesRaw: input.toString(), oppositeVaultSharesRaw: input.toString(),
      routes: [route('book', 0n, 0n), route('vault', 0n, 0n), route('amm', 0n, 0n), route('mint', input, input)],
      unavailableReasons: [], vault: this.vaultPreview(input, keepYes, recipient),
    };
  }

  private sell(input: bigint, sellYes: boolean, account: string, recipient: string, bookLimit: number, deadline: string): Wire {
    // The deliberately nonzero leftovers catch clients that subtract input.
    const returnedSelected = input > 10n ? 3n : 0n, returnedOpposite = input > 10n ? 7n : 0n;
    const book = bookLimit ? input * 2n / 5n : 0n;
    const amm = input - book - returnedSelected;
    const bookOut = book * 2n / 5n, ammOut = amm * 2n / 5n;
    return {
      ...this.base('sell', input, sellYes, account, recipient, bookLimit, deadline), inputSharesRaw: input.toString(),
      collateralOutRaw: (bookOut + ammOut).toString(),
      returnedYesRaw: (sellYes ? returnedSelected : returnedOpposite).toString(), returnedNoRaw: (sellYes ? returnedOpposite : returnedSelected).toString(),
      ...this.bookRoutes(bookOut, book, [route('amm', ammOut, amm)]),
    };
  }

  private vaultPreview(input: bigint, keepYes: boolean, recipient: string): Wire {
    const previous = this.assets(recipient).unlockAt;
    const next = input > 0n && this.now + 21600n > previous ? this.now + 21600n : previous;
    return { oppositeIsYes: !keepYes, oppositeSharesRaw: input.toString(), previousUnlockAt: previous.toString(), unlockAt: next.toString(), cooldownSeconds: input > 0n ? '21600' : '0', extendsCooldown: next > previous };
  }

  private abciData(value: string): Wire {
    return { response: { ResponseBase: { Error: null, Log: '', Data: Buffer.from(value).toString('base64'), Events: [] }, Height: this.height.toString() } };
  }
}

function argument(value: string): string {
  if (value.startsWith('address(') && value.endsWith(')')) return JSON.parse(value.slice(8, -1)) as string;
  return value.startsWith('"') ? JSON.parse(value) as string : value;
}
function route(venue: string, collateral: bigint, shares: bigint): Wire { return { venue, collateralRaw: collateral.toString(), sharesRaw: shares.toString() }; }
function base64Hex(hex: string): string { return Buffer.from(hex, 'hex').toString('base64'); }
