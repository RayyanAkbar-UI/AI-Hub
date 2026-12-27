/** An exact amount: `top` ÷ `bottom`. No rate ever passes through a binary number such as 0.1. */
export interface Fraction {
  readonly top: bigint;
  /** Always above zero. */
  readonly bottom: bigint;
}

const DECIMAL = /^(0|[1-9]\d{0,11})(?:\.(\d{1,12}))?$/;

/** Reads a plain number such as "0.125". Everything else, a sign or "1e3" too, is `null`. */
export const parseDecimal = (text: unknown): Fraction | null => {
  const match = typeof text === 'string' ? DECIMAL.exec(text) : null;
  if (!match) return null;
  const [, whole = '', places = ''] = match;
  return { top: BigInt(whole + places), bottom: 10n ** BigInt(places.length) };
};

/** For text that a check has already accepted. */
export const decimal = (text: string): Fraction => {
  const value = parseDecimal(text);
  if (!value) throw new TypeError('Not a plain decimal number');
  return value;
};

export const whole = (count: number): Fraction => ({ top: BigInt(count), bottom: 1n });

export const add = (a: Fraction, b: Fraction): Fraction => ({
  top: a.top * b.bottom + b.top * a.bottom,
  bottom: a.bottom * b.bottom,
});

export const multiply = (a: Fraction, b: Fraction): Fraction => ({
  top: a.top * b.top,
  bottom: a.bottom * b.bottom,
});

export const divide = (a: Fraction, b: Fraction): Fraction => {
  if (b.top <= 0n) throw new RangeError('Cannot divide by zero');
  return { top: a.top * b.bottom, bottom: a.bottom * b.top };
};

export const isLess = (a: Fraction, b: Fraction): boolean => a.top * b.bottom < b.top * a.bottom;
export const larger = (a: Fraction, b: Fraction): Fraction => (isLess(a, b) ? b : a);

/** 1 + percent ÷ 100, so "11" becomes 1.11. */
export const plusPercent = (percent: Fraction): Fraction =>
  add(whole(1), divide(percent, whole(100)));

export const roundUp = ({ top, bottom }: Fraction): bigint => (top + bottom - 1n) / bottom;
