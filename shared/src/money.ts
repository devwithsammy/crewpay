/**
 * Money is handled as decimal strings at the edges and as BigInt "stroops" (1e-7, the
 * smallest unit on Stellar) for arithmetic. Floats never touch a payment amount.
 */
const SCALE = 7;
const UNIT = 10n ** BigInt(SCALE);
/** Largest amount a Stellar operation can carry (int64 stroops). */
export const MAX_STROOPS = 9223372036854775807n;

const DECIMAL = /^(\d{1,12})(?:\.(\d{1,7}))?$/;

export function isValidAmount(value: string): boolean {
  return DECIMAL.test(value) && toStroops(value) <= MAX_STROOPS;
}

export function toStroops(value: string): bigint {
  const negative = value.startsWith('-');
  const match = DECIMAL.exec(negative ? value.slice(1) : value);
  if (!match) throw new Error(`Invalid amount: ${value}`);
  const total = BigInt(match[1]) * UNIT + BigInt((match[2] ?? '').padEnd(SCALE, '0') || '0');
  return negative ? -total : total;
}

/** Canonical decimal string: at least two decimals, no other trailing zeros. */
export function fromStroops(stroops: bigint): string {
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;
  const fraction = (abs % UNIT).toString().padStart(SCALE, '0').replace(/0+$/, '').padEnd(2, '0');
  return `${negative ? '-' : ''}${abs / UNIT}.${fraction}`;
}

export const normalizeAmount = (value: string) => fromStroops(toStroops(value));

export const sumAmounts = (values: string[]) =>
  fromStroops(values.reduce((total, value) => total + toStroops(value), 0n));

export function formatMoney(value: string, currency?: string): string {
  const [whole, fraction] = value.split('.');
  const negative = whole.startsWith('-');
  const grouped = whole.replace('-', '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${grouped}.${(fraction ?? '').padEnd(2, '0')}${currency ? ` ${currency}` : ''}`;
}
