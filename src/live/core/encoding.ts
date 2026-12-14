export function record(value: unknown, label = 'Response'): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let output = '';
  for (const byte of bytes) output += String.fromCharCode(byte);
  return btoa(output);
}

export function base64ToBytes(value: string): Uint8Array {
  if (value.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error('Invalid base64 encoding.');
  }
  const decoded = Uint8Array.from(atob(value), char => char.charCodeAt(0));
  if (bytesToBase64(decoded) !== value) throw new Error('Noncanonical base64 encoding.');
  return decoded;
}

export function decodeText(value: string): string {
  return new TextDecoder('utf-8', { fatal: true }).decode(base64ToBytes(value));
}

export function encodeText(value: string): string {
  return bytesToBase64(new TextEncoder().encode(value));
}

/** Adena may return a base64 hash; the application stores one uppercase hex form. */
export function normalizeTxHash(value: string): string {
  const hex = value.startsWith('0x') ? value.slice(2) : value;
  if (/^[a-fA-F0-9]{64}$/.test(hex)) return hex.toUpperCase();
  const bytes = base64ToBytes(value);
  if (bytes.length !== 32) throw new Error('Transaction hash must contain exactly 32 bytes.');
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function txHashToBase64(value: string): string {
  const hex = normalizeTxHash(value);
  return bytesToBase64(Uint8Array.from(hex.match(/.{2}/g)!, byte => parseInt(byte, 16)));
}

/** String literals passed to qeval are quoted, never interpolated as executable expressions. */
export function gnoString(value: string): string {
  return JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export function assertGnoAddress(value: string): string {
  const alphabet = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  if (!/^g1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{38}$/.test(value)) throw new Error('Enter a valid Gno address.');
  const words = [...value.slice(2)].map(char => alphabet.indexOf(char));
  const values = [3, 0, 7, ...words]; // HRP expansion for "g".
  let check = 1;
  const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  for (const word of values) {
    const top = check >>> 25;
    check = ((check & 0x1ffffff) << 5) ^ word;
    for (let index = 0; index < generators.length; index++) {
      if ((top >>> index) & 1) check ^= generators[index];
    }
  }
  if (check !== 1) throw new Error('Gno address checksum is invalid.');
  return value;
}

export function assertRealmPath(value: string): string {
  if (!/^gno\.land\/r\/[a-zA-Z0-9_/-]+$/.test(value) || value.includes('//') || value.endsWith('/')) {
    throw new Error('Invalid Gno realm path.');
  }
  return value;
}
