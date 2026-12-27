import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  AccountAccessSchema,
  AccountSchema,
  alertPercentOf,
  BETA_LIMITS,
  BudgetStatusSchema,
  FeedbackListSchema,
  ExportedFeedbackSchema,
  FeedbackSchema,
  HeldReservationListSchema,
  InviteListSchema,
  OwnFeedbackListSchema,
  ReserveRequestSchema,
  SendFeedbackRequestSchema,
  SettleHeldRequestSchema,
  simulatedCredits,
  StatisticsSummarySchema,
  UsageStatisticSchema,
} from '../src/index.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-12-27T04:00:00.000Z';
const later = '2027-01-26T04:00:00.000Z';
const latest = '2027-02-25T04:00:00.000Z';
const accepts = (schema: z.ZodType, value: unknown): boolean => schema.safeParse(value).success;

describe('access to a test', () => {
  const access = { state: 'active', endsAt: later, deletesAt: latest };

  it('has an end for a tester and none for an administrator', () => {
    expect(accepts(AccountAccessSchema, access)).toBe(true);
    expect(accepts(AccountAccessSchema, { state: 'active', endsAt: null, deletesAt: null })).toBe(
      true,
    );
  });

  it.each(['expired', 'revoked'])('needs its time once it is %s', (state) => {
    expect(accepts(AccountAccessSchema, { ...access, state })).toBe(true);
    expect(accepts(AccountAccessSchema, { state, endsAt: null, deletesAt: null })).toBe(false);
  });

  it('leaves time to export before the content is deleted', () => {
    expect(accepts(AccountAccessSchema, { ...access, deletesAt: null })).toBe(false);
    expect(accepts(AccountAccessSchema, { ...access, deletesAt: later })).toBe(false);
    expect(accepts(AccountAccessSchema, { ...access, deletesAt: at })).toBe(false);
  });

  it('is optional in an account, so that an older answer can be read', () => {
    const account = {
      id: uuid(1),
      displayName: 'Penguji',
      role: 'tester',
      mode: 'mock',
      epoch: uuid(2),
      consent: null,
      credits: { granted: 1, reserved: 0, settled: 0, available: 1 },
    };
    expect(AccountSchema.parse(account)).toEqual(account);
    expect(accepts(AccountSchema, { ...account, access, statisticsConsent: null })).toBe(true);
  });

  it('shows an invite without its token, name and address', () => {
    const invite = {
      id: uuid(1),
      credits: 500,
      createdAt: at,
      expiresAt: later,
      state: 'open',
      accessEndsAt: null,
    };
    const list = (changes: object) => ({ invites: [{ ...invite, ...changes }] });
    expect(accepts(InviteListSchema, list({}))).toBe(true);
    expect(accepts(InviteListSchema, list({ state: 'used', accessEndsAt: later }))).toBe(true);
    expect(accepts(InviteListSchema, list({ accessEndsAt: later }))).toBe(false);
    for (const extra of [{ invite: 'x' }, { email: 'a@b.test' }, { displayName: 'Penguji' }]) {
      expect(accepts(InviteListSchema, list(extra))).toBe(false);
    }
  });
});

