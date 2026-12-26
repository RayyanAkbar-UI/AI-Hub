import {
  addMicroIdr,
  addSimulatedCredits,
  MAX_MICRO_IDR,
  microIdr,
  simulatedCredits,
  type Charge,
  type RunMode,
} from '@ai-hub/contracts';

type Kind = Charge['kind'];

export const kindOf = (mode: RunMode): Kind => (mode === 'mock' ? 'simulated' : 'real');

const chargeOf = (kind: Kind, amount: number): Charge =>
  kind === 'simulated'
    ? { kind, simulatedCredits: simulatedCredits(amount) }
    : { kind, currency: 'IDR', amountMicroIdr: microIdr(amount) };

export const amountOf = (charge: Charge): number =>
  charge.kind === 'simulated' ? charge.simulatedCredits : charge.amountMicroIdr;

export const noCharge = (kind: Kind): Charge => chargeOf(kind, 0);

/** For a question about the cost, so that the answer is the cost and not a refusal. */
export const anyCharge = (kind: Kind): Charge => chargeOf(kind, MAX_MICRO_IDR);

/** Throws for two kinds, because credits of the demo and money are never added together. */
export const addCharges = (a: Charge, b: Charge): Charge => {
  if (a.kind === 'simulated' && b.kind === 'simulated') {
    return {
      kind: 'simulated',
      simulatedCredits: addSimulatedCredits(a.simulatedCredits, b.simulatedCredits),
    };
  }
  if (a.kind === 'real' && b.kind === 'real') {
    return { ...a, amountMicroIdr: addMicroIdr(a.amountMicroIdr, b.amountMicroIdr) };
  }
  throw new RangeError('Simulated credits and money cannot be added');
};

/** What is left of the accepted amount. Never negative: a stored run has not spent more. */
export const remaining = (accepted: Charge, spent: Charge): Charge => {
  if (accepted.kind !== spent.kind) throw new RangeError('Two kinds of charges');
  return chargeOf(accepted.kind, Math.max(0, amountOf(accepted) - amountOf(spent)));
};
