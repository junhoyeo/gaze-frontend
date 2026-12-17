import { assertGnoAddress, base64ToBytes, normalizeTxHash, record } from '../core/encoding';
import { parseBankBalance } from '../core/rpc';
import type { DeploymentManifest } from '../core/manifest';
import type { HistoryAction, HistoryTransaction, IndexedCall } from './types';

export interface WireTransaction {
  calls: IndexedCall[];
  memo: string;
  feeRaw: string | null;
  gasWantedRaw: string;
}
type Field = { wire: number; value: Uint8Array | bigint };

/** Read std.Tx without assuming every block message is an application MsgCall. */
export function decodeHistoryTx(encoded: string): WireTransaction {
  if (encoded.length > 16_000_000) throw new Error('Native transaction exceeds history byte limit.');
  const tx = fields(base64ToBytes(encoded), 2_000);
  for (const n of tx.keys()) if (![1, 2, 3, 4].includes(n)) throw new Error('Unsupported native transaction envelope.');
  const fee = fields(bytes(single(tx, 2)), 10);
  const gas = fee.get(1)?.[0]?.value ?? 0n;
  if (typeof gas !== 'bigint') throw new Error('Invalid signed transaction gas.');
  const wanted = (gas >> 1n) ^ -(gas & 1n);
  if (wanted < 0n) throw new Error('Negative signed transaction gas.');
  const feeCoins = string(fee, 2);
  const calls = (tx.get(1) ?? []).map(field => {
    const any = fields(bytes(field), 8), type = string(any, 1);
    const value = fields(bytes(single(any, 2)), 1_000);
    if (type === '/vm.m_call') return {
      type, caller: address(string(value, 1)), sendRaw: parseBankBalance(string(value, 2)).toString(),
      packagePath: string(value, 4), functionName: string(value, 5), args: (value.get(6) ?? []).map(x => utf8(bytes(x))),
    };
    if (type === '/vm.m_run') return { type, caller: address(string(value, 1)), sendRaw: parseBankBalance(string(value, 2)).toString() };
    if (type === '/vm.m_addpkg') return { type, caller: address(string(value, 1)), sendRaw: parseBankBalance(string(value, 3)).toString() };
    if (type === '/bank.MsgSend') return { type, caller: address(string(value, 1)), args: [address(string(value, 2)), string(value, 3)] };
    // Unknown messages remain visible. Never infer a signer or trading basis from them.
    return { type };
  });
  if (!calls.length || calls.length > 1_000) throw new Error('Invalid native message count.');
  return { calls, memo: string(tx, 4), feeRaw: /^(0|[1-9]\d*)ugnot$/.test(feeCoins) || feeCoins === '' ? ugnot(feeCoins).toString() : null, gasWantedRaw: wanted.toString() };
}

export interface DecodedBlock {
  height: string;
  hash: string;
  previousHash: string | null;
  timestamp: string;
  encodedTransactions: string[];
  results: unknown[];
}
export function decodeHistoryBlock(blockValue: unknown, resultValue: unknown, chainId: string, expectedHeight: bigint): DecodedBlock {
  const outer = record(blockValue, 'Block'), block = record(outer.block, 'Block data'), meta = record(outer.block_meta, 'Block meta');
  const header = record(block.header, 'Block header'), data = record(block.data, 'Block transactions');
  const height = raw(header.height);
  if (BigInt(height) !== expectedHeight || header.chain_id !== chainId) throw new Error('History block identity mismatch.');
  if (typeof header.time !== 'string' || !Number.isFinite(Date.parse(header.time))) throw new Error('Invalid block time.');
  const blockId = record(meta.block_id, 'Block ID');
  const digest = normalizeTxHash(String(blockId.hash));
  let previousHash: string | null = null;
  if (header.last_block_id) {
    const previous = record(header.last_block_id, 'Previous block ID');
    if (typeof previous.hash === 'string' && previous.hash) previousHash = normalizeTxHash(previous.hash);
  }
  const encodedTransactions = data.txs ?? [];
  if (!Array.isArray(encodedTransactions) || encodedTransactions.length > 100_000 || !encodedTransactions.every(x => typeof x === 'string')) throw new Error('Invalid block transactions.');
  const result = record(resultValue, 'Block results');
  if (raw(result.height) !== height) throw new Error('Block results height mismatch.');
  const results = record(result.results, 'ABCI block results').deliver_tx ?? [];
  if (!Array.isArray(results) || results.length !== encodedTransactions.length) throw new Error('Block transaction/result count mismatch.');
  return { height, hash: digest, previousHash, timestamp: header.time, encodedTransactions, results };
}