describe('budget', () => {
  const budget = (limit: number, reserved: number, settled: number) => ({
    limit: simulatedCredits(limit),
    reserved: simulatedCredits(reserved),
    settled: simulatedCredits(settled),
  });

  it.each([
    [1_000, 0, 0, 0],
    [1_000, 0, 499, 0],
    [1_000, 1, 499, 50],
    [1_000, 0, 749, 50],
    [1_000, 750, 0, 75],
    [1_000, 100, 799, 75],
    [1_000, 100, 800, 90],
    [1_000, 0, 1_000, 90],
    // No rounding: 2 of 3 is less than 75 percent, and 1 of 3 less than 50.
    [3, 1, 0, 0],
    [3, 1, 1, 50],
    // A share of the largest limit does not fit into a number that JavaScript represents exactly.
    [Number.MAX_SAFE_INTEGER, 0, Math.floor(Number.MAX_SAFE_INTEGER / 2), 0],
    [Number.MAX_SAFE_INTEGER, 1, Math.floor(Number.MAX_SAFE_INTEGER / 2), 50],
    // With a limit of zero, nothing can start.
    [0, 0, 0, 90],
  ])('warns for %d with %d reserved and %d used at %d percent', (limit, held, used, percent) => {
    expect(alertPercentOf(budget(limit, held, used))).toBe(percent);
  });

  const status = {
    startsAt: at,
    endsAt: later,
    ...budget(1_000, 300, 300),
    held: { count: 2, credits: 40 },
    alertPercent: 50,
    pauseReason: null,
    integrity: 'consistent',
    reconciliation: {
      checkedAt: at,
      differences: { periods: 0, allowances: 0, reservations: 0 },
    },
  };

  it('has amounts that fit together', () => {
    expect(accepts(BudgetStatusSchema, status)).toBe(true);
    expect(accepts(BudgetStatusSchema, { ...status, reconciliation: null })).toBe(true);
    expect(accepts(BudgetStatusSchema, { ...status, pauseReason: 'ledger_mismatch' })).toBe(true);
    for (const wrong of [
      { alertPercent: 0 },
      { alertPercent: 75 },
      { alertPercent: 60 },
      { limit: 599 },
      { held: { count: 1, credits: 301 } },
      { pauseReason: 'other' },
      { accountId: uuid(1) },
    ]) {
      expect(accepts(BudgetStatusSchema, { ...status, ...wrong })).toBe(false);
    }
  });

  const found = (differences: object) => ({
    reconciliation: {
      checkedAt: at,
      differences: { ...status.reconciliation.differences, ...differences },
    },
  });
  it.each([
    ['more used than the limit', { ...budget(599, 300, 300), alertPercent: 90 }],
    ['more held than reserved', { held: { count: 1, credits: 301 } }],
    ['a wrong period', found({ periods: 1 })],
    ['wrong allowances', found({ allowances: 2 })],
    ['a wrong reservation', found({ reservations: 1 })],
    [
      'everything wrong before the first check',
      {
        ...budget(100, 300, 300),
        alertPercent: 90,
        held: { count: 1, credits: 301 },
        reconciliation: null,
      },
    ],
  ])('shows %s as it is stored, and only while nothing can start', (_name, wrong) => {
    const inconsistent = { ...status, ...wrong, integrity: 'inconsistent' };
    // The first reason of a pause stays, whichever it was.
    for (const pauseReason of ['ledger_mismatch', 'administrator', 'charge_above_reservation']) {
      const paused = { ...inconsistent, pauseReason };
      expect(BudgetStatusSchema.parse(paused)).toEqual(paused);
      expect(accepts(BudgetStatusSchema, { ...paused, integrity: 'consistent' })).toBe(false);
    }
    expect(accepts(BudgetStatusSchema, inconsistent)).toBe(false);
    expect(accepts(BudgetStatusSchema, { ...inconsistent, integrity: 'consistent' })).toBe(false);
  });

  it('is not called inconsistent without a difference', () => {
    const wrong = { ...status, pauseReason: 'ledger_mismatch', integrity: 'inconsistent' };
    expect(accepts(BudgetStatusSchema, wrong)).toBe(false);
    expect(accepts(BudgetStatusSchema, { ...status, integrity: undefined })).toBe(false);
  });

  it('settles a held task with a whole amount of simulated credits', () => {
    const held = { id: uuid(1), credits: 40, heldSince: at };
    expect(accepts(HeldReservationListSchema, { reservations: [held] })).toBe(true);
    expect(
      accepts(HeldReservationListSchema, { reservations: [{ ...held, ownerId: uuid(2) }] }),
    ).toBe(false);
    expect(accepts(SettleHeldRequestSchema, { usedCredits: 0 })).toBe(true);
    for (const usedCredits of [-1, 0.5, '1', null]) {
      expect(accepts(SettleHeldRequestSchema, { usedCredits })).toBe(false);
    }
  });

  it('reserves a request ID only together with its kind', () => {
    const request = { clientRequestId: uuid(1), kind: 'temporary', epoch: uuid(2) };
    expect(accepts(ReserveRequestSchema, request)).toBe(true);
    expect(accepts(ReserveRequestSchema, { ...request, kind: undefined })).toBe(false);
    expect(accepts(ReserveRequestSchema, { ...request, prompt: 'Halo' })).toBe(false);
  });
});

