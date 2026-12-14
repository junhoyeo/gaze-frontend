import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base64ToBytes, bytesToBase64, encodeText } from '../src/live/core/encoding';
import { validateManifest } from '../src/live/core/manifest';
import { makeCall, makeTransaction, type WalletTransactionRequest } from '../src/live/core/messages';
import { decodeNativeTransaction, encodeSimulationTransaction, nativeFieldBytes, nativeFieldText, nativeFieldVarint, nativeJoin, readNativePublicKey, type NativePublicKey } from '../src/live/core/native-transaction';
import { RpcClient, RpcError } from '../src/live/core/rpc';
import { assertSimulationMatches, decodeSimulationResult, recommendedSimulationBudget, SimulationError, simulateNativeTransaction, verifySimulationBeforeSigning, type SimulationRpc } from '../src/live/core/simulation';
import { newSigningMemo, TransactionController } from '../src/live/core/transactions';
import { canonicalSignData, verifySimulationKeyProof, SIMULATION_KEY_PURPOSE } from '../src/live/core/wallet-public-key';
import { fixtureTransaction } from './fixtures/live/transaction';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/live/native-simulation.json', import.meta.url), 'utf8'));
const key = readNativePublicKey(fixture.publicKey);
const account = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const manifest = validateManifest({ schemaVersion: 1, deploymentId: 'native-simulation-test', chainId: 'gaze-local', rpcUrl: 'http://127.0.0.1:26657',
  protocolRevision: 'a'.repeat(40), gnoRevision: 'b'.repeat(40), realms: { router: 'gno.land/r/gauge/router', pamm: 'gno.land/r/gauge/pamm', shares: 'gno.land/r/gauge/shares', orderbook: 'gno.land/r/gauge/orderbook' },
  coinDenom: 'ugnot', shareDecimals: 6, gas: { feeRaw: '1000000', wanted: '1000000000', maxDepositRaw: '100000000' },
  capabilities: { qevalJson: true, simulation: true }, anchor: { height: '2', blockHash: 'AB'.repeat(32) },
});
const call = makeCall({ caller: account, packagePath: manifest.realms.router, functionName: 'BuyWithPolicy', args: ['fixture', 'true'], sendRaw: '1000000', maxDepositRaw: '10000' });
const request = () => makeTransaction(manifest, [call], newSigningMemo());
function result(wanted: number, used = 100_000, failure = false): Uint8Array {
  const response = failure ? nativeJoin([nativeFieldBytes(1, nativeJoin([nativeFieldText(1, '/abci.StringError'), nativeFieldBytes(2, nativeFieldText(1, 'slippage'))])), nativeFieldText(4, 'minimum output not met')]) : new Uint8Array();
  return nativeJoin([nativeFieldBytes(1, response), nativeFieldVarint(2, BigInt(wanted) * 2n), nativeFieldVarint(3, BigInt(used) * 2n)]);
}
function rpc(overrides: Partial<SimulationRpc> = {}): SimulationRpc {
  return {
    consensusGasLimit: async () => '3000000000',
    status: async () => ({ chainId: manifest.chainId, height: '3', time: new Date().toISOString(), catchingUp: false, version: 'test' }),
    abciQuery: async path => ({ data: encodeText(JSON.stringify(path === 'auth/gasprice' ? { gas: '1000', price: '1ugnot' } : { BaseAccount: { address: account, public_key: { '@type': key.typeUrl, value: key.value } } })), value: null, height: '0', raw: {} }),
    simulateEncodedTransaction: async encoded => result(Number(decodeNativeTransaction(bytesToBase64(encoded)).fee.gasWantedRaw)), ...overrides,
  };
}

