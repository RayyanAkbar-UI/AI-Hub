import { describe, expect, it } from 'vitest';
import {
  CreateEstimateRequestSchema,
  CreateLiveEstimateRequestSchema,
  CreateLiveRunRequestSchema,
  CreateRunRequestSchema,
  ErrorCodeSchema,
  LIVE_REFUSAL_CODES,
  LiveApprovalSchema,
  LiveOffReasonSchema,
  LiveRequestRefusalSchema,
  liveOffReasonOf,
  microIdr,
  LIVE_BOUNDS,
  LiveHeldListSchema,
  LiveStatusSchema,
  MessageSchema,
  RunEventSchema,
  SettleLiveHeldRequestSchema,
  type LiveFacts,
  type LiveOffReason,
} from '../src/index.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-12-30T04:00:00.000Z';

const request = {
  clientRequestId: uuid(1),
  modelId: 'invented-model',
  mode: 'live',
  taskType: 'ask',
  prompt: 'Apa ibu kota Indonesia?',
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: 48_000_000 },
  maxOutputTokens: 1_500,
  toolPolicy: { allowedCapabilities: ['text'], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'auto' },
};
const estimates = (changes: object) =>
  CreateLiveEstimateRequestSchema.safeParse({
    request: { ...request, ...changes },
    epoch: uuid(2),
  }).success;

describe('a request for a real answer', () => {
  it('is one question with an amount in rupiah', () => {
    expect(estimates({})).toBe(true);
    expect(
      CreateLiveRunRequestSchema.safeParse({ request, estimateId: uuid(3), epoch: uuid(2) })
        .success,
    ).toBe(true);
  });

  it('is still refused by the routes for simulated tasks', () => {
    const body = { request, epoch: uuid(2) };
    expect(CreateEstimateRequestSchema.safeParse(body).success).toBe(false);
    expect(CreateRunRequestSchema.safeParse({ ...body, estimateId: uuid(3) }).success).toBe(false);
  });

  it.each([
    ['simulated credits', { maxCharge: { kind: 'simulated', simulatedCredits: 5 } }],
    ['mock mode', { mode: 'mock', maxCharge: { kind: 'simulated', simulatedCredits: 5 } }],
    ['local mode', { mode: 'local' }],
    ['another kind of task', { taskType: 'research' }],
    ['a long question', { prompt: 'a'.repeat(LIVE_BOUNDS.questionChars + 1) }],
    ['a long answer', { maxOutputTokens: LIVE_BOUNDS.outputTokens + 1 }],
    ['a tool', { toolPolicy: { allowedCapabilities: ['text', 'search'], requireApproval: true } }],
    ['a second model', { reviewModelId: 'other-model' }],
    ['a suggestion', { routePreference: 'economy' }],
    ['a file', { attachmentIds: [uuid(4)] }],
    ['earlier messages', { memoryScope: 'conversation' }],
    ['a project', { projectId: uuid(4) }],
    ['instructions', { instructionId: uuid(4) }],
    ['a temporary chat', { isTemporary: true }],
  ])('has no %s', (_what, changes) => {
    expect(estimates(changes)).toBe(false);
  });
});

