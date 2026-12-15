/** Raw Gno coins and outcome shares never pass through a JS floating-point value. */
export const DISPLAY_DECIMALS = 6;
export const DISPLAY_SCALE = 1_000_000n;
export const INT64_MAX = 9_223_372_036_854_775_807n;
export const UINT256_MAX = (1n << 256n) - 1n;

export function rawAmount(value: string | bigint, label = 'Amount'): bigint {
  if (typeof value === 'bigint') {
    if (value < 0n) throw new Error(`${label} cannot be negative.`);
    return value;
  }
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)) {
    throw new Error(`${label} must be a canonical nonnegative integer string.`);
  }
  return BigInt(value);
}

export function int64Amount(value: string | bigint, allowZero = false): string {
  const amount = rawAmount(value);
  if ((!allowZero && amount === 0n) || amount > INT64_MAX) {
    throw new Error(`Amount must be ${allowZero ? 'nonnegative' : 'positive'} and fit the contract's int64 ABI.`);
  }
  return amount.toString();
}

export function uint256Amount(value: string | bigint, allowZero = true): string {
  const amount = rawAmount(value);
  if ((!allowZero && amount === 0n) || amount > UINT256_MAX) throw new Error('Amount is outside uint256 range.');
  return amount.toString();
}

export function parseUnits(value: string, decimals = DISPLAY_DECIMALS): bigint {
  validateDecimals(decimals);
  const input = value.trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(input)) throw new Error('Enter a nonnegative decimal amount.');
  const [whole = '0', fraction = ''] = input.split('.');
  if (fraction.length > decimals) throw new Error(`Use at most ${decimals} decimal places.`);
  return BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0') || '0');
}

export function formatUnits(value: bigint | string, decimals = DISPLAY_DECIMALS): string {
  validateDecimals(decimals);
  const raw = typeof value === 'bigint' ? value : rawAmount(value);
  const negative = raw < 0n;
  const amount = negative ? -raw : raw;
  const scale = 10n ** BigInt(decimals);
  const fraction = (amount % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${amount / scale}${fraction ? `.${fraction}` : ''}`;
}

export function coin(value: string | bigint): string {
  return `${int64Amount(value, true)}ugnot`;
}

/** Adena's gas fields are numbers. Convert only after an explicit safe-integer bound. */
export function safeGasInteger(value: string, label: string): number {
  const raw = rawAmount(value, label);
  if (raw > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`${label} exceeds Adena's safe integer range.`);
  return Number(raw);
}

function validateDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw new Error('Unsupported display scale.');
}
