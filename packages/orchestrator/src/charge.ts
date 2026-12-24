import {
  addMicroIdr,
  addSimulatedCredits,
  microIdr,
  simulatedCredits,
  type Charge,
  type SimulatedCredits,
} from '@ai-hub/contracts';

export const simulatedCharge = (credits: SimulatedCredits): Charge => ({
  kind: 'simulated',
  simulatedCredits: credits,
});

/** Nothing, in the same kind as the given charge. */
export const noCharge = ({ kind }: Charge): Charge =>
  kind === 'simulated'
    ? simulatedCharge(simulatedCredits(0))
    : { kind, currency: 'IDR', amountMicroIdr: microIdr(0) };

/** Throws for two kinds, because credits of the demo and money are never added together. */
export const addCharges = (a: Charge, b: Charge): Charge => {
  if (a.kind === 'simulated' && b.kind === 'simulated') {
    return simulatedCharge(addSimulatedCredits(a.simulatedCredits, b.simulatedCredits));
  }
  if (a.kind === 'real' && b.kind === 'real') {
    return { ...a, amountMicroIdr: addMicroIdr(a.amountMicroIdr, b.amountMicroIdr) };
  }
  throw new RangeError('Simulated credits and money cannot be added');
};

export const isSameCharge = (a: Charge, b: Charge): boolean =>
  a.kind === 'simulated'
    ? b.kind === 'simulated' && a.simulatedCredits === b.simulatedCredits
    : b.kind === 'real' && a.amountMicroIdr === b.amountMicroIdr;

/** Zero for money. */
export const creditsOf = (charge: Charge): SimulatedCredits =>
  charge.kind === 'simulated' ? charge.simulatedCredits : simulatedCredits(0);