describe('the state of real answers', () => {
  const approval = {
    id: uuid(5),
    provider: 'openai',
    modelId: 'invented-model',
    limitMicroIdr: 1_000,
    maxCalls: 3,
    startsAt: at,
    endsAt: '2027-01-06T04:00:00.000Z',
  };
  const status = {
    offReason: null,
    approval,
    calls: 2,
    settledMicroIdr: 400,
    reservedMicroIdr: 300,
    held: { count: 1, amountMicroIdr: 300 },
  };
  const accepts = (changes: object) =>
    LiveStatusSchema.safeParse({ ...status, ...changes }).success;

  it('is on only if the numbers allow a call', () => {
    expect(accepts({})).toBe(true);
    expect(accepts({ approval: null })).toBe(false);
    expect(accepts({ calls: 3 })).toBe(false);
    expect(accepts({ settledMicroIdr: 699 })).toBe(true);
    expect(accepts({ settledMicroIdr: 700 })).toBe(false);
    expect(accepts({ held: { count: 1, amountMicroIdr: 301 } })).toBe(false);
    // Too large for a safe sum, which must be refused and not thrown.
    const most = Number.MAX_SAFE_INTEGER;
    expect(accepts({ settledMicroIdr: most, reservedMicroIdr: most })).toBe(false);
  });

  it('is not on while a call is going on', () => {
    const isGoingOn = { reservedMicroIdr: 301 };
    expect(accepts(isGoingOn)).toBe(false);
    expect(accepts({ ...isGoingOn, offReason: 'busy' })).toBe(true);
    expect(accepts({ offReason: 'busy' })).toBe(false);
  });

  it('names a used limit exactly when it is used', () => {
    expect(accepts({ offReason: 'calls_used', calls: 3 })).toBe(true);
    expect(accepts({ offReason: 'calls_used' })).toBe(false);
    expect(accepts({ offReason: 'amount_used', settledMicroIdr: 700 })).toBe(true);
    expect(accepts({ offReason: 'amount_used' })).toBe(false);
  });

  it('names the first reason', () => {
    expect(accepts({ offReason: 'paused', calls: 3 })).toBe(true);
    expect(accepts({ offReason: 'busy', calls: 3, reservedMicroIdr: 301 })).toBe(false);
    expect(accepts({ offReason: 'amount_used', calls: 3, settledMicroIdr: 700 })).toBe(false);
    expect(accepts({ offReason: 'paused', held: { count: 1, amountMicroIdr: 301 } })).toBe(false);
  });

  it('shows wrong amounts as they are', () => {
    const wrong = { settledMicroIdr: 5_000, held: { count: 1, amountMicroIdr: 301 } };
    expect(accepts({ offReason: 'ledger_mismatch', ...wrong })).toBe(true);
    expect(accepts({ offReason: 'stopped', ...wrong })).toBe(true);
  });

  it('says that there is no approval exactly when there is none', () => {
    expect(accepts({ offReason: 'not_approved', approval: null })).toBe(true);
    expect(accepts({ offReason: 'not_approved' })).toBe(false);
    expect(accepts({ offReason: 'not_configured', approval: null })).toBe(true);
    expect(accepts({ offReason: 'not_configured' })).toBe(true);
    expect(accepts({ offReason: 'amount_used', approval: null })).toBe(false);
  });

  it('never has the reason of a single request', () => {
    for (const offReason of LiveRequestRefusalSchema.options) {
      expect(accepts({ offReason })).toBe(false);
    }
  });

  describe('is decided in one place', () => {
    const facts: LiveFacts = {
      isConfigured: true,
      approval: LiveApprovalSchema.parse(approval),
      isStopped: false,
      isLedgerSound: true,
      isPaused: false,
      now: new Date(at),
      callMs: 600_000,
      calls: 2,
      settledMicroIdr: microIdr(400),
      reservedMicroIdr: microIdr(300),
      held: { count: 1, amountMicroIdr: microIdr(300) },
      price: 'bounded',
    };
    /** Each one alone, in the order of the contract. */
    const causes: Record<LiveOffReason, Partial<LiveFacts>> = {
      not_configured: { isConfigured: false },
      not_approved: { approval: null },
      stopped: { isStopped: true },
      ledger_mismatch: { isLedgerSound: false },
      paused: { isPaused: true },
      outside_period: { now: new Date('2026-12-30T03:59:59.999Z') },
      calls_used: { calls: 3 },
      amount_used: { settledMicroIdr: microIdr(700) },
      price_incomplete: { price: 'incomplete' },
      cost_not_bounded: { price: 'not_bounded' },
      busy: { reservedMicroIdr: microIdr(301) },
    };
    const reasons = LiveOffReasonSchema.options;

    it('and on if nothing is against it', () => {
      expect(liveOffReasonOf(facts)).toBe(null);
    });

    it.each(reasons)('with the reason %s', (reason) => {
      expect(liveOffReasonOf({ ...facts, ...causes[reason] })).toBe(reason);
    });

    it('with the earlier one of any two reasons', () => {
      for (const [index, first] of reasons.entries()) {
        for (const second of reasons.slice(index + 1)) {
          const both = { ...facts, ...causes[second], ...causes[first] };
          expect(liveOffReasonOf(both), `${first}, ${second}`).toBe(first);
        }
      }
    });

    it('so that the longest call ends within the approval', () => {
      const at = (now: string) => liveOffReasonOf({ ...facts, now: new Date(now) });
      expect(at('2027-01-06T03:50:00.000Z')).toBe(null);
      expect(at('2027-01-06T03:50:00.001Z')).toBe('outside_period');
      expect(at('not a time')).toBe('outside_period');
    });

    it('and always fits the state that is shown', () => {
      for (const reason of reasons) {
        const { approval, calls, settledMicroIdr, reservedMicroIdr, held } = {
          ...facts,
          ...causes[reason],
        };
        const shown = { approval, calls, settledMicroIdr, reservedMicroIdr, held };
        expect(LiveStatusSchema.safeParse({ offReason: reason, ...shown }).success).toBe(true);
      }
    });
  });

  it('has a known error code for every reason', () => {
    const all = [...LiveOffReasonSchema.options, ...LiveRequestRefusalSchema.options];
    expect(Object.keys(LIVE_REFUSAL_CODES).sort()).toEqual(all.sort());
    for (const code of Object.values(LIVE_REFUSAL_CODES)) {
      expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
    }
  });

  it.each([
    ['no amount', { limitMicroIdr: 0 }],
    ['no calls', { maxCalls: 0 }],
    ['too many calls', { maxCalls: LIVE_BOUNDS.calls + 1 }],
    ['an end before its start', { endsAt: '2026-12-29T04:00:00.000Z' }],
    ['more than 31 days', { endsAt: '2027-01-30T04:00:00.001Z' }],
    ['another provider', { provider: 'openrouter' }],
  ])('has no approval with %s', (_what, changes) => {
    expect(accepts({ approval: { ...approval, ...changes } })).toBe(false);
  });

  it('allows exactly 31 days', () => {
    expect(accepts({ approval: { ...approval, endsAt: '2027-01-30T04:00:00.000Z' } })).toBe(true);
  });
});

