import { microIdr, type LiveFacts, type MicroIdr } from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import {
  closeRealReservation,
  refuseRealCall,
  type RealReservation,
  type RealUsage,
} from '../src/index.ts';

const NOW = new Date('2027-01-05T00:00:00.000Z');
const LIMIT = microIdr(1_000);
const facts = (changes: Partial<LiveFacts> = {}): LiveFacts => ({
  approval: {
    id: '00000000-0000-4000-8000-000000000001',
    provider: 'openai',
    modelId: 'invented',
    limitMicroIdr: LIMIT,
    maxCalls: 3,
    startsAt: '2027-01-04T00:00:00.000Z',
    endsAt: '2027-01-06T00:00:00.000Z',
  },
  calls: 0,
  settledMicroIdr: microIdr(300),
  reservedMicroIdr: microIdr(200),
  held: { count: 1, amountMicroIdr: microIdr(200) },
  isConfigured: true,
  isStopped: false,
  isLedgerSound: true,
  isPaused: false,
  now: NOW,
  callMs: 1_000,
  price: 'bounded',
  ...changes,
});
const refuse = (changes: Partial<Parameters<typeof refuseRealCall>[0]> = {}) =>
  refuseRealCall({
    facts: facts(),
    isNamed: true,
    modelId: 'invented',
    highest: microIdr(500),
    accepted: microIdr(500),
    ...changes,
  });

describe('a real call', () => {
  it('fits into exactly what is left, and not into one unit less', () => {
    expect(refuse()).toBeUndefined();
    expect(refuse({ highest: microIdr(501), accepted: microIdr(501) })).toBe('above_remaining');
  });

  it('is refused for the first reason in the order of ADR-027', () => {
    const wrong = {
      isNamed: false,
      facts: facts({ isPaused: true }),
      modelId: 'another',
      highest: microIdr(9_999),
      accepted: microIdr(1),
    };
    expect(refuse(wrong)).toBe('other_account');
    expect(refuse({ ...wrong, isNamed: true })).toBe('paused');
    expect(refuse({ ...wrong, isNamed: true, facts: facts() })).toBe('other_model');
    expect(refuse({ ...wrong, isNamed: true, facts: facts(), modelId: 'invented' })).toBe(
      'above_accepted',
    );
  });

  it('needs a highest cost, and nothing is none', () => {
    expect(refuse({ highest: null })).toBe('cost_not_bounded');
    expect(refuse({ highest: microIdr(0) })).toBe('cost_not_bounded');
    expect(refuse({ facts: facts({ approval: null }) })).toBe('not_approved');
  });
});

describe('closing a real reservation', () => {
  const reservation = (changes: Partial<RealReservation> = {}): RealReservation => ({
    amount: microIdr(100),
    status: 'active',
    isSent: true,
    settledAmount: null,
    ...changes,
  });
  const known = (amount: number): RealUsage => ({ kind: 'known', amount: microIdr(amount) });
  const unknown: RealUsage = { kind: 'unknown' };

  it.each([
    [0, 100, 0],
    [40, 60, 0],
    [100, 0, 0],
    [101, 0, 1],
  ])('books a bill of %i in full', (settled, released, excess) => {
    expect(closeRealReservation(reservation(), known(settled))).toEqual({
      kind: 'settle',
      settled,
      released,
      excess,
    });
  });

  it('lets only the mark decide about a cost that nobody knows', () => {
    expect(closeRealReservation(reservation(), unknown)).toEqual({ kind: 'hold' });
    expect(closeRealReservation(reservation({ isSent: false }), unknown)).toEqual({
      kind: 'release',
    });
  });

  it('changes nothing for the same result again, and refuses another one', () => {
    const settledAmount: MicroIdr = microIdr(40);
    const settled = reservation({ status: 'settled', settledAmount });
    const released = reservation({ status: 'released', isSent: false });
    const held = reservation({ status: 'unresolved' });
    expect(closeRealReservation(settled, known(40)).kind).toBe('repeated');
    expect(closeRealReservation(settled, known(41)).kind).toBe('conflict');
    expect(closeRealReservation(settled, unknown).kind).toBe('conflict');
    expect(closeRealReservation(released, unknown).kind).toBe('repeated');
    expect(closeRealReservation(released, known(0)).kind).toBe('conflict');
    expect(closeRealReservation(held, unknown).kind).toBe('repeated');
    expect(closeRealReservation(held, known(40)).kind).toBe('settle');
  });
});
