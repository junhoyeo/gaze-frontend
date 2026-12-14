import { int64Amount } from './amounts';
import { base64ToBytes, normalizeTxHash, record } from './encoding';
import { makeCall, type MsgCall, type WalletTransactionRequest } from './messages';
import type { TransactionResult } from './rpc';

export interface NativeTransaction {
  messages: MsgCall[];
  memo: string;
  fee: { gasWantedRaw: string; gasFeeRaw: string };
}

/** Amino public-key value, without the protobuf wrapper. No secret material. */
export interface NativePublicKey { typeUrl: '/tm.PubKeySecp256k1' | '/tm.PubKeyEd25519'; value: string }

export function readNativePublicKey(value: unknown): NativePublicKey {
  const key = record(value, 'Wallet public key');
  const typeUrl = key.typeUrl ?? key['@type'];
  if ((typeUrl !== '/tm.PubKeySecp256k1' && typeUrl !== '/tm.PubKeyEd25519') || typeof key.value !== 'string' || key.value.length > 48) {
    throw new Error('Unsupported wallet public key.');
  }
  const bytes = base64ToBytes(key.value);
  if (typeUrl === '/tm.PubKeySecp256k1' ? bytes.length !== 33 || (bytes[0] !== 2 && bytes[0] !== 3) : bytes.length !== 32) {
    throw new Error('Invalid wallet public-key length or encoding.');
  }
  return { typeUrl, value: key.value };
}

/**
 * The pinned Gno native MsgCall simulation skips cryptographic verification,
 * but still requires one Signature and a matching account public key. The
 * 64-byte placeholder preserves the size charged by the real signature.
 * Never broadcast these unsigned bytes. Code-bearing messages are unsupported.
 */
export function encodeSimulationTransaction(request: WalletTransactionRequest, publicKey: NativePublicKey | null = null): Uint8Array {
  if (!Array.isArray(request.messages) || request.messages.length < 1 || request.messages.length > 16) throw new Error('Simulation requires 1–16 native MsgCall messages.');
  if (!Number.isSafeInteger(request.gasWanted) || request.gasWanted <= 0 || !Number.isSafeInteger(request.gasFee) || request.gasFee < 0) throw new Error('Simulation gas values must be exact safe integers.');
  const calls = request.messages.map(readNativeCall);
  if (new Set(calls.map(call => call.value.caller)).size !== 1) throw new Error('Simulation supports a single wallet signer.');
  // Empty native MaxDeposit selects the runtime's DefaultDeposit; 0ugnot is an
  // invalid Coins value. Neither can represent an explicit zero allowance.
  if (calls.some(call => nativeCoins(call.value.max_deposit) === '0')) throw new Error('Native simulation requires an explicit positive storage allowance. A zero or omitted allowance cannot enforce a zero storage charge on this runtime.');
  const memo = new TextEncoder().encode(request.memo ?? '');
  if (memo.length > 256) throw new Error('Simulation memo exceeds 256 bytes.');
  const messages = calls.map(({ value: call }) => nativeFieldBytes(1, nativeJoin([
    nativeFieldText(1, '/vm.m_call'), nativeFieldBytes(2, nativeJoin([
      nativeFieldText(1, call.caller), ...(call.send ? [nativeFieldText(2, call.send)] : []),
      nativeFieldText(3, call.max_deposit), nativeFieldText(4, call.pkg_path), nativeFieldText(5, call.func),
      ...call.args.map(arg => nativeFieldText(6, arg)),
    ])),
  ])));
  const key = publicKey ? readNativePublicKey(publicKey) : null;
  const signature = nativeJoin([
    ...(key ? [nativeFieldBytes(1, nativeJoin([nativeFieldText(1, key.typeUrl), nativeFieldBytes(2, nativeFieldBytes(1, base64ToBytes(key.value)))]))] : []),
    nativeFieldBytes(2, new Uint8Array(64)),
  ]);
  const result = nativeJoin([...messages,
    nativeFieldBytes(2, nativeJoin([nativeFieldVarint(1, BigInt(request.gasWanted) * 2n), nativeFieldText(2, `${request.gasFee}ugnot`)])),
    nativeFieldBytes(3, signature), ...(memo.length ? [nativeFieldBytes(4, memo)] : []),
  ]);
  if (result.length > 256_000) throw new Error('Native simulation transaction exceeds 256 KB.');
  return result;
}