export async function decodeIndexedTransaction(encoded: string, resultValue: unknown, block: Pick<DecodedBlock, 'height' | 'timestamp'>, index: number, manifest: DeploymentManifest): Promise<HistoryTransaction> {
  const native = decodeHistoryTx(encoded), hash = await transactionHash(encoded);
  const delivery = record(resultValue, 'Included transaction result');
  const base = record(delivery.ResponseBase, 'Execution response');
  if (!Object.hasOwn(base, 'Error')) throw new Error('Execution result omitted its error field.');
  const success = base.Error === null;
  const error = success ? null : typeof base.Log === 'string' && base.Log ? base.Log : JSON.stringify(base.Error);
  let events: unknown = base.Events ?? [];
  if (typeof events === 'string') events = JSON.parse(events);
  if (!Array.isArray(events) || events.length > 100_000) throw new Error('Invalid execution events.');
  const trusted = new Set(Object.values(manifest.realms)); trusted.add(manifest.realms.amm ?? manifest.realms.pamm.replace(/\/pamm$/, '/amm'));
  const actions: HistoryAction[] = [];
  let storageDeposit = 0n, storageRefund = 0n;
  for (const event of events) {
    const e = record(event, 'Execution event');
    if (success && e['@type'] === '/tm.StorageDepositEvent') storageDeposit += ugnot(String(e.fee_delta ?? ''));
    if (success && e['@type'] === '/tm.StorageUnlockEvent' && e.refund_withheld !== true) storageRefund += ugnot(String(e.fee_refund ?? ''));
    if (!success || e['@type'] !== '/tm.Event' || typeof e.pkg_path !== 'string' || !trusted.has(e.pkg_path)) continue;
    if (typeof e.type !== 'string' || !Array.isArray(e.attrs)) throw new Error('Malformed trusted Gno event.');
    const attributes: Record<string, string> = {};
    for (const a of e.attrs) {
      const attr = record(a, 'Event attribute');
      if (typeof attr.key !== 'string' || typeof attr.value !== 'string' || Object.hasOwn(attributes, attr.key)) throw new Error('Malformed or duplicate event attribute.');
      attributes[attr.key] = attr.value;
    }
    if (e.pkg_path === manifest.realms.pmrouter && ['OrderPlaced', 'OrderFilled', 'OrderCancelled', 'ProceedsClaimed'].includes(e.type)
      && !/^[a-f0-9]{64}$/.test(attributes.marketId ?? '')) throw new Error('Individual order event lacks market identity.');
    actions.push({ packagePath: e.pkg_path, type: e.type, attributes });
  }
  const callers = [...new Set(native.calls.flatMap(x => x.caller ? [x.caller] : []))];
  const accounts = new Set(callers), marketIds = new Set<string>();
  for (const action of actions) {
    for (const [key, value] of Object.entries(action.attributes)) {
      if (['user', 'account', 'caller', 'taker', 'owner', 'creator', 'recipient', 'to', 'from', 'sender', 'receiver'].includes(key) && isAddress(value)) accounts.add(value);
      if (key === 'marketId' && /^[a-f0-9]{64}$/.test(value)) marketIds.add(value);
    }
    if (action.type === 'TradeReceipt' && action.packagePath === manifest.realms.router) {
      const receipt = record(JSON.parse(action.attributes.receipt ?? ''), 'Trade receipt');
      if (typeof receipt.marketId === 'string' && /^[a-f0-9]{64}$/.test(receipt.marketId)) marketIds.add(receipt.marketId);
      for (const key of ['account', 'recipient']) if (typeof receipt[key] === 'string' && isAddress(receipt[key])) accounts.add(receipt[key]);
    }
  }
  // Include direct native transfer recipients even before they become a market holder.
  for (const call of native.calls) if (call.type === '/bank.MsgSend' && call.args?.[0]) accounts.add(call.args[0]);
  return { hash, height: block.height, index, timestamp: block.timestamp, success, error, callers, accounts: [...accounts], marketIds: [...marketIds], calls: native.calls, actions, memo: native.memo,
    gasFeeRaw: native.feeRaw, storageDepositRaw: storageDeposit.toString(), storageRefundRaw: storageRefund.toString(), txBytes: encoded };
}

