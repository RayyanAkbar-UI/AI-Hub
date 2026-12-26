import { z } from 'zod';
import type { RunMode } from './primitives.ts';

/**
 * Real money is an integer count of micro-rupiah: Rp1 = 1,000,000 units.
 * Every monetary field name ends in `MicroIdr`. See ADR-003.
 *
 * Simulated credits are a separate branded type. No function in this package
 * converts between simulated credits and money.
 */
export const MICRO_IDR_PER_IDR = 1_000_000;
export const IDR_PER_CREDIT = 10;
export const MICRO_IDR_PER_CREDIT = MICRO_IDR_PER_IDR * IDR_PER_CREDIT;

/** Largest representable amount, about Rp9.007 billion. */
export const MAX_MICRO_IDR = Number.MAX_SAFE_INTEGER;

export const MicroIdrSchema = z.int().nonnegative().brand<'MicroIdr'>();
export type MicroIdr = z.infer<typeof MicroIdrSchema>;

/** Usage credits backed by planned spend, at Rp10 each. Not cash or stored value. */
export const CreditsSchema = z.int().nonnegative().brand<'Credits'>();
export type Credits = z.infer<typeof CreditsSchema>;

/** Demo credits. They have no value and never authorize real spend. */
export const SimulatedCreditsSchema = z.int().nonnegative().brand<'SimulatedCredits'>();
export type SimulatedCredits = z.infer<typeof SimulatedCreditsSchema>;

/** What a task costs. The two kinds cannot be mixed or added together. */
export const ChargeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('simulated'), simulatedCredits: SimulatedCreditsSchema }),
  z.strictObject({
    kind: z.literal('real'),
    currency: z.literal('IDR'),
    amountMicroIdr: MicroIdrSchema,
  }),
]);
export type Charge = z.infer<typeof ChargeSchema>;

/** Mock tasks only ever cost simulated credits. Local and live tasks only cost real money. */
export const chargeMatchesMode = (mode: RunMode, charge: Charge): boolean =>
  (mode === 'mock') === (charge.kind === 'simulated');

export const microIdr = (units: number): MicroIdr => MicroIdrSchema.parse(units);
export const credits = (count: number): Credits => CreditsSchema.parse(count);
export const simulatedCredits = (count: number): SimulatedCredits =>
  SimulatedCreditsSchema.parse(count);

const toSafeNumber = (value: bigint): number => {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('Amount is negative or exceeds the safe integer range');
  }
  return Number(value);
};

export const microIdrFromIdr = (wholeIdr: number): MicroIdr => {
  if (!Number.isSafeInteger(wholeIdr)) throw new RangeError('Expected a whole rupiah amount');
  return microIdr(toSafeNumber(BigInt(wholeIdr) * BigInt(MICRO_IDR_PER_IDR)));
};

export const addMicroIdr = (...amounts: readonly MicroIdr[]): MicroIdr =>
  microIdr(toSafeNumber(amounts.reduce((sum, amount) => sum + BigInt(amount), 0n)));

/** Throws when the result would be negative, so an overdraft cannot pass silently. */
export const subtractMicroIdr = (from: MicroIdr, amount: MicroIdr): MicroIdr =>
  microIdr(toSafeNumber(BigInt(from) - BigInt(amount)));

/**
 * amount × numerator ÷ denominator, rounded up. Used for "price per million tokens"
 * style rates, so that rounding never understates a cost.
 */
export const scaleMicroIdrCeil = (
  amount: MicroIdr,
  numerator: number,
  denominator: number,
): MicroIdr => {
  if (!Number.isSafeInteger(numerator) || numerator < 0) {
    throw new RangeError('Numerator must be a non-negative safe integer');
  }
  if (!Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new RangeError('Denominator must be a positive safe integer');
  }
  const divisor = BigInt(denominator);
  const product = BigInt(amount) * BigInt(numerator);
  return microIdr(toSafeNumber((product + divisor - 1n) / divisor));
};

/** Rounds up, so a partly used credit is charged as a whole one. */
export const creditsForMicroIdr = (amount: MicroIdr): Credits =>
  credits(
    toSafeNumber(
      (BigInt(amount) + BigInt(MICRO_IDR_PER_CREDIT) - 1n) / BigInt(MICRO_IDR_PER_CREDIT),
    ),
  );

export const microIdrForCredits = (count: Credits): MicroIdr =>
  microIdr(toSafeNumber(BigInt(count) * BigInt(MICRO_IDR_PER_CREDIT)));

export const addSimulatedCredits = (a: SimulatedCredits, b: SimulatedCredits): SimulatedCredits =>
  simulatedCredits(toSafeNumber(BigInt(a) + BigInt(b)));

/** Throws when the balance is too low. */
export const subtractSimulatedCredits = (
  from: SimulatedCredits,
  amount: SimulatedCredits,
): SimulatedCredits => simulatedCredits(toSafeNumber(BigInt(from) - BigInt(amount)));
