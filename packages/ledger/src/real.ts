import {
  addMicroIdr,
  liveOffReasonOf,
  microIdr,
  subtractMicroIdr,
  type LiveFacts,
  type LiveOffReason,
  type LiveRequestRefusal,
  type MicroIdr,
} from '@ai-hub/contracts';
import type { ReservationStatus } from './index.ts';

/*
 * The rules of real money, without a database (ADR-027). `packages/storage` reads the numbers under a
 * lock, asks these functions, and writes the result in the same transaction. Nothing here takes or
 * returns simulated credits.
 */

export type RealRefusal = LiveOffReason | LiveRequestRefusal;

/** Undefined if this call may be reserved. The order of the reasons is fixed in ADR-027. */
export const refuseRealCall = (input: {
  readonly facts: LiveFacts;
  /** The approval names this account, or there is none. */
  readonly isNamed: boolean;
  readonly modelId: string;
  /** Null if nobody can prove it. The facts have the reason. */
  readonly highest: MicroIdr | null;
  /** The most that the person agreed to. */
  readonly accepted: MicroIdr;
}): RealRefusal | undefined => {
  const { facts, isNamed, modelId, highest, accepted } = input;
  if (!isNamed) return 'other_account';
  const reason = liveOffReasonOf(facts);
  if (reason) return reason;
  const { approval, settledMicroIdr, reservedMicroIdr } = facts;
  if (!approval) return 'not_approved';
  if (modelId !== approval.modelId) return 'other_model';
  // A cost of nothing is no proof either.
  if (highest === null || highest === 0) return 'cost_not_bounded';
  if (highest > accepted) return 'above_accepted';
  const used = addMicroIdr(settledMicroIdr, reservedMicroIdr);
  if (highest > subtractMicroIdr(approval.limitMicroIdr, used)) return 'above_remaining';
  return undefined;
};

export interface RealReservation {
  readonly amount: MicroIdr;
  readonly status: ReservationStatus;
  /** It has the mark that is stored before anything is sent. */
  readonly isSent: boolean;
  readonly settledAmount: MicroIdr | null;
}

export type RealUsage =
  | { readonly kind: 'known'; readonly amount: MicroIdr }
  /** Also if nothing was sent. The mark of the reservation decides about that, and never the caller. */
  | { readonly kind: 'unknown' };

export type RealClosing =
  | {
      readonly kind: 'settle';
      readonly settled: MicroIdr;
      readonly released: MicroIdr;
      /** Billed above the reservation. The approval ends if this is more than nothing. */
      readonly excess: MicroIdr;
    }
  /** Nothing was sent, so everything is free again. */
  | { readonly kind: 'release' }
  | { readonly kind: 'hold' }
  | { readonly kind: 'repeated' }
  | { readonly kind: 'conflict' };

const NOTHING = microIdr(0);

export const closeRealReservation = (
  { amount, status, isSent, settledAmount }: RealReservation,
  usage: RealUsage,
): RealClosing => {
  if (status === 'settled' || status === 'released') {
    const isSame =
      status === 'settled'
        ? usage.kind === 'known' && usage.amount === settledAmount
        : usage.kind === 'unknown';
    return { kind: isSame ? 'repeated' : 'conflict' };
  }
  if (usage.kind === 'unknown') {
    if (!isSent) return { kind: 'release' };
    return { kind: status === 'unresolved' ? 'repeated' : 'hold' };
  }
  const settled = usage.amount;
  const isAbove = settled > amount;
  return {
    kind: 'settle',
    settled,
    released: isAbove ? NOTHING : subtractMicroIdr(amount, settled),
    excess: isAbove ? subtractMicroIdr(settled, amount) : NOTHING,
  };
};