describe('native simulation wire contract', () => {
  test('reads the pinned native consensus parameter field names and unbounded sentinel', async () => {
    for (const [wire, expected] of [['3000000000', '3000000000'], ['-1', null]]) {
      const fetcher = (async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)); expect(body.method).toBe('consensus_params');
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { consensus_params: { Block: { MaxGas: wire } } } }));
      }) as typeof fetch;
      expect(await new RpcClient(manifest.rpcUrl, fetcher).consensusGasLimit()).toBe(expected);
    }
  });
  test('decodes the actual pinned-node sdk.Result and native storage events', () => {
    expect(decodeSimulationResult(base64ToBytes(fixture.result))).toEqual(fixture.decoded);
    expect(fixture.decoded.success).toBe(true);
    expect(fixture.decoded.storageDepositRaw).toBe('8900');
    const tx = decodeNativeTransaction(fixture.transaction);
    const encoded = encodeSimulationTransaction({ messages: tx.messages, memo: tx.memo, gasWanted: Number(tx.fee.gasWantedRaw), gasFee: Number(tx.fee.gasFeeRaw), networkInfo: { chainId: manifest.chainId, rpcUrl: manifest.rpcUrl } }, key);
    expect(bytesToBase64(encoded)).toBe(fixture.transaction);
  });
  test('rejects code-bearing messages, mixed signers, unsafe budgets, malformed keys and oversized payloads', () => {
    const tx = request();
    expect(() => encodeSimulationTransaction({ ...tx, messages: [{ type: '/vm.m_run' } as never] }, key)).toThrow();
    const other = makeCall({ ...{ caller: 'g1ts7jplv6dfx4p02af03aeth8ck5d3zc2dzf0hw', packagePath: manifest.realms.router, functionName: 'ClaimProceeds', args: [] } });
    expect(() => encodeSimulationTransaction({ ...tx, messages: [call, other] }, key)).toThrow('single wallet');
    expect(() => encodeSimulationTransaction({ ...tx, gasWanted: Number.MAX_SAFE_INTEGER + 1 }, key)).toThrow();
    expect(() => encodeSimulationTransaction({ ...tx, memo: 'x'.repeat(257) }, key)).toThrow();
    const omittedCap = structuredClone(tx); omittedCap.messages[0].value.max_deposit = '';
    expect(() => encodeSimulationTransaction(omittedCap, key)).toThrow('positive storage allowance');
    expect(() => readNativePublicKey({ ...key, value: bytesToBase64(new Uint8Array(33)) })).toThrow();
  });
  test('rejects truncated, duplicate, negative, noncanonical and oversized native results', () => {
    for (const bytes of [new Uint8Array(), Uint8Array.from([0x0a, 5, 1]), nativeJoin([nativeFieldVarint(2, 1n), nativeFieldVarint(3, 2n)]),
      nativeJoin([result(100), nativeFieldVarint(2, 10n)]), Uint8Array.from([0x10, 0x80, 0]), new Uint8Array(1_048_577)]) {
      expect(() => decodeSimulationResult(bytes)).toThrow();
    }
    expect(decodeSimulationResult(result(100, 10, true)).success).toBe(false);
  });
  test('sums storage deposits and only transferable refunds with exact integers', () => {
    const event = (type: string, amount: string, withheld = false) => nativeFieldBytes(3, nativeJoin([nativeFieldText(1, type), nativeFieldBytes(2, nativeJoin([
      nativeFieldVarint(1, type.includes('Unlock') ? 19n : 20n), nativeFieldText(2, amount + 'ugnot'), nativeFieldText(3, manifest.realms.router),
      ...(withheld ? [nativeFieldVarint(4, 1n)] : []),
    ]))]));
    const encoded = nativeJoin([nativeFieldBytes(1, nativeJoin([event('/tm.StorageDepositEvent', '9007199254740993'), event('/tm.StorageUnlockEvent', '8'), event('/tm.StorageUnlockEvent', '7', true)])), nativeFieldVarint(2, 1000n), nativeFieldVarint(3, 10n)]);
    const parsed = decodeSimulationResult(encoded);
    expect(parsed.storageDepositRaw).toBe('9007199254740993');
    expect(parsed.storageRefundRaw).toBe('8');
  });
});

