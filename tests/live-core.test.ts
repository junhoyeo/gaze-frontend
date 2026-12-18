import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { formatUnits, int64Amount, INT64_MAX, parseUnits, rawAmount, safeGasInteger, uint256Amount } from '../src/live/core/amounts';
import { assertGnoAddress, bytesToBase64, decodeText, encodeText, normalizeTxHash, txHashToBase64 } from '../src/live/core/encoding';
import { deploymentKey, validateManifest, type DeploymentManifest } from '../src/live/core/manifest';
import { makeCall, makeTransaction } from '../src/live/core/messages';
import { assertNativeTransactionMatches, decodeNativeTransaction } from '../src/live/core/native-transaction';
import { decodeEvalResponse, decodeTransactionResult, decodeTypedValue, parseBankBalance, RpcClient, type DeploymentReadiness, type TransactionResult } from '../src/live/core/rpc';
import { TransactionController, type ControllerOptions, type ReferenceStorage, type TransactionIntent } from '../src/live/core/transactions';
import { AdenaAdapter, WalletRequestError, type AdenaProvider, type AdenaResponse } from '../src/live/core/wallet';
import { fixtureTransaction } from './fixtures/live/transaction';

const ACCOUNT = 'g1ts7jplv6dfx4p02af03aeth8ck5d3zc2dzf0hw';
const OTHER = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const HASH = 'AA'.repeat(32);
const HASH_BASE64 = bytesToBase64(new Uint8Array(32).fill(170));

