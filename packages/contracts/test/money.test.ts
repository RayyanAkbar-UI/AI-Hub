import { describe, expect, it } from 'vitest';
import {
  addMicroIdr,
  ChargeSchema,
  credits,
  creditsForMicroIdr,
  MAX_MICRO_IDR,
  microIdr,
  microIdrForCredits,
  microIdrFromIdr,
  scaleMicroIdrCeil,
  simulatedCredits,
  subtractMicroIdr,
  subtractSimulatedCredits,
  type MicroIdr,
} from '../src/index.ts';

describe('micro-rupiah', () => {
  it('uses 1,000,000 units per rupiah and Rp10 per credit', () => {
    expect(microIdrFromIdr(1)).toBe(1_000_000);
    expect(microIdrForCredits(credits(1))).toBe(10_000_000);
    expect(microIdrForCredits(credits(75_000))).toBe(microIdrFromIdr(750_000));
  });

  it('rejects fractions, negatives and unsafe integers', () => {
    for (const value of [0.5, -1, MAX_MICRO_IDR + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => microIdr(value)).toThrow();
    }
    expect(() => microIdrFromIdr(1.5)).toThrow(RangeError);
  });

  it('throws instead of losing precision or going negative', () => {
    expect(() => addMicroIdr(microIdr(MAX_MICRO_IDR), microIdr(1))).toThrow(RangeError);
    expect(() => subtractMicroIdr(microIdr(1), microIdr(2))).toThrow(RangeError);
    expect(() => scaleMicroIdrCeil(microIdr(MAX_MICRO_IDR), 2, 1)).toThrow(RangeError);
    expect(() => scaleMicroIdrCeil(microIdr(1), 1, 0)).toThrow(RangeError);
  });

  it('stays exact when the intermediate product exceeds the safe range', () => {
    const pricePerMillionTokens = microIdrFromIdr(1_000_000_000);
    expect(scaleMicroIdrCeil(pricePerMillionTokens, 999_999, 1_000_000)).toBe(
      microIdrFromIdr(999_999_000),
    );
  });

  it('rounds costs and credits up, never down', () => {
    expect(scaleMicroIdrCeil(microIdr(10), 1, 3)).toBe(4);
    expect(creditsForMicroIdr(microIdr(0))).toBe(0);
    expect(creditsForMicroIdr(microIdr(1))).toBe(1);
    expect(creditsForMicroIdr(microIdr(10_000_000))).toBe(1);
    expect(creditsForMicroIdr(microIdr(10_000_001))).toBe(2);
  });
});

describe('separation of simulated credits and money', () => {
  it('rejects a charge that mixes both kinds', () => {
    expect(ChargeSchema.safeParse({ kind: 'simulated', simulatedCredits: 5 }).success).toBe(true);
    for (const mixed of [
      { kind: 'simulated', simulatedCredits: 5, amountMicroIdr: 1 },
      { kind: 'simulated', amountMicroIdr: 1 },
      { kind: 'real', currency: 'IDR', simulatedCredits: 5 },
      { kind: 'real', currency: 'USD', amountMicroIdr: 1 },
    ]) {
      expect(ChargeSchema.safeParse(mixed).success).toBe(false);
    }
  });

  it('is enforced by the type checker', () => {
    // @ts-expect-error simulated credits are not money
    const asMoney: MicroIdr = simulatedCredits(5);
    // @ts-expect-error money is not simulated credits
    const spend = () => subtractSimulatedCredits(simulatedCredits(5), microIdr(1));
    // @ts-expect-error simulated credits have no rupiah value
    const convert = () => microIdrForCredits(simulatedCredits(5));
    expect([asMoney, spend, convert]).toHaveLength(3);
  });

  it('does not allow an overdraft', () => {
    expect(() => subtractSimulatedCredits(simulatedCredits(4), simulatedCredits(5))).toThrow();
  });
});