describe('pre-sign simulation policy', () => {
  test('uses real native bytes, current gas price, exact rounding, and a second pass with the reviewed budget', async () => {
    const calls: WalletTransactionRequest[] = [];
    const mock = rpc({ simulateEncodedTransaction: async encoded => {
      const decoded = decodeNativeTransaction(bytesToBase64(encoded));
      calls.push({ messages: decoded.messages, memo: decoded.memo, gasWanted: Number(decoded.fee.gasWantedRaw), gasFee: Number(decoded.fee.gasFeeRaw), networkInfo: request().networkInfo });
      return result(Number(decoded.fee.gasWantedRaw));
    } });
    const tx = request(), preview = await simulateNativeTransaction(mock, manifest, tx);
    expect(calls.length).toBe(2);
    expect(preview.request.memo).toBe(tx.memo);
    expect(preview.recommendedGasWantedRaw).toBe('135000');
    expect(preview.recommendedFeeRaw).toBe('135');
    expect(calls[1].gasFee).toBe(135);
    await verifySimulationBeforeSigning(mock, manifest, preview, preview.request);
    expect(calls.length).toBe(3);
  });
  test('bounds estimation by the selected action budget and fails closed when the current fee increases', async () => {
    expect(() => recommendedSimulationBudget('100000', { gasRaw: '1000', priceRaw: '1' }, { wanted: '134999', feeRaw: '10000' })).toThrow('budget');
    const preview = await simulateNativeTransaction(rpc(), manifest, request(), key);
    const higherPrice = rpc({ abciQuery: async () => ({ data: encodeText('{"gas":"1000","price":"2ugnot"}'), value: null, height: '0', raw: {} }) });
    await expect(verifySimulationBeforeSigning(higherPrice, manifest, preview, preview.request)).rejects.toThrow('gas price increased');
  });
  test('caps the probe at current consensus max-gas and rejects a final estimate above it', async () => {
    let probed = '';
    const preview = await simulateNativeTransaction(rpc({ consensusGasLimit: async () => '150000', simulateEncodedTransaction: async encoded => {
      const wanted = decodeNativeTransaction(bytesToBase64(encoded)).fee.gasWantedRaw; probed ||= wanted; return result(Number(wanted));
    } }), manifest, request(), key);
    expect(probed).toBe('150000');
    expect(preview.request.gasWanted).toBe(135000);
    await expect(simulateNativeTransaction(rpc({ consensusGasLimit: async () => '134999' }), manifest, request(), key)).rejects.toThrow('budget');
    await expect(verifySimulationBeforeSigning(rpc({ consensusGasLimit: async () => '100000' }), manifest, preview, preview.request)).rejects.toThrow('consensus gas limit changed');
  });
  test('narrows a single-call storage allowance before the exact final pass without changing the source request', async () => {
    const tx = request(); tx.messages[0].value.max_deposit = '100000000ugnot';
    const calls: ReturnType<typeof decodeNativeTransaction>[] = [];
    const preview = await simulateNativeTransaction(rpc({ simulateEncodedTransaction: async bytes => {
      const decoded = decodeNativeTransaction(bytesToBase64(bytes)); calls.push(decoded); return result(Number(decoded.fee.gasWantedRaw));
    } }), manifest, tx, key);
    expect(preview.recommendedStorageCapRaw).toBe('10000');
    expect(calls[0].messages[0].value.max_deposit).toBe('100000000ugnot');
    expect(calls[1].messages[0].value.max_deposit).toBe('10000ugnot');
    expect(tx.messages[0].value.max_deposit).toBe('100000000ugnot');
    expect(preview.request.messages[0].value.args).toEqual(tx.messages[0].value.args);
    const multi = await simulateNativeTransaction(rpc(), manifest, { ...tx, messages: [tx.messages[0], tx.messages[0]] }, key);
    expect(multi.recommendedStorageCapRaw).toBeNull();
    expect(multi.request.messages.every(message => message.value.max_deposit === '100000000ugnot')).toBe(true);
  });
  test('requires a public key for a fresh account and distinguishes unsupported/transport from execution failures', async () => {
    const fresh = rpc({ abciQuery: async () => ({ data: encodeText(JSON.stringify({ BaseAccount: { address: account, public_key: null } })), value: null, height: '0', raw: {} }) });
    try { await simulateNativeTransaction(fresh, manifest, request()); throw new Error('missing rejection'); } catch (error) { expect((error as SimulationError).kind).toBe('public_key_required'); }
    for (const [kind, error] of [['unsupported', new RpcError('simulation disabled', 'node')], ['transport', new RpcError('timeout', 'transport')]] as const) {
      try { await simulateNativeTransaction(rpc({ simulateEncodedTransaction: async () => { throw error; } }), manifest, request(), key); throw new Error('missing rejection'); }
      catch (error) { expect((error as SimulationError).kind).toBe(kind); }
    }
    const failed = await simulateNativeTransaction(rpc({ simulateEncodedTransaction: async () => result(100, 10, true) }), manifest, request(), key);
    expect(failed.result.success).toBe(false);
    await expect(assertSimulationMatches(manifest, failed, failed.request)).rejects.toThrow('minimum output');
  });
  test('binds caller, memo, args, send, storage cap, budget, endpoint and deployment and expires stale previews', async () => {
    const preview = await simulateNativeTransaction(rpc(), manifest, request(), key);
    for (const change of [
      (tx: WalletTransactionRequest) => { tx.memo = newSigningMemo(); },
      (tx: WalletTransactionRequest) => { tx.messages[0].value.args[0] = 'different'; },
      (tx: WalletTransactionRequest) => { tx.messages[0].value.send = '1ugnot'; },
      (tx: WalletTransactionRequest) => { tx.messages[0].value.max_deposit = '1ugnot'; },
      (tx: WalletTransactionRequest) => { tx.gasFee++; },
      (tx: WalletTransactionRequest) => { tx.networkInfo.rpcUrl = 'http://127.0.0.1:26658'; },
    ]) { const tx = structuredClone(preview.request); change(tx); await expect(assertSimulationMatches(manifest, preview, tx)).rejects.toThrow(); }
    await expect(assertSimulationMatches({ ...manifest, deploymentId: 'restarted' }, preview, preview.request)).rejects.toThrow();
    await expect(assertSimulationMatches(manifest, { ...preview, expiresAt: Date.now() - 1 }, preview.request)).rejects.toThrow('expired');
  });
  test('controller never opens Adena after failed or missing required simulation and preserves the reviewed memo and fee', async () => {
    let sent: WalletTransactionRequest | undefined;
    let included: ReturnType<typeof fixtureTransaction> | undefined;
    const mock = rpc();
    const store = new Map<string, string>();
    const controller = () => new TransactionController({ manifest, requireSimulation: true,
      storage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value); }, removeItem: key => { store.delete(key); } },
      wallet: { send: async value => { sent = value; included = fixtureTransaction(value); return { hash: included.hash, raw: {} as never }; } },
      rpc: { ...mock, verifyDeployment: async () => ({ status: await mock.status(), canSign: true, qevalJson: true, anchorVerified: true }),
        getBalance: async () => 2_000_000n, pollTransaction: async () => ({ hash: included!.hash, height: '4', success: true, gasUsedRaw: '100000', gasWantedRaw: '135000', events: [], raw: { tx: included!.tx } }) },
    });
    const tx = request();
    expect((await controller().submit({ account, label: 'Buy', messages: tx.messages, memo: tx.memo })).phase).toBe('failed');
    expect(sent).toBeUndefined();
    const preview = await simulateNativeTransaction(mock, manifest, tx, key);
    expect((await controller().submit({ account, label: 'Buy', messages: tx.messages, memo: tx.memo, simulation: preview })).phase).toBe('confirmed');
    expect(sent?.memo).toBe(tx.memo);
    expect(sent?.gasFee).toBe(135);
  });
});