export function nativeJoin(parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  if (size > 1_048_576) throw new Error('Native encoding exceeds the supported bound.');
  const output = new Uint8Array(size); let offset = 0;
  for (const part of parts) { output.set(part, offset); offset += part.length; }
  return output;
}
function varint(value: bigint): Uint8Array {
  if (value < 0n || value > 0xffff_ffff_ffff_ffffn) throw new Error('Native varint is out of range.');
  const output: number[] = [];
  do { const byte = Number(value & 127n); value >>= 7n; output.push(byte | (value ? 128 : 0)); } while (value);
  return Uint8Array.from(output);
}
export function nativeFieldVarint(tag: number, value: bigint): Uint8Array { return nativeJoin([varint(BigInt(tag * 8)), varint(value)]); }
export function nativeFieldBytes(tag: number, value: Uint8Array): Uint8Array { return nativeJoin([varint(BigInt(tag * 8 + 2)), varint(BigInt(value.length)), value]); }
export function nativeFieldText(tag: number, value: string): Uint8Array { return nativeFieldBytes(tag, new TextEncoder().encode(value)); }

/**
 * Narrow std.Tx / Any / vm.m_call decoder for the calls this application emits.
 * Field numbers follow the pinned Gno std.proto and vm.proto. Unsupported
 * message types fail closed; this is not a general Gno transaction decoder.
 */
export function decodeNativeTransaction(encoded: string): NativeTransaction {
  if (typeof encoded !== 'string' || !encoded || encoded.length > 350_000) throw new Error('Native transaction bytes are missing or exceed the supported size.');
  const tx = fields(base64ToBytes(encoded), [1, 2, 3, 4], [1, 3], 36);
  for (const values of tx.values()) for (const field of values) bytes(field);
  const messages = (tx.get(1) ?? []).map(field => {
    const any = fields(bytes(field), [1, 2], [], 2);
    if (string(any, 1) !== '/vm.m_call') throw new Error('Only native MsgCall transactions can be matched to this signing attempt.');
    const call = fields(bytes(single(any, 2)), [1, 2, 3, 4, 5, 6], [6], 69);
    return readNativeCall({ type: '/vm.m_call', value: {
      caller: string(call, 1), send: string(call, 2), max_deposit: string(call, 3),
      pkg_path: string(call, 4), func: string(call, 5), args: (call.get(6) ?? []).map(value => utf8(bytes(value))),
    } });
  });
  if (messages.length < 1 || messages.length > 16) throw new Error('Expected 1–16 native calls in the included transaction.');
  const fee = fields(bytes(single(tx, 2)), [1, 2], [], 2);
  const wanted = fee.get(1)?.[0];
  if (wanted && typeof wanted.value !== 'bigint') throw new Error('Invalid native gas limit encoding.');
  const zigzag = (wanted?.value as bigint | undefined) ?? 0n;
  const gasWanted = (zigzag >> 1n) ^ -(zigzag & 1n);
  return { messages, memo: string(tx, 4), fee: {
    gasWantedRaw: int64Amount(gasWanted, true), gasFeeRaw: nativeCoins(string(fee, 2)),
  } };
}

/** Verify a manually supplied hash against both its bytes and the saved request. */
export async function assertNativeTransactionMatches(execution: TransactionResult, expected: { messages: MsgCall[]; memo: string }): Promise<void> {
  const raw = record(execution.raw, 'Included transaction');
  if (typeof raw.tx !== 'string') throw new Error('The node did not return the transaction bytes needed to match this signing attempt.');
  const decoded = decodeNativeTransaction(raw.tx);
  const payload = base64ToBytes(raw.tx);
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(payload).buffer);
  const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
  if (hash !== normalizeTxHash(execution.hash)) throw new Error('Included transaction bytes do not match the supplied hash.');
  if (decoded.memo !== expected.memo) throw new Error('This transaction has a different signing-attempt memo. Check the hash in Adena.');
  if (JSON.stringify(decoded.messages) !== JSON.stringify(expected.messages.map(readNativeCall))) {
    throw new Error('This transaction contains different native calls from the reviewed signing attempt.');
  }
  // Adena may recalculate its fee during approval. It is decoded for reporting,
  // but is not compared to the application's configured fee estimate.
}