function manifest(): DeploymentManifest {
  return validateManifest({ schemaVersion: 1, deploymentId: 'local-unique-deployment', chainId: 'dev', rpcUrl: 'http://127.0.0.1:26657',
    protocolRevision: 'a'.repeat(40), gnoRevision: 'b'.repeat(40), coinDenom: 'ugnot', shareDecimals: 6,
    realms: { router: 'gno.land/r/gaze/router', pamm: 'gno.land/r/gaze/pamm', shares: 'gno.land/r/gaze/shares', orderbook: 'gno.land/r/gaze/orderbook' },
    gas: { feeRaw: '100', wanted: '3000000', maxDepositRaw: '200' }, capabilities: { qevalJson: true, simulation: false },
    anchor: { height: '2', blockHash: HASH },
  });
}
function stringTV(value: string): unknown { return { T: { '@type': '/gno.PrimitiveType', value: '16' }, V: { '@type': '/gno.StringValue', value } }; }
function intTV(value: bigint, flag = '1024'): unknown {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigInt64(0, value, true);
  return { T: { '@type': '/gno.PrimitiveType', value: flag }, N: bytesToBase64(bytes) };
}
function success(data: unknown, type = 'GET_ACCOUNT'): AdenaResponse { return { code: 0, status: 'success', type, message: '', data }; }
function accountData(address = ACCOUNT): unknown { return { address, chainId: 'dev', accountNumber: '9007199254740993', sequence: '7' }; }
const NETWORK = { chainId: 'dev', rpcUrl: 'http://127.0.0.1:26657', networkName: 'Dev' };
function provider(overrides: Partial<AdenaProvider> = {}): AdenaProvider {
  return { AddEstablish: async () => success({}), GetAccount: async () => success(accountData()), GetNetwork: async () => success(NETWORK),
    AddNetwork: async () => success({}), SwitchNetwork: async () => success({}), DoContract: async () => success({ hash: HASH_BASE64 }), On: () => {}, ...overrides };
}
function ready(): DeploymentReadiness {
  return { status: { chainId: 'dev', height: '5', time: new Date().toISOString(), catchingUp: false, version: 'test' }, qevalJson: true, anchorVerified: true, canSign: true };
}
function execution(successful = true): TransactionResult {
  return { hash: HASH, height: '6', success: successful, gasWantedRaw: '3000000', gasUsedRaw: '10000', events: [], raw: {},
    ...(successful ? {} : { error: 'minimum output not met' }) };
}
function intent(): TransactionIntent {
  return { account: ACCOUNT, label: 'Buy YES', marketId: 'fixture', recipient: ACCOUNT,
    deadline: String(Math.floor(Date.now() / 1000) + 300),
    messages: [makeCall({ caller: ACCOUNT, packagePath: manifest().realms.router, functionName: 'BuyWithPolicy', args: ['fixture', 'true'], sendRaw: '1000', maxDepositRaw: '200' })],
  };
}
function tradeIntent(): TransactionIntent {
  const reviewed = intent();
  return { ...reviewed, expectsReceipt: true, receiptExpectation: {
    action: 'buy', buyYes: true, inputRaw: '1000', allowVaultMint: false,
    minimumOutputRaw: '800', bookLimitBps: 9999, deadline: reviewed.deadline!,
  } };
}
function memoryStorage(): ReferenceStorage {
  const data = new Map<string, string>();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); }, removeItem: key => { data.delete(key); } };
}
// A shared native-byte ledger lets lifecycle tests recover the exact synthetic
// request after reload; this transport fixture is not Gno execution evidence.
const nativeLedger = new Map<string, string>();
function controller(overrides: Partial<ControllerOptions> = {}): TransactionController {
  const wallet = overrides.wallet ?? { send: async () => ({ hash: HASH, raw: success({ hash: HASH_BASE64 }) }) };
  const rpc = overrides.rpc ?? { verifyDeployment: async () => ready(), getBalance: async () => 1_000_000_000n, pollTransaction: async () => execution() };
  return new TransactionController({ manifest: manifest(), storage: memoryStorage(), ...overrides,
    wallet: { send: async (request, context) => {
      const sent = await wallet.send(request, context);
      if (sent.hash !== HASH) return sent;
      const encoded = fixtureTransaction(request); nativeLedger.set(encoded.hash, encoded.tx);
      return { ...sent, hash: encoded.hash };
    } },
    rpc: { ...rpc, pollTransaction: async (hash, options) => {
      const included = await rpc.pollTransaction(hash, options);
      if (!included || (included.raw as { tx?: string })?.tx || !nativeLedger.has(hash)) return included;
      return { ...included, hash, raw: { tx: nativeLedger.get(hash)! } };
    } },
  });
}
type Request = { jsonrpc: string; id: number; method: string; params: Record<string, unknown> };
function mockFetch(handler: (request: Request) => unknown): typeof fetch {
  return (async (_url: unknown, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as Request;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: handler(request) }), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

describe('exact native amounts', () => {
  test('keeps amounts above the JS integer range exact in both directions', () => {
    expect(parseUnits('9007199254.740993')).toBe(9_007_199_254_740_993n);
    expect(formatUnits(9_007_199_254_740_993n)).toBe('9007199254.740993');
    expect(parseUnits('.000001')).toBe(1n);
    expect(formatUnits(1_000_000n)).toBe('1');
    expect(formatUnits(-123_450n)).toBe('-0.12345');
  });
  test('rejects rounding, exponent notation, negative input, and lossy number boundaries', () => {
    for (const input of ['1e6', '-1', 'NaN', '0.0000001', 'Infinity', '1,000']) expect(() => parseUnits(input)).toThrow();
    for (const input of ['01', '+1', '1.0', ' 1', '1e3']) expect(() => rawAmount(input)).toThrow();
    expect(() => rawAmount(9007199254740993 as unknown as string)).toThrow();
  });
  test('uses separate primitive-write and uint256-read bounds', () => {
    expect(int64Amount(INT64_MAX)).toBe('9223372036854775807');
    expect(() => int64Amount(INT64_MAX + 1n)).toThrow();
    expect(() => int64Amount(0n)).toThrow();
    expect(int64Amount('0', true)).toBe('0');
    expect(uint256Amount(INT64_MAX + 1n)).toBe('9223372036854775808');
    expect(() => uint256Amount(1n << 256n)).toThrow();
    expect(() => safeGasInteger('9007199254740992', 'gas')).toThrow();
  });
});

describe('wire decoding', () => {
  test('normalizes base64 and hex transaction hashes without confusing their wire form', () => {
    expect(normalizeTxHash(HASH_BASE64)).toBe(HASH);
    expect(normalizeTxHash(`0x${HASH.toLowerCase()}`)).toBe(HASH);
    expect(txHashToBase64(HASH)).toBe(HASH_BASE64);
    for (const malformed of ['abc', 'A'.repeat(43) + '?']) {
      expect(() => normalizeTxHash(malformed)).toThrow();
    }
  });
  test('checks recipient checksum before constructing a native call', () => {
    expect(assertGnoAddress(ACCOUNT)).toBe(ACCOUNT);
    expect(() => assertGnoAddress(`${ACCOUNT.slice(0, -1)}q`)).toThrow();
  });
  test('decodes exact primitive integers and JSON strings in both node envelopes', () => {
    expect(decodeTypedValue(intTV(INT64_MAX))).toBe(INT64_MAX);
    expect(decodeTypedValue(intTV(-9n))).toBe(-9n);
    expect(decodeEvalResponse({ results: [stringTV('{"raw":"9007199254740993"}')] })).toEqual(['{"raw":"9007199254740993"}']);
    expect(decodeEvalResponse([intTV(7n)])).toEqual([7n]);
    expect(decodeTypedValue({ T: { '@type': '/gno.PrimitiveType', value: '1024' } })).toBe(0n);
  });
  test('rejects VM errors, unsupported structs, and invalid primitive bytes', () => {
    expect(() => decodeEvalResponse({ results: [stringTV('ok')], '@error': 'panic' })).toThrow();
    expect(() => decodeEvalResponse({ results: [{ '@error': 'panic' }] })).toThrow();
    expect(() => decodeTypedValue({ T: { '@type': '/gno.RefType', ID: 'custom.Struct' }, V: {} })).toThrow();
    expect(() => decodeTypedValue({ T: { '@type': '/gno.PrimitiveType', value: '1024' }, N: 'AQ==' })).toThrow();
  });
  test('parses only exact canonical bank balances', () => {
    expect(parseBankBalance('"9007199254740993ugnot,20other"')).toBe(9_007_199_254_740_993n);
    expect(parseBankBalance('""')).toBe(0n);
    expect(parseBankBalance('20other')).toBe(0n);
    expect(() => parseBankBalance('3ugnot,4ugnot')).toThrow();
    expect(() => parseBankBalance('{"ugnot":9007199254740993}')).toThrow();
    expect(() => parseBankBalance('1e+3ugnot')).toThrow();
    expect(parseBankBalance('1e3ugnot')).toBe(0n); // Another denomination, never an exponential amount.
  });
  test('reads execution failure independently of broadcast success', () => {
    const tx = { hash: HASH_BASE64, height: '8', tx_result: { ResponseBase: { Error: { '@type': '/std.OutOfGasError' }, Log: 'out of gas', Events: null }, GasWanted: '1000', GasUsed: '1001' } };
    const result = decodeTransactionResult(tx, HASH);
    expect(result.success).toBe(false);
    expect(result.error).toBe('out of gas');
    expect(result.gasUsedRaw).toBe('1001');
    expect(() => decodeTransactionResult({ hash: HASH_BASE64, height: '8', check_tx: tx.tx_result }, HASH)).toThrow();
    expect(() => decodeTransactionResult({ ...tx, hash: 'BB'.repeat(32) }, HASH)).toThrow();
    expect(() => decodeTransactionResult({ ...tx, tx_result: { ResponseBase: {} } })).toThrow();
  });
  test('preserves actual native realm events for receipt decoding', () => {
    const events = [{ '@type': '/tm.Event', type: 'TradeReceipt', pkg_path: 'gno.land/r/gaze/router', attrs: [{ key: 'receipt', value: '{"schemaVersion":1}' }] }];
    expect(decodeTransactionResult({ hash: HASH_BASE64, height: '1', tx_result: { ResponseBase: { Error: null, Events: events }, GasUsed: '1000' } }).events).toEqual(events);
  });
});

describe('included native transaction identity', () => {
  test('reads exact calls and signed fees from captured real-node transaction bytes', async () => {
    const native = JSON.parse(readFileSync(new URL('./fixtures/live/native/buy-tx.json', import.meta.url), 'utf8')).result;
    const decoded = decodeNativeTransaction(native.tx);
    expect(decoded.messages).toHaveLength(1);
    expect(decoded.messages[0].value.func).toBe('BuyWithPolicy');
    expect(decoded.messages[0].value.send).toBe('10000000ugnot');
    expect(decoded.messages[0].value.max_deposit).toBe('100000000ugnot');
    expect(decoded.messages[0].value.args).toEqual([
      '9330d701cec34fa0681c4c1c698c996b5a68e351656cb54bb402a6b7fd770277', 'true', '10000000', '19629187',
      '9999', OTHER, 'false', '1797236920',
    ]);
    expect(decoded.fee).toEqual({ gasWantedRaw: '1000000000', gasFeeRaw: '1000000' });
    const included = decodeTransactionResult(native);
    expect(included.feeRaw).toBe('1000000');
    await expect(assertNativeTransactionMatches(included, decoded)).resolves.toBeUndefined();
  });
  test('binds a supplied hash to its bytes, memo, calls and storage cap while permitting wallet fee recalculation', async () => {
    const reviewed = { ...makeTransaction(manifest(), intent().messages), memo: 'Gaze Live attempt reference' };
    const encoded = fixtureTransaction({ ...reviewed, gasFee: 333, gasWanted: 8_000_000 });
    const included = { ...execution(), hash: encoded.hash, raw: { tx: encoded.tx } };
    expect(decodeNativeTransaction(encoded.tx).fee).toEqual({ gasWantedRaw: '8000000', gasFeeRaw: '333' });
    await expect(assertNativeTransactionMatches(included, reviewed)).resolves.toBeUndefined();
    await expect(assertNativeTransactionMatches({ ...included, hash: HASH }, reviewed)).rejects.toThrow('bytes do not match');
    await expect(assertNativeTransactionMatches(included, { ...reviewed, memo: 'different request' })).rejects.toThrow('different signing-attempt memo');
    for (const change of [{ args: ['different-market', 'true'] }, { max_deposit: '201ugnot' }, { func: 'SellWithSweep' }]) {
      const different = structuredClone(reviewed);
      Object.assign(different.messages[0].value, change);
      await expect(assertNativeTransactionMatches(included, different)).rejects.toThrow('different native calls');
    }
  });
  test('fails closed on unsupported message types, ambiguous fields, truncation and size overflow', () => {
    const native = JSON.parse(readFileSync(new URL('./fixtures/live/native/buy-tx.json', import.meta.url), 'utf8')).result;
    const payload = Buffer.from(native.tx, 'base64');
    const other = makeTransaction(manifest(), intent().messages);
    (other.messages[0] as { type: string }).type = '/vm.m_run';
    expect(() => decodeNativeTransaction(fixtureTransaction(other).tx)).toThrow('Only native MsgCall');
    const malformed = [
      Buffer.concat([payload, Buffer.from([0x22, 0, 0x22, 0])]), // Duplicate memo.
      Buffer.concat([payload, Buffer.from([0x2a, 0])]), // Unknown top-level field.
      Buffer.concat([payload, Buffer.from([0x20, 0])]), // Memo with the wrong wire type.
      payload.subarray(0, -1), Buffer.from([0x0a, 0x80]), Buffer.from([0x8a, 0, 0]),
    ];
    for (const bytes of malformed) expect(() => decodeNativeTransaction(bytes.toString('base64'))).toThrow();
    expect(() => decodeNativeTransaction('A'.repeat(350_004))).toThrow('supported size');
    const unsupported = decodeTransactionResult({ hash: HASH, height: '6', tx: fixtureTransaction(other).tx,
      tx_result: { ResponseBase: { Error: null }, GasWanted: '10', GasUsed: '9' } });
    expect(unsupported.feeRaw).toBeUndefined();
  });
});

describe('deployment and RPC', () => {
  test('binds native fetch to its global receiver in the browser adapter', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async function (this: unknown, _url: unknown, init?: RequestInit) {
      expect(this).toBe(globalThis);
      const request = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: {
        node_info: { network: 'dev' }, sync_info: { latest_block_height: '5', latest_block_time: new Date().toISOString(), catching_up: false },
      } }));
    }) as typeof fetch;
    try { expect((await new RpcClient(manifest().rpcUrl).status()).chainId).toBe('dev'); }
    finally { globalThis.fetch = original; }
  });
  test('rejects unsupported scales, mutable revisions, insecure remote endpoints, and gas overflow', () => {
    const original = manifest();
    expect(() => validateManifest({ ...original, shareDecimals: 18 })).toThrow();
    expect(() => validateManifest({ ...original, gnoRevision: 'main' })).toThrow();
    expect(() => validateManifest({ ...original, rpcUrl: 'http://remote.example' })).toThrow();
    expect(() => validateManifest({ ...original, gas: { ...original.gas, wanted: '9007199254740992' } })).toThrow();
    expect(deploymentKey(original, ACCOUNT)).not.toBe(deploymentKey({ ...original, deploymentId: 'restarted' }, ACCOUNT));
  });
  test('uses base64 request bytes, height strings and the JSON string view result', async () => {
    const rpc = new RpcClient(manifest().rpcUrl, mockFetch(request => {
      expect(request.method).toBe('abci_query');
      expect(request.params.path).toBe('vm/qeval_json');
      expect(request.params.height).toBe('5');
      expect(decodeText(String(request.params.data))).toBe('gno.land/r/gaze/router.FrontendVersionJSON()');
      return { response: { ResponseBase: { Error: null, Data: encodeText(JSON.stringify({ results: [stringTV('{"schemaVersion":1}')] })) }, Height: '5' } };
    }));
    expect(await rpc.evaluateJSON(manifest().realms.router, 'FrontendVersionJSON()', '5')).toEqual({ schemaVersion: 1 });
  });
  test('detects an ABCI failure hidden inside HTTP 200', async () => {
    const rpc = new RpcClient(manifest().rpcUrl, mockFetch(() => ({ response: { ResponseBase: { Error: { '@type': '/vm.InvalidExprError' }, Log: 'expression failed' } } })));
    await expect(rpc.evaluate(manifest().realms.router, 'Bad()')).rejects.toThrow('expression failed');
  });
  test('reports a contract panic without the VM stack trace', async () => {
    const log = '--= Error =--\nData: errors.FmtError{}\nMsg Traces:\n    0  errors.go:103 - VM panic: gaze: NOT_FOUND market not found\nStacktrace:\npanic: gaze: NOT_FOUND market not found\nFail at errors.gno:56';
    const rpc = new RpcClient(manifest().rpcUrl, mockFetch(() => ({ response: { ResponseBase: { Error: { '@type': '/abci.StringError', value: 'gaze: NOT_FOUND market not found' }, Log: log } } })));
    const error = await rpc.evaluate(manifest().realms.router, 'FrontendMarketJSON("x")').catch((e: Error) => e);
    expect((error as Error).message).toBe('gaze: NOT_FOUND market not found');
  });
  test('does not misreport a transport or RPC error as a zero balance', async () => {
    const rpc = new RpcClient(manifest().rpcUrl, (async (_url: unknown, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { code: -32603, message: 'Internal error', data: 'node unavailable' } }));
    }) as typeof fetch);
    await expect(rpc.getBalance(ACCOUNT)).rejects.toThrow('node unavailable');
  });
  test('distinguishes an explicit zero bank balance from missing query data', async () => {
    for (const data of [undefined, null, '']) {
      const rpc = new RpcClient(manifest().rpcUrl, mockFetch(() => ({ response: { ResponseBase: { Error: null, Data: data } } })));
      await expect(rpc.getBalance(ACCOUNT)).rejects.toThrow('no bank balance data');
    }
    const zero = new RpcClient(manifest().rpcUrl, mockFetch(() => ({ response: { ResponseBase: { Error: null, Data: encodeText('""') } } })));
    expect(await zero.getBalance(ACCOUNT)).toBe(0n);
  });
  test('confirms chain, ABI and immutable anchor before allowing a signature', async () => {
    const fixture = manifest();
    const rpc = new RpcClient(fixture.rpcUrl, mockFetch(request => {
      if (request.method === 'status') return { node_info: { network: 'dev' }, sync_info: { latest_block_height: '5', latest_block_time: new Date().toISOString(), catching_up: false } };
      if (request.method === 'block') return { block_meta: { block_id: { hash: HASH_BASE64 } } };
      const expression = decodeText(String(request.params.data));
      const result = expression.endsWith('int64(1)') ? intTV(1n) : stringTV(JSON.stringify({ schemaVersion: 1, abi: 'gauge-live-v1', chainId: 'dev', coinDenom: 'ugnot', shareDecimals: 6 }));
      return { response: { ResponseBase: { Error: null, Data: encodeText(JSON.stringify({ results: [result] })) } } };
    }));
    expect((await rpc.verifyDeployment(fixture)).canSign).toBe(true);
    expect((await rpc.verifyDeployment({ ...fixture, anchor: undefined })).canSign).toBe(false);
    await expect(rpc.verifyDeployment({ ...fixture, chainId: 'onyx-1' })).rejects.toThrow('expected onyx-1');
    await expect(rpc.verifyDeployment({ ...fixture, anchor: { height: '2', blockHash: 'BB'.repeat(32) } })).rejects.toThrow('reset');
  });
  test('queries exact hash using base64 and returns only included DeliverTx', async () => {
    const rpc = new RpcClient(manifest().rpcUrl, mockFetch(request => {
      expect(request.method).toBe('tx');
      expect(request.params.hash).toBe(HASH_BASE64);
      return { hash: HASH_BASE64, height: '9', tx_result: { ResponseBase: { Error: null, Events: [] }, GasWanted: '1000', GasUsed: '900' } };
    }));
    expect((await rpc.transaction(HASH))?.success).toBe(true);
  });
});

