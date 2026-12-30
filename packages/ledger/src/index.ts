import {
  addSimulatedCredits,
  simulatedCredits,
  subtractSimulatedCredits,
  type SimulatedCredits,
  type Uuid,
} from '@ai-hub/contracts';

/**
 * The rules of the simulated ledger, without a database. `packages/storage` reads the numbers
 * under a lock, asks these functions, and writes the result in the same transaction.
 */

/** A person's allowance, or the shared limit of a period. */
export interface CreditAccount {
  /** What was granted to the person, or the limit of the period. */
  readonly limit: SimulatedCredits;
  readonly reserved: SimulatedCredits;
  readonly settled: SimulatedCredits;
}

export type ReservationStatus = 'active' | 'unresolved' | 'settled' | 'released';

export interface Reservation {
  readonly id: Uuid;
  readonly amount: SimulatedCredits;
  readonly status: ReservationStatus;
  readonly settledAmount: SimulatedCredits | null;
}

export type LedgerEntryType = 'grant' | 'reserve' | 'release' | 'settle';

/** What a run used. Only a confirmed number is ever charged. */
export type UsageOutcome =
  | { readonly kind: 'confirmed'; readonly credits: SimulatedCredits }
  /** It is certain that nothing was used. */
  | { readonly kind: 'none' }
  | { readonly kind: 'unknown' };

/** Throws if the numbers are impossible, because that means the ledger is damaged. */
export const availableCredits = ({ limit, reserved, settled }: CreditAccount): SimulatedCredits =>
  subtractSimulatedCredits(limit, addSimulatedCredits(reserved, settled));

export type ReserveRefusal = 'paused' | 'open_runs' | 'person_limit' | 'period_limit';

/** Undefined if the whole amount fits both limits and the person may have one more task. */
export const refuseReservation = (input: {
  readonly isPaused: boolean;
  /** Unfinished tasks of the person, without this one. */
  readonly openRuns: number;
  readonly maxOpenRuns: number;
  readonly period: CreditAccount;
  readonly person: CreditAccount;
  readonly amount: SimulatedCredits;
}): ReserveRefusal | undefined => {
  if (input.isPaused) return 'paused';
  if (input.openRuns >= input.maxOpenRuns) return 'open_runs';
  if (input.amount > availableCredits(input.person)) return 'person_limit';
  if (input.amount > availableCredits(input.period)) return 'period_limit';
  return undefined;
};

export type Closing =
  /** `settled` is charged and `released` becomes available again. They add up to the reservation. */
  | {
      readonly kind: 'close';
      readonly settled: SimulatedCredits;
      readonly released: SimulatedCredits;
    }
  /** The credits stay reserved until the usage is known. */
  | { readonly kind: 'hold' }
  /** The charge is above the reservation. It is not booked, and new runs have to be paused. */
  | { readonly kind: 'overrun' }
  /** The same result was booked before. */
  | { readonly kind: 'repeated' }
  /** Another result was booked before. The first one stays. */
  | { readonly kind: 'conflict' };

const NOTHING = simulatedCredits(0);

export const closeReservation = (
  { amount, status, settledAmount }: Reservation,
  usage: UsageOutcome,
): Closing => {
  if (status === 'settled' || status === 'released') {
    const booked = settledAmount ?? NOTHING;
    if (usage.kind === 'unknown') return { kind: 'conflict' };
    return {
      kind: (usage.kind === 'none' ? NOTHING : usage.credits) === booked ? 'repeated' : 'conflict',
    };
  }
  if (usage.kind === 'unknown') return { kind: status === 'unresolved' ? 'repeated' : 'hold' };
  const settled = usage.kind === 'none' ? NOTHING : usage.credits;
  if (settled > amount) return { kind: 'overrun' };
  return { kind: 'close', settled, released: subtractSimulatedCredits(amount, settled) };
};

/** One key for each effect, so the database refuses a second entry for the same thing. */
export const entryKey = {
  grant: (grantId: string): string => `grant:${grantId}`,
  reserve: (reservationId: Uuid): string => `reserve:${reservationId}`,
  settle: (reservationId: Uuid): string => `settle:${reservationId}`,
  release: (reservationId: Uuid): string => `release:${reservationId}`,
};

export * from './real.ts';