export function readNativeCall(value: unknown): MsgCall {
  const message = record(value, 'Native message');
  const call = record(message.value, 'Native call');
  if (message.type !== '/vm.m_call' || typeof call.caller !== 'string' || typeof call.send !== 'string'
    || typeof call.max_deposit !== 'string' || typeof call.pkg_path !== 'string' || typeof call.func !== 'string'
    || !Array.isArray(call.args) || call.args.length > 64 || !call.args.every(arg => typeof arg === 'string' && arg.length <= 16_384)) {
    throw new Error('Invalid saved native MsgCall.');
  }
  return makeCall({ caller: call.caller, packagePath: call.pkg_path, functionName: call.func, args: call.args as string[],
    sendRaw: nativeCoins(call.send), maxDepositRaw: nativeCoins(call.max_deposit) });
}

type Field = { value: Uint8Array | bigint };
function fields(input: Uint8Array, allowed: number[], repeated: number[], limit: number): Map<number, Field[]> {
  const output = new Map<number, Field[]>();
  let offset = 0, count = 0;
  const varint = (): bigint => {
    let result = 0n;
    for (let index = 0; index < 10; index++) {
      const byte = input[offset++];
      if (byte === undefined || (index === 9 && byte > 1)) throw new Error('Truncated or overflowing native transaction varint.');
      result |= BigInt(byte & 127) << BigInt(index * 7);
      if ((byte & 128) === 0) {
        if (index > 0 && byte === 0) throw new Error('Noncanonical native transaction varint.');
        return result;
      }
    }
    throw new Error('Invalid native transaction varint.');
  };
  while (offset < input.length) {
    if (++count > limit) throw new Error('Native transaction has too many fields.');
    const key = varint(), tag = Number(key >> 3n), wire = Number(key & 7n);
    if (key > 0xffff_ffffn || !allowed.includes(tag) || (output.has(tag) && !repeated.includes(tag))) throw new Error('Unsupported or duplicate native transaction field.');
    let value: Uint8Array | bigint;
    if (wire === 0) value = varint();
    else if (wire === 2) {
      const size = varint();
      if (size > BigInt(input.length - offset)) throw new Error('Truncated native transaction field.');
      value = input.slice(offset, offset + Number(size)); offset += Number(size);
    } else throw new Error('Unsupported native transaction wire type.');
    output.set(tag, [...(output.get(tag) ?? []), { value }]);
  }
  return output;
}
function single(input: Map<number, Field[]>, tag: number): Field {
  const values = input.get(tag);
  if (values?.length !== 1) throw new Error('Native transaction omitted a required field.');
  return values[0]!;
}
function bytes(field: Field): Uint8Array {
  if (!(field.value instanceof Uint8Array)) throw new Error('Invalid native transaction field type.');
  return field.value;
}
function string(input: Map<number, Field[]>, tag: number): string { return input.has(tag) ? utf8(bytes(single(input, tag))) : ''; }
function utf8(value: Uint8Array): string { return new TextDecoder('utf-8', { fatal: true }).decode(value); }
function nativeCoins(value: string): string {
  if (value === '') return '0';
  const match = /^(0|[1-9]\d*)ugnot$/.exec(value);
  if (!match) throw new Error('Unsupported native transaction coin string.');
  return int64Amount(match[1], true);
}

/** Shared bounded protobuf readers for the pinned sdk.Result wire schema. */
export { fields as decodeNativeFields, bytes as nativeBytes, single as nativeSingle, string as nativeString };