describe('Adena adapter', () => {
  test('requires a successful account and network read after connection approval', async () => {
    const adapter = new AdenaAdapter(provider({ GetAccount: async () => ({ code: 1, status: 'failure', type: 'WALLET_LOCKED', message: 'Unlock Adena.', data: {} }) }));
    const snapshot = await adapter.connect(manifest());
    expect(snapshot.status).toBe('locked');
    expect(snapshot.account).toBeNull();
  });
  test('pins networkInfo and preserves coin-string max_deposit on a single sign-and-send request', async () => {
    let calls = 0;
    const adapter = new AdenaAdapter(provider({ DoContract: async request => {
      calls++;
      expect(request.networkInfo).toEqual({ chainId: 'dev', rpcUrl: manifest().rpcUrl });
      expect(request.messages[0].value.max_deposit).toBe('200ugnot');
      expect(request.messages[0].value.send).toBe('1000ugnot');
      expect(request.messages[0].value.args).toEqual(['fixture', 'true']);
      return success({ hash: HASH_BASE64 });
    } }));
    const result = await adapter.send(makeTransaction(manifest(), intent().messages), { account: ACCOUNT, chainId: 'dev', rpcUrl: manifest().rpcUrl });
    expect(result.hash).toBe(HASH);
    expect(calls).toBe(1);
  });
  test('rejects an account switch before the wallet receives a transaction', async () => {
    let sends = 0;
    const adapter = new AdenaAdapter(provider({ GetAccount: async () => success(accountData(OTHER)), DoContract: async () => { sends++; return success({ hash: HASH }); } }));
    await expect(adapter.send(makeTransaction(manifest(), intent().messages), { account: ACCOUNT, chainId: 'dev', rpcUrl: manifest().rpcUrl })).rejects.toThrow('changed');
    expect(sends).toBe(0);
  });
  test('does not replace a newer account refresh with an older async result', async () => {
    let finishFirst: (response: AdenaResponse) => void = () => {};
    let calls = 0;
    const first = new Promise<AdenaResponse>(resolve => { finishFirst = resolve; });
    const adapter = new AdenaAdapter(provider({ GetAccount: () => ++calls === 1 ? first : Promise.resolve(success(accountData(OTHER))) }));
    const older = adapter.refresh();
    await adapter.refresh();
    finishFirst(success(accountData(ACCOUNT)));
    await older;
    expect(adapter.getSnapshot().account?.address).toBe(OTHER);
  });
  test('treats a missing post-signing hash as unknown rather than a safe retry', async () => {
    const adapter = new AdenaAdapter(provider({ DoContract: async () => success({}) }));
    try {
      await adapter.send(makeTransaction(manifest(), intent().messages), { account: ACCOUNT, chainId: 'dev', rpcUrl: manifest().rpcUrl });
      throw new Error('Expected unknown result');
    } catch (error) {
      expect(error).toBeInstanceOf(WalletRequestError);
      expect((error as WalletRequestError).kind).toBe('unknown');
    }
  });
  test('keeps post-dispatch transaction errors and popup-close rejection responses unresolved', async () => {
    const adapter = new AdenaAdapter(provider({ DoContract: async () => ({ code: 1, status: 'failure', type: 'TRANSACTION_FAILED', message: 'Node connection lost.', data: {} }) }));
    try {
      await adapter.send(makeTransaction(manifest(), intent().messages), { account: ACCOUNT, chainId: 'dev', rpcUrl: manifest().rpcUrl });
      throw new Error('Expected unknown result');
    } catch (error) { expect((error as WalletRequestError).kind).toBe('unknown'); }
    const rejected = new AdenaAdapter(provider({ DoContract: async () => ({ code: 1, status: 'failure', type: 'TRANSACTION_REJECTED', message: 'User rejected transaction.', data: {} }) }));
    try {
      await rejected.send(makeTransaction(manifest(), intent().messages), { account: ACCOUNT, chainId: 'dev', rpcUrl: manifest().rpcUrl });
      throw new Error('Expected unknown result');
    } catch (error) { expect((error as WalletRequestError).kind).toBe('unknown'); }
  });
  test('keeps null, thrown transport errors and post-dispatch lock errors ambiguous', async () => {
    for (const doContract of [
      async () => null as unknown as AdenaResponse,
      async () => { throw new Error('Connection closed after submission'); },
      async () => { throw new Error('User rejected transaction'); },
      async () => ({ code: 1, status: 'failure' as const, type: 'WALLET_LOCKED', message: 'Wallet locked', data: null }),
      async () => ({ code: 1, status: 'failure' as const, type: 'NODE_CONNECTION_CANCELED', message: 'Connection canceled', data: null }),
    ]) {
      const adapter = new AdenaAdapter(provider({ DoContract: doContract }));
      try {
        await adapter.send(makeTransaction(manifest(), intent().messages), { account: ACCOUNT, chainId: 'dev', rpcUrl: manifest().rpcUrl });
        throw new Error('Expected ambiguous response');
      } catch (error) { expect((error as WalletRequestError).kind).toBe('unknown'); }
    }
  });
});