describe('calls whose cost is not known', () => {
  const held = {
    id: uuid(6),
    approvalId: uuid(5),
    amountMicroIdr: 300,
    reportedMicroIdr: null,
    heldSince: at,
  };

  it('are listed without a person or content', () => {
    expect(LiveHeldListSchema.safeParse({ reservations: [held] }).success).toBe(true);
    const named = { ...held, ownerId: uuid(7) };
    expect(LiveHeldListSchema.safeParse({ reservations: [named] }).success).toBe(false);
  });

  it('are booked in whole micro-rupiah', () => {
    expect(SettleLiveHeldRequestSchema.safeParse({ billedMicroIdr: 0 }).success).toBe(true);
    for (const billedMicroIdr of [-1, 0.5]) {
      expect(SettleLiveHeldRequestSchema.safeParse({ billedMicroIdr }).success).toBe(false);
    }
  });
});

describe('an answer that was cut off', () => {
  const completed = (payload: object) =>
    RunEventSchema.safeParse({
      runId: uuid(8),
      seq: 4,
      timestamp: at,
      kind: 'run.completed',
      payload,
    }).success;
  const message = {
    id: uuid(9),
    conversationId: uuid(10),
    role: 'assistant',
    contentParts: [{ type: 'text', text: 'Jakarta adalah' }],
    createdAt: at,
    parentId: uuid(11),
    modelId: 'invented-model',
    mode: 'live',
    charge: { kind: 'real', currency: 'IDR', amountMicroIdr: 18_000_000 },
    cutOff: 'output_limit',
  };
  const stores = (changes: object) => MessageSchema.safeParse({ ...message, ...changes }).success;

  it('says so at the end of the task', () => {
    expect(completed({ messageId: uuid(9) })).toBe(true);
    expect(completed({ messageId: uuid(9), cutOff: 'output_limit' })).toBe(true);
    expect(completed({ messageId: null, cutOff: 'output_limit' })).toBe(false);
    expect(completed({ messageId: uuid(9), cutOff: 'refused' })).toBe(false);
  });

  it('is stored with its cost, and only for a real model', () => {
    expect(stores({})).toBe(true);
    // Each alone, so that neither hides the other.
    expect(stores({ charge: undefined })).toBe(false);
    expect(stores({ charge: undefined, ending: 'failed' })).toBe(false);
    expect(stores({ charge: undefined, ending: 'failed', cutOff: undefined })).toBe(true);
    expect(stores({ mode: 'mock', charge: { kind: 'simulated', simulatedCredits: 1 } })).toBe(
      false,
    );
    expect(stores({ role: 'user', charge: undefined })).toBe(false);
  });

  it.each(['stopped', 'failed'])(
    'keeps a known cost if it was %s, only for a real model',
    (ending) => {
      const early = { ending, cutOff: undefined };
      const simulated = { mode: 'mock', charge: { kind: 'simulated', simulatedCredits: 1 } };
      expect(stores(early)).toBe(true);
      expect(stores({ ...early, contentParts: [] })).toBe(true);
      // Nobody has to know the cost, and an answer that was cut off has not ended early.
      expect(stores({ ...early, charge: undefined })).toBe(true);
      expect(stores({ ending })).toBe(false);
      expect(stores({ ...early, role: 'user' })).toBe(false);
      // A simulated answer still has a cost only if it is complete.
      expect(stores({ ...early, ...simulated })).toBe(false);
      expect(stores({ cutOff: undefined, ...simulated })).toBe(true);
      expect(stores({ ...early, charge: simulated.charge })).toBe(false);
    },
  );
});
