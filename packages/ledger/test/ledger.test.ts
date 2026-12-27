import { simulatedCredits as credits } from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import {
  availableCredits,
  closeReservation,
  refuseReservation,
  type CreditAccount,
  type Reservation,
  type ReservationStatus,
} from '../src/index.ts';

const account = (limit: number, reserved = 0, settled = 0): CreditAccount => ({
  limit: credits(limit),
  reserved: credits(reserved),
  settled: credits(settled),
});
const reservation = (
  status: ReservationStatus,
  settledAmount: number | null = null,
): Reservation => ({
  id: crypto.randomUUID(),
  amount: credits(10),
  status,
  settledAmount: settledAmount === null ? null : credits(settledAmount),
});
const used = (amount: number) => ({ kind: 'confirmed', credits: credits(amount) }) as const;

describe('reserving', () => {
  const ask = (
    amount: number,
    person: CreditAccount,
    period: CreditAccount,
    { isPaused = false, openRuns = 0 } = {},
  ) =>
    refuseReservation({
      amount: credits(amount),
      person,
      period,
      isPaused,
      openRuns,
      maxOpenRuns: 3,
    });

  it('allows exactly what is left, and not one credit more', () => {
    expect(ask(4, account(10, 3, 3), account(100))).toBeUndefined();
    expect(ask(5, account(10, 3, 3), account(100))).toBe('person_limit');
    expect(ask(5, account(10), account(100, 90, 5))).toBeUndefined();
    expect(ask(6, account(10), account(100, 90, 5))).toBe('period_limit');
  });

  it('refuses everything during a pause', () => {
    expect(ask(0, account(10), account(100), { isPaused: true })).toBe('paused');
    expect(ask(0, account(10), account(100), { isPaused: true, openRuns: 3 })).toBe('paused');
  });

  it('refuses a fourth unfinished task, whatever it costs', () => {
    expect(ask(1, account(10), account(100), { openRuns: 2 })).toBeUndefined();
    expect(ask(0, account(10), account(100), { openRuns: 3 })).toBe('open_runs');
    expect(ask(0, account(10), account(100), { openRuns: 4 })).toBe('open_runs');
  });

  it('reports a damaged ledger instead of a negative number', () => {
    expect(() => availableCredits(account(5, 3, 3))).toThrow(RangeError);
  });
});

describe('closing a reservation', () => {
  it('charges confirmed usage and releases the rest', () => {
    expect(closeReservation(reservation('active'), used(7))).toEqual({
      kind: 'close',
      settled: 7,
      released: 3,
    });
    expect(closeReservation(reservation('unresolved'), { kind: 'none' })).toEqual({
      kind: 'close',
      settled: 0,
      released: 10,
    });
  });

  it('keeps the reservation while the usage is unknown', () => {
    expect(closeReservation(reservation('active'), { kind: 'unknown' }).kind).toBe('hold');
    expect(closeReservation(reservation('unresolved'), { kind: 'unknown' }).kind).toBe('repeated');
  });

  it('never books more than was reserved', () => {
    expect(closeReservation(reservation('active'), used(11)).kind).toBe('overrun');
  });

  it('books one result only', () => {
    expect(closeReservation(reservation('settled', 7), used(7)).kind).toBe('repeated');
    expect(closeReservation(reservation('settled', 7), used(8)).kind).toBe('conflict');
    expect(closeReservation(reservation('settled', 7), { kind: 'none' }).kind).toBe('conflict');
    expect(closeReservation(reservation('released'), { kind: 'none' }).kind).toBe('repeated');
    expect(closeReservation(reservation('released'), used(1)).kind).toBe('conflict');
    expect(closeReservation(reservation('settled', 7), { kind: 'unknown' }).kind).toBe('conflict');
  });
});