describe('durable signing attempts', () => {
  test('retains the request before opening Adena and restores a hashless response after reload', async () => {
    const storage = memoryStorage();
    let requests = 0;
    const wallet = new AdenaAdapter(provider({ DoContract: async request => {
      requests++;
      const duringSigning = controller({ storage }).listSigningAttempts(ACCOUNT);
      expect(duringSigning).toHaveLength(1);
      expect(duringSigning[0].messages).toEqual(request.messages);
      expect(request.memo).toBe(duringSigning[0].memo);
      return success({});
    } }));
    const first = controller({ storage, wallet });
    const result = await first.submit(tradeIntent());
    expect(result.phase).toBe('unknown');
    expect(result.intent?.memo).toBe(first.listSigningAttempts(ACCOUNT)[0].memo);
    const reloaded = controller({ storage, wallet });
    expect(reloaded.listPending(ACCOUNT)).toHaveLength(0);
    const saved = reloaded.listSigningAttempts(ACCOUNT);
    expect(saved).toHaveLength(1);
    expect(saved[0].receiptExpectation).toEqual(result.intent?.receiptExpectation);
    expect((await reloaded.submit(tradeIntent())).phase).toBe('failed');
    expect(requests).toBe(1);
  });
  test('preserves an ambiguous provider exception across reload', async () => {
    const storage = memoryStorage();
    const wallet = new AdenaAdapter(provider({ DoContract: async () => { throw new Error('Response channel closed'); } }));
    expect((await controller({ storage, wallet }).submit(intent())).phase).toBe('unknown');
    expect(controller({ storage }).listSigningAttempts(ACCOUNT)).toHaveLength(1);
  });
  test('promotes to a retained exact hash before removing the original attempt', async () => {
    const backing = memoryStorage();
    let pendingWritten = false;
    const storage: ReferenceStorage = { getItem: key => backing.getItem(key), setItem: (key, value) => {
      if (key.startsWith('gaze.live.pending.')) {
        expect(controller({ storage: backing }).listSigningAttempts(ACCOUNT)).toHaveLength(1);
        pendingWritten = true;
      }
      backing.setItem(key, value);
    }, removeItem: key => { if (key.startsWith('gaze.live.signing.')) expect(pendingWritten).toBe(true); backing.removeItem(key); } };
    const first = controller({ storage, rpc: { verifyDeployment: async () => ready(), getBalance: async () => 10_000n, pollTransaction: async () => null } });
    expect((await first.submit(intent())).phase).toBe('unknown');
    const reloaded = controller({ storage });
    expect(reloaded.listSigningAttempts(ACCOUNT)).toHaveLength(0);
    expect(reloaded.listPending(ACCOUNT)[0].hash).toBe(first.getSnapshot().hash!);
    expect(reloaded.listPending(ACCOUNT)[0].signingAttemptId).toBeDefined();
  });
  test('keeps the durable original attempt when retaining the returned hash fails', async () => {
    const backing = memoryStorage();
    const storage: ReferenceStorage = { ...backing, setItem: (key, value) => {
      if (key.startsWith('gaze.live.pending.')) throw new Error('Storage quota changed');
      backing.setItem(key, value);
    } };
    const first = controller({ storage, rpc: { verifyDeployment: async () => ready(), getBalance: async () => 10_000n, pollTransaction: async () => null } });
    const result = await first.submit(intent());
    expect(result.hash).toMatch(/^[A-F0-9]{64}$/);
    expect(result.notice).toContain('copy this hash');
    const reloaded = controller({ storage: backing });
    expect(reloaded.listPending(ACCOUNT)).toHaveLength(0);
    expect(reloaded.listSigningAttempts(ACCOUNT)).toHaveLength(1);
  });
  test('blocks signing when durable storage is absent, throws or silently discards the write', async () => {
    let requests = 0;
    const wallet = { send: async () => { requests++; return { hash: HASH, raw: success({}) }; } };
    const broken = memoryStorage();
    const unavailable: Array<ReferenceStorage | null> = [null,
      { ...broken, setItem: () => { throw new Error('Quota exceeded'); } },
      { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    ];
    for (const storage of unavailable) {
      const result = await controller({ storage, wallet }).submit(intent());
      expect(result.phase).toBe('failed');
      expect(result.error).toContain('Adena was not asked');
    }
    expect(requests).toBe(0);
  });
  test('clears pre-dispatch account or lock failures without leaving a reload blocker', async () => {
    for (const adena of [
      provider({ GetAccount: async () => success(accountData(OTHER)), DoContract: async () => { throw new Error('Must not dispatch'); } }),
      provider({ GetAccount: async () => ({ code: 1, status: 'failure', type: 'WALLET_LOCKED', message: 'Wallet locked', data: {} }), DoContract: async () => { throw new Error('Must not dispatch'); } }),
    ]) {
      const storage = memoryStorage();
      const result = await controller({ storage, wallet: new AdenaAdapter(adena) }).submit(intent());
      expect(result.phase).toBe('failed');
      const reloaded = controller({ storage });
      expect(reloaded.listSigningAttempts(ACCOUNT)).toHaveLength(0);
      expect(reloaded.listPending(ACCOUNT)).toHaveLength(0);
    }
  });
  test('scopes unresolved requests to the account and immutable deployment', async () => {
    const storage = memoryStorage();
    let requests = 0;
    const tx = controller({ storage, wallet: { send: async () => {
      if (++requests === 1) throw new WalletRequestError('No result', 'unknown');
      return { hash: HASH, raw: success({}) };
    } } });
    await tx.submit(intent());
    expect(tx.listSigningAttempts(OTHER)).toHaveLength(0);
    const another = intent(); another.account = OTHER; another.recipient = OTHER; another.messages[0].value.caller = OTHER;
    expect((await tx.submit(another)).phase).toBe('confirmed');
    expect(tx.listSigningAttempts(ACCOUNT)).toHaveLength(1);
    const reset = controller({ storage, manifest: { ...manifest(), deploymentId: 'new-node-generation' } });
    expect(reset.listSigningAttempts(ACCOUNT)).toHaveLength(0);
    await expect(reset.recoverSigningAttempt(tx.listSigningAttempts(ACCOUNT)[0], HASH)).rejects.toThrow('different deployment');
    const endpoint = controller({ storage, manifest: { ...manifest(), rpcUrl: 'http://localhost:26657' } });
    expect(endpoint.listSigningAttempts(ACCOUNT)).toHaveLength(0);
  });
  test('recovers an accepted transaction after a popup-close rejection response without another signature', async () => {
    const storage = memoryStorage();
    let requests = 0;
    let included = execution();
    const wallet = new AdenaAdapter(provider({ DoContract: async request => {
      requests++;
      const encoded = fixtureTransaction({ ...request, gasFee: 250 });
      included = { ...execution(), hash: encoded.hash, feeRaw: '250', raw: { tx: encoded.tx } };
      // Adena uses this same response for explicit Cancel and manual popup close,
      // including closing the popup after it has already sent the transaction.
      return { code: 1, status: 'failure', type: 'TRANSACTION_REJECTED', message: 'Transaction rejected', data: null };
    } }));
    expect((await controller({ storage, wallet }).submit(tradeIntent())).phase).toBe('unknown');
    const reloaded = controller({ storage, wallet, rpc: { verifyDeployment: async () => ready(), getBalance: async () => 10_000n, pollTransaction: async hash => {
      expect(hash).toBe(included.hash); return included;
    } } });
    const saved = reloaded.listSigningAttempts(ACCOUNT)[0];
    expect((await reloaded.submit(tradeIntent())).phase).toBe('failed');
    expect(requests).toBe(1);
    let refreshes = 0;
    const result = await reloaded.recoverSigningAttempt(saved, included.hash, async () => {
      expect(reloaded.getSnapshot().intent?.receiptExpectation).toEqual(saved.receiptExpectation); refreshes++;
    });
    expect(result.phase).toBe('confirmed');
    expect(result.intent?.memo).toBe(saved.memo);
    expect(result.execution?.feeRaw).toBe('250');
    expect(refreshes).toBe(1);
    expect(requests).toBe(1);
    expect(controller({ storage }).listSigningAttempts(ACCOUNT)).toHaveLength(0);
    expect(controller({ storage }).listPending(ACCOUNT)).toHaveLength(0);
  });
  test('rejects another same-account transaction with a different memo or call and retains the unresolved request', async () => {
    const storage = memoryStorage();
    await controller({ storage, wallet: { send: async () => { throw new WalletRequestError('Hash response lost', 'unknown'); } } }).submit(intent());
    const saved = controller({ storage }).listSigningAttempts(ACCOUNT)[0];
    let signatures = 0;
    for (const change of ['memo', 'call', 'hash', 'missing-bytes']) {
      const request = makeTransaction(manifest(), saved.messages, saved.memo);
      if (change === 'memo') request.memo = 'Gaze Live another request';
      if (change === 'call') request.messages[0].value.args[0] = 'different-market';
      const encoded = fixtureTransaction(request);
      const included = { ...execution(), hash: change === 'hash' ? HASH : encoded.hash, raw: change === 'missing-bytes' ? {} : { tx: encoded.tx } };
      const reloaded = controller({ storage, wallet: { send: async () => { signatures++; return { hash: HASH, raw: success({}) }; } },
        rpc: { verifyDeployment: async () => ready(), getBalance: async () => 10_000n, pollTransaction: async () => included } });
      expect((await reloaded.recoverSigningAttempt(saved, included.hash)).phase).toBe('unknown');
      expect(reloaded.listSigningAttempts(ACCOUNT)).toHaveLength(1);
      expect(reloaded.listPending(ACCOUNT)).toHaveLength(0);
    }
    expect(signatures).toBe(0);
  });
  test('requires explicit wallet inspection to clear an unresolved request and never resubmits it', async () => {
    const storage = memoryStorage();
    let requests = 0;
    const tx = controller({ storage, wallet: { send: async () => { requests++; throw new WalletRequestError('Unknown result', 'unknown'); } } });
    await tx.submit(intent());
    const saved = tx.listSigningAttempts(ACCOUNT)[0];
    expect(() => tx.markNotSubmitted(saved, false)).toThrow('explicitly confirm');
    expect(tx.listSigningAttempts(ACCOUNT)).toHaveLength(1);
    expect(tx.markNotSubmitted(saved, true).phase).toBe('not_submitted');
    expect(controller({ storage }).listSigningAttempts(ACCOUNT)).toHaveLength(0);
    expect(requests).toBe(1);
    expect(() => tx.markNotSubmitted(saved, true)).toThrow('already resolved');
  });
});

describe('retained included native call identity', () => {
  test('retains exact calls and rejects a wallet-returned different call both immediately and after reload', async () => {
    const storage = memoryStorage();
    let included = execution();
    const rpc = { verifyDeployment: async () => ready(), getBalance: async () => 10_000n, pollTransaction: async () => included };
    const tx = controller({ storage, rpc, wallet: { send: async request => {
      const altered = structuredClone(request); altered.messages[0].value.args[0] = 'another-market';
      const encoded = fixtureTransaction(altered); included = { ...execution(), hash: encoded.hash, raw: { tx: encoded.tx } };
      return { hash: encoded.hash, raw: success({}) };
    } } });
    const first = await tx.submit(intent());
    expect(first.phase).toBe('unknown'); expect(first.error).toContain('different native calls');
    const reloaded = controller({ storage, rpc });
    const saved = reloaded.listPending(ACCOUNT)[0];
    expect(saved.messages).toEqual(intent().messages); expect(saved.memo).toMatch(/^Gaze Live /);
    expect((await reloaded.recover(saved)).phase).toBe('unknown');
    expect(reloaded.listPending(ACCOUNT)).toHaveLength(1);
  });
  test('rejects a different included hash without clearing the pending reference', async () => {
    let included = execution();
    const tx = controller({ wallet: { send: async request => {
      const encoded = fixtureTransaction(request); included = { ...execution(), hash: 'BB'.repeat(32), raw: { tx: encoded.tx } };
      return { hash: encoded.hash, raw: success({}) };
    } }, rpc: { verifyDeployment: async () => ready(), getBalance: async () => 10_000n, pollTransaction: async () => included } });
    const state = await tx.submit(intent());
    expect(state.phase).toBe('unknown'); expect(state.error).toContain('different transaction hash');
    expect(tx.listPending(ACCOUNT)).toHaveLength(1);
  });
  test('permits independently decoded wallet fee/gas changes while preserving reviewed calls and memo', async () => {
    let included = execution();
    const tx = controller({ wallet: { send: async request => {
      const encoded = fixtureTransaction({ ...request, gasFee: 250, gasWanted: 3_500_000 });
      included = { ...execution(), hash: encoded.hash, feeRaw: '250', raw: { tx: encoded.tx } };
      return { hash: encoded.hash, raw: success({}) };
    } }, rpc: { verifyDeployment: async () => ready(), getBalance: async () => 10_000n, pollTransaction: async () => included } });
    const state = await tx.submit(intent());
    expect(state.phase).toBe('confirmed'); expect(state.execution?.feeRaw).toBe('250');
  });
  test('identifies legacy hash-only references as unbound even when execution and state refresh succeed', async () => {
    const storage = memoryStorage();
    const first = controller({ storage, rpc: { verifyDeployment: async () => ready(), getBalance: async () => 10_000n, pollTransaction: async () => null } });
    await first.submit(intent());
    const { messages: _messages, memo: _memo, ...legacy } = first.listPending(ACCOUNT)[0];
    storage.setItem(`gaze.live.pending.v1:${deploymentKey(manifest(), ACCOUNT)}`, JSON.stringify([legacy]));
    const recovered = await controller({ storage }).recover(legacy);
    expect(recovered.phase).toBe('confirmed'); expect(recovered.notice).toContain('Legacy transaction reference');
    expect(recovered.notice).toContain('cannot be matched to an exact reviewed request');
  });
});

describe('transaction lifecycle and recovery', () => {
  test('stops unified calls before signing when the quote or refreshed router no longer supports them', async () => {
    let sent = false;
    const tx = controller({ wallet: { send: async () => { sent = true; throw new Error('Unexpected wallet request'); } } });
    const reviewed = tradeIntent();
    reviewed.receiptExpectation!.unified = true;
    expect((await tx.submit(reviewed)).error).toContain('route ABI');
    reviewed.messages[0]!.value.func = 'BuyUnified';
    expect((await tx.submit(reviewed)).error).toContain('Unified execution');
    expect(sent).toBe(false);
  });
  test('waits for execution and position refresh before confirming', async () => {
    const phases: string[] = [];
    const tx = controller();
    tx.subscribe(state => phases.push(state.phase));
    const result = await tx.submit(intent(), async result => {
      expect(result.success).toBe(true);
      expect(tx.getSnapshot().phase).toBe('refreshing');
    });
    expect(result.phase).toBe('confirmed');
    expect(phases).toEqual(['review', 'review', 'awaiting_wallet', 'submitted', 'checking', 'refreshing', 'confirmed']);
    expect(tx.listPending(ACCOUNT)).toHaveLength(0);
  });
  test('reserves collateral, gas and maximum storage debit before opening Adena', async () => {
    let calls = 0;
    const tx = controller({ wallet: { send: async () => { calls++; return { hash: HASH, raw: success({}) }; } },
      rpc: { verifyDeployment: async () => ready(), getBalance: async () => 1_299n, pollTransaction: async () => execution() },
    });
    expect((await tx.submit(intent())).phase).toBe('failed');
    expect(calls).toBe(0);
  });
  test('does not request a signature for an expired quote or unanchored deployment', async () => {
    let calls = 0;
    const wallet = { send: async () => { calls++; return { hash: HASH, raw: success({}) }; } };
    const tx = controller({ wallet });
    expect((await tx.submit({ ...intent(), deadline: '1' })).phase).toBe('failed');
    const unverified = controller({ wallet, rpc: { verifyDeployment: async () => ({ ...ready(), canSign: false, anchorVerified: false }), getBalance: async () => 10_000n, pollTransaction: async () => execution() } });
    expect((await unverified.submit(intent())).phase).toBe('failed');
    expect(calls).toBe(0);
  });
  test('keeps a timed-out hash across reload and recovers without signing again', async () => {
    const storage = memoryStorage();
    let calls = 0;
    const wallet = { send: async () => { calls++; return { hash: HASH, raw: success({}) }; } };
    const first = controller({ storage, wallet, rpc: { verifyDeployment: async () => ready(), getBalance: async () => 10_000n, pollTransaction: async () => null } });
    expect((await first.submit(intent())).phase).toBe('unknown');
    expect(first.listPending(ACCOUNT)).toHaveLength(1);
    await expect(first.submit(intent())).rejects.toThrow('existing transaction');
    const reloaded = controller({ storage, wallet });
    const pending = reloaded.listPending(ACCOUNT)[0];
    expect((await reloaded.submit(intent())).phase).toBe('failed');
    expect(calls).toBe(1);
    expect((await reloaded.recover(pending)).phase).toBe('confirmed');
    expect(calls).toBe(1);
    expect(reloaded.listPending(ACCOUNT)).toHaveLength(0);
  });
  test('retains a post-dispatch wallet rejection separately from failed chain execution', async () => {
    const rejected = controller({ wallet: { send: async () => { throw new WalletRequestError('Canceled', 'rejected'); } } });
    expect((await rejected.submit(intent())).phase).toBe('unknown');
    expect(rejected.listSigningAttempts(ACCOUNT)).toHaveLength(1);
    const failed = controller({ rpc: { verifyDeployment: async () => ready(), getBalance: async () => 10_000n, pollTransaction: async () => execution(false) } });
    const result = await failed.submit(intent());
    expect(result.phase).toBe('failed');
    expect(result.execution?.success).toBe(false);
    expect(failed.listPending(ACCOUNT)).toHaveLength(0);
  });
  test('keeps successful execution when a receipt or state refresh fails', async () => {
    const tx = controller();
    const result = await tx.submit(intent(), async () => { throw new Error('receipt unavailable'); });
    expect(result.phase).toBe('unknown');
    expect(result.execution?.success).toBe(true);
    expect(result.error).toContain('Chain execution succeeded');
    expect(tx.listPending(ACCOUNT)).toHaveLength(1);
  });
  test('cannot confirm a routed trade without its receipt and position verifier', async () => {
    const tx = controller();
    const result = await tx.submit(tradeIntent());
    expect(result.phase).toBe('unknown');
    expect(result.execution?.success).toBe(true);
    expect(tx.listPending(ACCOUNT)[0].expectsReceipt).toBe(true);
  });
  test('retains the reviewed trade parameters across reload for receipt verification', async () => {
    const storage = memoryStorage();
    const original = tradeIntent();
    const expected = structuredClone(original.receiptExpectation);
    const first = controller({ storage, rpc: { verifyDeployment: async () => ready(), getBalance: async () => 10_000n, pollTransaction: async () => null } });
    expect((await first.submit(original)).phase).toBe('unknown');
    original.receiptExpectation!.minimumOutputRaw = '1';
    const reloaded = controller({ storage });
    const pending = reloaded.listPending(ACCOUNT)[0];
    expect(pending.receiptExpectation).toEqual(expected);
    let verified = false;
    const result = await reloaded.recover(pending, async () => {
      expect(reloaded.getSnapshot().intent?.receiptExpectation).toEqual(expected);
      verified = true;
    });
    expect(verified).toBe(true);
    expect(result.phase).toBe('confirmed');
  });
  test('does not sign a trade whose receipt parameters were omitted', async () => {
    let calls = 0;
    const tx = controller({ wallet: { send: async () => { calls++; return { hash: HASH, raw: success({}) }; } } });
    const result = await tx.submit({ ...intent(), expectsReceipt: true });
    expect(result.phase).toBe('failed');
    expect(result.error).toContain('reviewed receipt parameters');
    expect(calls).toBe(0);
  });
  test('cannot attach another account, restarted deployment, or endpoint to a pending reference', async () => {
    const storage = memoryStorage();
    const tx = controller({ storage, rpc: { verifyDeployment: async () => ready(), getBalance: async () => 10_000n, pollTransaction: async () => null } });
    await tx.submit(intent());
    expect(tx.listPending(OTHER)).toHaveLength(0);
    const pending = tx.listPending(ACCOUNT)[0];
    const reset = controller({ storage, manifest: { ...manifest(), deploymentId: 'local-restarted' } });
    expect(reset.listPending(ACCOUNT)).toHaveLength(0);
    await expect(reset.recover(pending)).rejects.toThrow('different deployment');
    const endpoint = controller({ storage, manifest: { ...manifest(), rpcUrl: 'http://localhost:26657' } });
    expect(endpoint.listPending(ACCOUNT)).toHaveLength(0);
  });
  test('freezes the reviewed call so a UI mutation cannot change the signing payload', async () => {
    const original = intent();
    let release: () => void = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    const tx = controller({
      rpc: { verifyDeployment: async () => { await gate; return ready(); }, getBalance: async () => 10_000n, pollTransaction: async () => execution() },
      wallet: { send: async request => {
        expect(request.messages[0].value.send).toBe('1000ugnot');
        return { hash: HASH, raw: success({}) };
      } },
    });
    const submitting = tx.submit(original);
    original.messages[0].value.send = '9000ugnot';
    release();
    expect((await submitting).phase).toBe('confirmed');
  });
});
