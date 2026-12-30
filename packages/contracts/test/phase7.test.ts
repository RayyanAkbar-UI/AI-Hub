import { describe, expect, it } from 'vitest';
import {
  CreateEstimateRequestSchema,
  CreateLiveEstimateRequestSchema,
  CreateLiveRunRequestSchema,
  CreateRunRequestSchema,
  LIVE_BOUNDS,
  LiveHeldListSchema,
  LiveStatusSchema,
  MessageSchema,
  RunEventSchema,
  SettleLiveHeldRequestSchema,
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

  it('is on only within its approval', () => {
    expect(accepts({})).toBe(true);
    expect(accepts({ approval: null })).toBe(false);
    expect(accepts({ calls: 3 })).toBe(false);
    expect(accepts({ settledMicroIdr: 700 })).toBe(false);
    expect(accepts({ held: { count: 1, amountMicroIdr: 301 } })).toBe(false);
    // Too large for a safe sum, which must be refused and not thrown.
    expect(
      accepts({
        settledMicroIdr: Number.MAX_SAFE_INTEGER,
        reservedMicroIdr: Number.MAX_SAFE_INTEGER,
      }),
    ).toBe(false);
  });

  it('shows wrong amounts as they are once it is off', () => {
    expect(accepts({ offReason: 'ledger_mismatch', settledMicroIdr: 5_000 })).toBe(true);
    expect(accepts({ offReason: 'calls_used', calls: 3 })).toBe(true);
  });

  it('can be off without any approval, but only for a reason that fits', () => {
    expect(accepts({ offReason: 'not_approved', approval: null })).toBe(true);
    expect(accepts({ offReason: 'not_configured', approval: null })).toBe(true);
    expect(accepts({ offReason: 'amount_used', approval: null })).toBe(false);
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
  const held = { id: uuid(6), amountMicroIdr: 300, reportedMicroIdr: null, heldSince: at };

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
    expect(stores({ charge: undefined, ending: 'stopped' })).toBe(false);
    expect(stores({ mode: 'mock', charge: { kind: 'simulated', simulatedCredits: 1 } })).toBe(
      false,
    );
    expect(stores({ role: 'user', charge: undefined })).toBe(false);
  });
});