export async function transactionHash(encoded: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(base64ToBytes(encoded)).buffer);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** Gno derives realm addresses from SHA-256("pkgPath:" + path) truncated to 20 bytes. */
export async function realmAddress(path: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('pkgPath:' + path)));
  const bytes = digest.slice(0, 20), words: number[] = [];
  let bits = 0, buffer = 0;
  for (const byte of bytes) { buffer = (buffer << 8) | byte; bits += 8; while (bits >= 5) { bits -= 5; words.push((buffer >> bits) & 31); } }
  if (bits) words.push((buffer << (5 - bits)) & 31);
  const alphabet = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let check = 1;
  for (const value of [3, 0, 7, ...words, 0, 0, 0, 0, 0, 0]) { const top = check >>> 25; check = ((check & 0x1ffffff) << 5) ^ value; for (let i = 0; i < 5; i++) if ((top >>> i) & 1) check ^= generators[i]!; }
  check ^= 1;
  for (let i = 0; i < 6; i++) words.push((check >>> (5 * (5 - i))) & 31);
  return assertGnoAddress('g1' + words.map(x => alphabet[x]).join(''));
}

export function raw(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value !== 'string' || value.length > 78 || !/^(0|[1-9]\d*)$/.test(value)) throw new Error('Expected a canonical raw integer.');
  return value;
}
export function ugnot(value: string): bigint {
  if (value === '') return 0n;
  if (!/^(0|[1-9]\d*)ugnot$/.test(value)) throw new Error('Expected canonical ugnot coins.');
  const amount = BigInt(value.slice(0, -5));
  if (amount > 9223372036854775807n) throw new Error('Native coin amount exceeds int64.');
  return amount;
}
export function isAddress(value: string): boolean { try { assertGnoAddress(value); return true; } catch { return false; } }
function address(value: string): string { return assertGnoAddress(value); }

function fields(input: Uint8Array, limit: number): Map<number, Field[]> {
  const out = new Map<number, Field[]>(); let offset = 0, count = 0;
  const varint = () => {
    let value = 0n;
    for (let i = 0; i < 10; i++) { const byte = input[offset++]; if (byte === undefined || (i === 9 && byte > 1)) throw new Error('Truncated or overflowing native varint.'); value |= BigInt(byte & 127) << BigInt(i * 7); if (!(byte & 128)) { if (i > 0 && byte === 0) throw new Error('Noncanonical native varint.'); return value; } }
    throw new Error('Invalid native varint.');
  };
  while (offset < input.length) {
    if (++count > limit) throw new Error('Native field limit exceeded.');
    const key = varint(), tag = Number(key >> 3n), wire = Number(key & 7n); if (tag <= 0 || key > 0xffff_ffffn) throw new Error('Invalid native field.');
    let value: Uint8Array | bigint;
    if (wire === 0) value = varint();
    else if (wire === 2) { const size = varint(); if (size > BigInt(input.length - offset)) throw new Error('Truncated native bytes.'); value = input.slice(offset, offset + Number(size)); offset += Number(size); }
    else if (wire === 1 || wire === 5) { const size = wire === 1 ? 8 : 4; if (offset + size > input.length) throw new Error('Truncated fixed field.'); value = input.slice(offset, offset + size); offset += size; }
    else throw new Error('Unsupported native wire type.');
    out.set(tag, [...(out.get(tag) ?? []), { wire, value }]);
  }
  return out;
}
function single(fields: Map<number, Field[]>, tag: number): Field { const f = fields.get(tag); if (f?.length !== 1) throw new Error('Missing or duplicated native field.'); return f[0]!; }
function bytes(f: Field): Uint8Array { if (f.wire !== 2 || !(f.value instanceof Uint8Array)) throw new Error('Invalid native byte field.'); return f.value; }
function string(fields: Map<number, Field[]>, tag: number): string { return fields.has(tag) ? utf8(bytes(single(fields, tag))) : ''; }
function utf8(bytes: Uint8Array): string { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
