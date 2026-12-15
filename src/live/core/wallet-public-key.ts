import { secp256k1 } from '@noble/curves/secp256k1.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { assertGnoAddress, base64ToBytes, record } from './encoding';
import { readNativePublicKey, type NativePublicKey } from './native-transaction';

export const SIMULATION_KEY_PURPOSE = 'Gaze/SimulationPublicKey';
export interface SimulationKeyChallenge { chainId: string; signer: string; origin: string; purpose: string; data: string }

/** Verify address derivation locally, before trusting either wallet or RPC key metadata. */
export function assertPublicKeyAddress(key: NativePublicKey, address: string): void {
  const publicKey = readNativePublicKey(key);
  assertGnoAddress(address);
  const hash = sha256(base64ToBytes(publicKey.value));
  const expected = publicKey.typeUrl === '/tm.PubKeySecp256k1' ? ripemd160(hash) : hash.slice(0, 20);
  const alphabet = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const words = Array.from(address.slice(2, -6), value => alphabet.indexOf(value));
  let accumulator = 0, bits = 0;
  const actual: number[] = [];
  for (const word of words) {
    accumulator = ((accumulator << 5) | word) & 0xffff; bits += 5;
    if (bits >= 8) { bits -= 8; actual.push((accumulator >>> bits) & 255); }
  }
  if (actual.length !== expected.length || actual.some((value, index) => value !== expected[index])) throw new Error('The public key does not belong to the connected wallet address.');
}

/** Canonical ADR-036-style Gno proof, verified against Adena 1.24.0's native schema. */
export function verifySimulationKeyProof(value: unknown, expected: SimulationKeyChallenge): NativePublicKey {
  const proof = record(value, 'Adena off-chain proof');
  const signed = record(proof.signed, 'Signed document');
  const signature = record(proof.signature, 'Proof signature');
  const key = readNativePublicKey(signature.pubKey);
  if (key.typeUrl !== '/tm.PubKeySecp256k1' || typeof signature.signature !== 'string' || signature.signature.length > 88) throw new Error('Unsupported Adena off-chain signature.');
  const document = {
    chain_id: expected.chainId, account_number: '0', sequence: '0', fee: { amount: [], gas: '0' },
    msgs: [{ type: 'sign/MsgSignData', value: { signer: expected.signer, data: expected.data, origin: expected.origin, purpose: expected.purpose } }], memo: '',
  };
  const canonical = canonicalSignData(document);
  if (canonicalSignData(signed) !== canonical) throw new Error('The signed message differs from the reviewed chain, origin, account, purpose, or nonce. Update Adena if it does not support domain-bound SignArbitrary.');
  assertPublicKeyAddress(key, expected.signer);
  const bytes = base64ToBytes(signature.signature);
  if (bytes.length !== 64 || !secp256k1.verify(bytes, sha256(new TextEncoder().encode(canonical)), base64ToBytes(key.value), { prehash: false, lowS: true, format: 'compact' })) {
    throw new Error('Adena returned an invalid off-chain signature.');
  }
  return key;
}

export function canonicalSignData(value: unknown): string {
  const serialized = JSON.stringify(value);
  if (serialized === undefined || serialized.length > 16_384) throw new Error('Off-chain proof exceeds its size limit.');
  const sort = (item: unknown, depth = 0): unknown => {
    if (depth > 12) throw new Error('Off-chain proof exceeds its nesting limit.');
    if (Array.isArray(item)) return item.map(value => sort(value, depth + 1));
    if (item && typeof item === 'object') return Object.fromEntries(Object.keys(item).sort().map(key => [key, sort((item as Record<string, unknown>)[key], depth + 1)]));
    return item;
  };
  return JSON.stringify(sort(value)).replace(/[<>&]/g, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