describe('Adena fresh-account off-chain public key proof', () => {
  test('verifies domain, exact canonical document, address and low-S signature; rejects replay and altered proof', () => {
    // Public test vector, never a wallet key or a transaction signer.
    const secret = new Uint8Array(32); secret[31] = 1;
    const publicBytes = secp256k1.getPublicKey(secret);
    const address = addressOf(ripemd160(sha256(publicBytes)));
    const challenge = { signer: address, chainId: 'gaze-local', origin: 'https://gaze.example', purpose: SIMULATION_KEY_PURPOSE, data: 'Gaze simulation key proof nonce 123' };
    const signed = { chain_id: challenge.chainId, account_number: '0', sequence: '0', fee: { amount: [], gas: '0' },
      msgs: [{ type: 'sign/MsgSignData', value: { signer: challenge.signer, data: challenge.data, origin: challenge.origin, purpose: challenge.purpose } }], memo: '' };
    const pubKey: NativePublicKey = { typeUrl: '/tm.PubKeySecp256k1', value: bytesToBase64(publicBytes) };
    const proof = { signed, signature: { pubKey, signature: bytesToBase64(secp256k1.sign(sha256(new TextEncoder().encode(canonicalSignData(signed))), secret, { prehash: false, format: 'compact' })) } };
    expect(verifySimulationKeyProof(proof, challenge)).toEqual(pubKey);
    for (const field of ['data', 'origin', 'chainId', 'signer', 'purpose']) expect(() => verifySimulationKeyProof(proof, { ...challenge, [field]: 'changed' })).toThrow();
    expect(() => verifySimulationKeyProof({ ...proof, signed: { ...signed, sequence: '1' } }, challenge)).toThrow();
    expect(() => verifySimulationKeyProof({ ...proof, signature: { ...proof.signature, signature: bytesToBase64(new Uint8Array(64)) } }, challenge)).toThrow();
    const highS = base64ToBytes(proof.signature.signature);
    const order = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');
    const s = BigInt('0x' + Array.from(highS.slice(32), byte => byte.toString(16).padStart(2, '0')).join(''));
    highS.set(Uint8Array.from((order - s).toString(16).padStart(64, '0').match(/.{2}/g)!, value => Number.parseInt(value, 16)), 32);
    expect(() => verifySimulationKeyProof({ ...proof, signature: { ...proof.signature, signature: bytesToBase64(highS) } }, challenge)).toThrow();
    expect(() => verifySimulationKeyProof({ ...proof, signature: { ...proof.signature, pubKey: key } }, challenge)).toThrow();
  });
});

function addressOf(bytes: Uint8Array): string {
  const alphabet = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'; const words: number[] = [];
  let accumulator = 0, bits = 0;
  for (const byte of bytes) { accumulator = ((accumulator << 8) | byte) & 0xffff; bits += 8; while (bits >= 5) { bits -= 5; words.push((accumulator >>> bits) & 31); } }
  const values = [3, 0, 7, ...words, 0, 0, 0, 0, 0, 0];
  let check = 1; const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  for (const value of values) { const top = check >>> 25; check = ((check & 0x1ffffff) << 5) ^ value; for (let index = 0; index < 5; index++) if ((top >>> index) & 1) check ^= generators[index]; }
  check ^= 1; for (let index = 0; index < 6; index++) words.push((check >>> (5 * (5 - index))) & 31);
  return 'g1' + words.map(word => alphabet[word]).join('');
}
