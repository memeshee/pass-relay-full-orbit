export const DECIMALS = 7;
export const UNIT = 10_000_000n;
export const MAX_AMOUNT_ATOMIC = 2_000n * UNIT;

/** Parse a plain non-negative decimal with at most seven fractional digits. No silent rounding. */
export function parseAmount(input: string): bigint {
  if (typeof input !== 'string') throw new Error('Enter a plain amount.');
  if (!/^(0|[1-9][0-9]{0,3})(\.[0-9]{1,7})?$/.test(input)) {
    throw new Error('Use a plain amount like 60 or 60.5 with at most 7 decimal places.');
  }
  const [whole = '0', frac = ''] = input.split('.');
  const value = BigInt(whole) * UNIT + BigInt(frac.padEnd(DECIMALS, '0'));
  if (value > MAX_AMOUNT_ATOMIC) throw new Error('Amount must not exceed 2,000 test XLM.');
  return value;
}

/** Format atomic units as a plain decimal without grouping separators or unnecessary zeros. */
export function formatAmount(atomic: bigint): string {
  if (atomic < 0n) return `−${formatAmount(-atomic)}`;
  const whole = atomic / UNIT;
  const frac = (atomic % UNIT).toString().padStart(DECIMALS, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}

export function parseAtomic(value: unknown, field: string): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'string' && /^(0|[1-9][0-9]{0,15})$/.test(value)) return BigInt(value);
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  throw new Error(`${field} must be a non-negative integer amount.`);
}
