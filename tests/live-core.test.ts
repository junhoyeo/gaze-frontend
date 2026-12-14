import { describe, expect, test } from 'bun:test';
import { formatUnits, int64Amount, INT64_MAX, parseUnits, rawAmount, safeGasInteger, uint256Amount } from '../src/live/core/amounts';
import { assertGnoAddress, bytesToBase64, decodeText, encodeText, normalizeTxHash, txHashToBase64 } from '../src/live/core/encoding';
import { deploymentKey, validateManifest, type DeploymentManifest } from '../src/live/core/manifest';
import { makeCall, makeTransaction } from '../src/live/core/messages';
import { decodeEvalResponse, decodeTransactionResult, decodeTypedValue, parseBankBalance, RpcClient, type DeploymentReadiness, type TransactionResult } from '../src/live/core/rpc';
import { TransactionController, type ControllerOptions, type ReferenceStorage, type TransactionIntent } from '../src/live/core/transactions';
import { AdenaAdapter, WalletRequestError, type AdenaProvider, type AdenaResponse } from '../src/live/core/wallet';

const ACCOUNT = 'g1ts7jplv6dfx4p02af03aeth8ck5d3zc2dzf0hw';
const OTHER = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const HASH = 'AA'.repeat(32);
const HASH_BASE64 = bytesToBase64(new Uint8Array(32).fill(170));

function manifest(): DeploymentManifest {
  return validateManifest({ schemaVersion: 1, deploymentId: 'local-unique-deployment', chainId: 'dev', rpcUrl: 'http://127.0.0.1:26657',
    protocolRevision: 'a'.repeat(40), gnoRevision: 'b'.repeat(40), coinDenom: 'ugnot', shareDecimals: 6,
    realms: { router: 'gno.land/r/gauge/router', pamm: 'gno.land/r/gauge/pamm', shares: 'gno.land/r/gauge/shares', orderbook: 'gno.land/r/gauge/orderbook' },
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
function memoryStorage(): ReferenceStorage {
  const data = new Map<string, string>();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); }, removeItem: key => { data.delete(key); } };
}
function controller(overrides: Partial<ControllerOptions> = {}): TransactionController {
  return new TransactionController({ manifest: manifest(), storage: memoryStorage(),
    wallet: { send: async () => ({ hash: HASH, raw: success({ hash: HASH_BASE64 }) }) },
    rpc: { verifyDeployment: async () => ready(), getBalance: async () => 1_000_000_000n, pollTransaction: async () => execution() }, ...overrides,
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
    const events = [{ '@type': '/tm.Event', type: 'TradeReceipt', pkg_path: 'gno.land/r/gauge/router', attrs: [{ key: 'receipt', value: '{"schemaVersion":1}' }] }];
    expect(decodeTransactionResult({ hash: HASH_BASE64, height: '1', tx_result: { ResponseBase: { Error: null, Events: events }, GasUsed: '1000' } }).events).toEqual(events);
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
      expect(decodeText(String(request.params.data))).toBe('gno.land/r/gauge/router.FrontendVersionJSON()');
      return { response: { ResponseBase: { Error: null, Data: encodeText(JSON.stringify({ results: [stringTV('{"schemaVersion":1}')] })) }, Height: '5' } };
    }));
    expect(await rpc.evaluateJSON(manifest().realms.router, 'FrontendVersionJSON()', '5')).toEqual({ schemaVersion: 1 });
  });
  test('detects an ABCI failure hidden inside HTTP 200', async () => {
    const rpc = new RpcClient(manifest().rpcUrl, mockFetch(() => ({ response: { ResponseBase: { Error: { '@type': '/vm.InvalidExprError' }, Log: 'expression failed' } } })));
    await expect(rpc.evaluate(manifest().realms.router, 'Bad()')).rejects.toThrow('expression failed');
  });
  test('does not misreport a transport or RPC error as a zero balance', async () => {
    const rpc = new RpcClient(manifest().rpcUrl, (async (_url: unknown, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { code: -32603, message: 'Internal error', data: 'node unavailable' } }));
    }) as typeof fetch);
    await expect(rpc.getBalance(ACCOUNT)).rejects.toThrow('node unavailable');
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
  test('does not interpret an untracked wallet transaction error as a user rejection', async () => {
    const adapter = new AdenaAdapter(provider({ DoContract: async () => ({ code: 1, status: 'failure', type: 'TRANSACTION_FAILED', message: 'Node connection lost.', data: {} }) }));
    try {
      await adapter.send(makeTransaction(manifest(), intent().messages), { account: ACCOUNT, chainId: 'dev', rpcUrl: manifest().rpcUrl });
      throw new Error('Expected unknown result');
    } catch (error) { expect((error as WalletRequestError).kind).toBe('unknown'); }
    const rejected = new AdenaAdapter(provider({ DoContract: async () => ({ code: 1, status: 'failure', type: 'TRANSACTION_REJECTED', message: 'User rejected transaction.', data: {} }) }));
    try {
      await rejected.send(makeTransaction(manifest(), intent().messages), { account: ACCOUNT, chainId: 'dev', rpcUrl: manifest().rpcUrl });
      throw new Error('Expected rejected result');
    } catch (error) { expect((error as WalletRequestError).kind).toBe('rejected'); }
  });
});

describe('transaction lifecycle and recovery', () => {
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
  test('separates wallet rejection and failed chain execution', async () => {
    const rejected = controller({ wallet: { send: async () => { throw new WalletRequestError('Canceled', 'rejected'); } } });
    expect((await rejected.submit(intent())).phase).toBe('rejected');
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
    const result = await tx.submit({ ...intent(), expectsReceipt: true });
    expect(result.phase).toBe('unknown');
    expect(result.execution?.success).toBe(true);
    expect(tx.listPending(ACCOUNT)[0].expectsReceipt).toBe(true);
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