describe('privacy', () => {
  const statistic = {
    participantId: uuid(1),
    day: '2026-12-27',
    mode: 'mock',
    taskType: 'ask',
    outcome: 'completed',
    seconds: 4,
    credits: 5,
  };

  it('has no place for content or an exact time in a statistic', () => {
    expect(accepts(UsageStatisticSchema, statistic)).toBe(true);
    expect(accepts(UsageStatisticSchema, { ...statistic, day: at })).toBe(false);
    for (const extra of ['prompt', 'text', 'fileName', 'url', 'runId', 'accountId', 'modelId']) {
      expect(accepts(UsageStatisticSchema, { ...statistic, [extra]: 'x' })).toBe(false);
    }
  });

  it('shows no totals of very few people', () => {
    const enough = BETA_LIMITS.minStatisticPeople;
    const row = {
      taskType: 'ask',
      outcome: 'completed',
      people: enough,
      count: 3,
      credits: 15,
      medianSeconds: 4,
    };
    expect(accepts(StatisticsSummarySchema, { people: enough, rows: [row] })).toBe(true);
    expect(accepts(StatisticsSummarySchema, { people: enough - 1, rows: [row] })).toBe(false);
    expect(accepts(StatisticsSummarySchema, { people: enough - 1, rows: [] })).toBe(true);
    // Also if many take part, but few of them did this.
    const few = { ...row, people: enough - 1 };
    expect(accepts(StatisticsSummarySchema, { people: 20, rows: [few] })).toBe(false);
    expect(accepts(StatisticsSummarySchema, { people: 20, rows: [row, few] })).toBe(false);
    expect(accepts(StatisticsSummarySchema, { people: 20, rows: [{ ...row, count: 2 }] })).toBe(
      false,
    );
  });

  it('accepts feedback with a rating and an optional text', () => {
    const feedback = { id: uuid(1), rating: 4, text: '', createdAt: at };
    expect(accepts(FeedbackSchema, feedback)).toBe(true);
    for (const wrong of [
      { rating: 0 },
      { rating: 6 },
      { rating: 3.5 },
      { text: 'a'.repeat(BETA_LIMITS.feedbackChars + 1) },
      { email: 'a@b.test' },
    ]) {
      expect(accepts(FeedbackSchema, { ...feedback, ...wrong })).toBe(false);
    }
    const sent = {
      id: uuid(1),
      rating: 4,
      text: 'Bagus',
      consentVersion: 'feedback-1',
      displayedLocale: 'id',
      epoch: uuid(2),
    };
    expect(accepts(SendFeedbackRequestSchema, sent)).toBe(true);
    expect(accepts(SendFeedbackRequestSchema, { ...sent, consentVersion: undefined })).toBe(false);
  });

  it('gives an administrator the feedback without the person and the time', () => {
    const item = { id: uuid(1), rating: 4, text: 'Bagus', day: '2026-12-27' };
    expect(accepts(FeedbackListSchema, { feedback: [item] })).toBe(true);
    const own = { id: uuid(1), rating: 4, text: '', createdAt: at };
    expect(accepts(OwnFeedbackListSchema, { feedback: [own] })).toBe(true);
    expect(accepts(OwnFeedbackListSchema, { feedback: [item] })).toBe(false);
    // Only the export can name the explanation, and never one half of it.
    const exported = { ...own, consentVersion: 'feedback-1', displayedLocale: 'id' };
    expect(accepts(ExportedFeedbackSchema, exported)).toBe(true);
    expect(accepts(ExportedFeedbackSchema, own)).toBe(true);
    expect(accepts(ExportedFeedbackSchema, { ...own, consentVersion: 'feedback-1' })).toBe(false);
    expect(accepts(ExportedFeedbackSchema, { ...own, displayedLocale: 'id' })).toBe(false);
    expect(accepts(OwnFeedbackListSchema, { feedback: [exported] })).toBe(false);
    expect(accepts(FeedbackListSchema, { feedback: [{ ...item, ownerId: uuid(2) }] })).toBe(false);
    expect(accepts(FeedbackListSchema, { feedback: [{ ...item, createdAt: at }] })).toBe(false);
  });
});
