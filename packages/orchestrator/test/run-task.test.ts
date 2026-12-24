import {
  AiHubError,
  RunEventSchema,
  simulatedCredits,
  type RunEvent,
  type TaskRequest,
  type Usage,
} from '@ai-hub/contracts';
import { MOCK_PRICE_VERSION } from '@ai-hub/fixtures';
import { createMockProvider, MOCK_ANSWER_CREDITS, type MockProvider } from '@ai-hub/providers';
import { describe, expect, it } from 'vitest';
import { createTaskRecord, planTask, runTask, type EventBody } from '../src/index.ts';

/* A provider whose events all match the schema, but are not what was asked for. */

const RUN = '00000000-0000-4000-8000-000000000001';
const ANSWERS = [2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
const OTHER = '00000000-0000-4000-8000-000000000009';

const makeRequest = (changes: Partial<TaskRequest> = {}): TaskRequest => ({
  clientRequestId: OTHER,
  modelId: 'mock-model-a',
  mode: 'mock',
  taskType: 'ask',
  prompt: 'Halo',
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(100) },
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: [], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'id' },
  ...changes,
});
const compare = { taskType: 'compare' as const, additionalModelIds: ['mock-model-b'] };

type Change = (events: readonly RunEvent[]) => readonly unknown[];

/** The normal events of one model or council stage, changed and numbered again. */
const tampered = (target: string, change: Change): MockProvider => {
  const real = createMockProvider({ pause: async () => undefined });
  return {
    ...real,
    stream: async function* (request, signal, call) {
      const events = await Array.fromAsync(real.stream(request, signal, call));
      const sent = [request.modelId, call?.stage].includes(target) ? change(events) : events;
      for (const [index, event] of sent.entries()) {
        const numbered = { ...(event as RunEvent), seq: index + 1 };
        // Otherwise the schema would already refuse it, and the test would prove nothing.
        yield RunEventSchema.parse(numbered);
      }
    },
  };
};

const play = async (request: TaskRequest, provider: MockProvider) => {
  const plan = planTask(request);
  const answerIds = ANSWERS.slice(0, plan.answers.length);
  const record = createTaskRecord(plan, answerIds, () => '');
  const events: EventBody[] = [];
  let code: string | undefined;
  let retryable: boolean | undefined;
  try {
    const run = runTask({
      request,
      runId: RUN,
      answerIds,
      locale: 'id',
      provider,
      file: null,
      signal: new AbortController().signal,
      now: () => new Date(),
      newId: () => crypto.randomUUID(),
      pause: async () => undefined,
      wait: () => new Promise(() => undefined),
      decision: async () => 'denied',
    });
    for await (const event of run) {
      events.push(event);
      record.apply(event);
    }
  } catch (error) {
    code = error instanceof AiHubError ? error.data.code : String(error);
    retryable = error instanceof AiHubError ? error.data.retryable : undefined;
  }
  return { code, retryable, events, record };
};

const withUsage =
  (changes: Partial<Usage>): Change =>
  (events) =>
    events.map((event) =>
      event.kind === 'usage.reported'
        ? { ...event, payload: { usage: { ...event.payload.usage, ...changes } } }
        : event,
    );
const withPayload =
  (kind: RunEvent['kind'], changes: object): Change =>
  (events) =>
    events.map((event) =>
      event.kind === kind ? { ...event, payload: { ...event.payload, ...changes } } : event,
    );
const without =
  (kind: RunEvent['kind']): Change =>
  (events) =>
    events.filter((event) => event.kind !== kind);
const credits = (amount: number) => ({
  kind: 'simulated' as const,
  simulatedCredits: simulatedCredits(amount),
});
const realMoney = { kind: 'real', currency: 'IDR', amountMicroIdr: 5 } as never;

const INVALID: Readonly<Record<string, Change>> = {
  'a higher cost': withUsage({ totalCharge: credits(MOCK_ANSWER_CREDITS + 1) }),
  'a lower cost': withUsage({ totalCharge: credits(0) }),
  'real money': withUsage({ totalCharge: realMoney }),
  'a charge for a tool': withUsage({ toolCharge: credits(1) }),
  'another price list': withUsage({ priceVersion: `${MOCK_PRICE_VERSION}-other` }),
  'a provider reference': withUsage({ providerRequestId: 'req_1' }),
  'an unresolved usage': withUsage({ status: 'unresolved' }),
  'a second usage': (events) =>
    events.flatMap((event): readonly RunEvent[] =>
      event.kind === 'usage.reported' ? [event, event] : [event],
    ),
  'text after its usage': (events) => [
    ...events.slice(0, -1),
    ...events.filter(({ kind }) => kind === 'text.delta').slice(0, 1),
    ...events.slice(-1),
  ],
  'an event of another run': (events) => events.with(1, { ...events[1], runId: OTHER } as RunEvent),
  'the end of another answer': withPayload('run.completed', { messageId: OTHER }),
  'an end without an answer': withPayload('run.completed', { messageId: null }),
  'text for another answer': withPayload('text.delta', { messageId: OTHER }),
  'no text': without('text.delta'),
  'another model': withPayload('run.started', { modelId: 'mock-model-x' }),
  'another mode': withPayload('run.started', { mode: 'live' }),
  'no start': without('run.started'),
  'a second start': (events) => [...events.slice(0, 2), ...events],
  'an event only the engine may send': (events) => [
    ...events.slice(0, 1),
    { ...events[0], kind: 'tool.requested', payload: { toolCallId: OTHER, capability: 'code' } },
    ...events.slice(1),
  ],
  'a source in a task without research': (events) => [
    ...events.slice(0, 2),
    {
      ...events[0],
      kind: 'citation.added',
      payload: {
        citation: {
          id: OTHER,
          sourceUrl: 'https://arunika.example/x',
          title: 'x',
          retrievedAt: '2026-12-23T00:00:00.000Z',
          excerptSha256: '0'.repeat(64),
          linkedClaim: 'x',
          sourceMode: 'mock',
        },
      },
    },
    ...events.slice(2),
  ],
};

describe('events that match the schema but not the task', () => {
  it('accepts the unchanged events, so that the cases below prove something', async () => {
    const { code, record } = await play(
      makeRequest(compare),
      tampered('mock-model-b', (events) => events),
    );
    expect(code).toBeUndefined();
    expect(record.credits()).toBe(2 * MOCK_ANSWER_CREDITS);
  });

  it.each(Object.entries(INVALID))('refuses %s in a single answer', async (_name, change) => {
    const { code, retryable } = await play(makeRequest(), tampered('mock-model-a', change));
    expect({ code, retryable }).toEqual({ code: 'PROVIDER_INVALID_RESPONSE', retryable: true });
  });

  it.each(Object.entries(INVALID))(
    'fails only the answer with %s in a comparison, and never charges for it',
    async (_name, change) => {
      const { code, events, record } = await play(
        makeRequest(compare),
        tampered('mock-model-b', change),
      );
      expect(code).toBeUndefined();
      const ends = events.filter(
        ({ kind }) => kind === 'answer.completed' || kind === 'answer.failed',
      );
      expect(ends).toHaveLength(2);
      expect(ends.find(({ kind }) => kind === 'answer.completed')).toMatchObject({
        payload: { messageId: ANSWERS[0] },
      });
      expect(ends.find(({ kind }) => kind === 'answer.failed')).toMatchObject({
        payload: {
          messageId: ANSWERS[1],
          error: { code: 'PROVIDER_INVALID_RESPONSE', retryable: true },
        },
      });
      expect(record.credits()).toBe(MOCK_ANSWER_CREDITS);
    },
  );

  it.each(Object.entries(INVALID))(
    'goes on without a critique with %s, and never charges for it',
    async (_name, change) => {
      const { code, events, record } = await play(
        makeRequest({ taskType: 'council' }),
        tampered('critique', change),
      );
      expect(code).toBeUndefined();
      expect(
        events.flatMap((event) => (event.kind.startsWith('answer.') ? event.kind : [])),
      ).toEqual([
        'answer.started',
        'answer.completed',
        'answer.started',
        'answer.failed',
        'answer.started',
        'answer.completed',
      ]);
      expect(record.credits()).toBe(2 * MOCK_ANSWER_CREDITS);
    },
  );

  it.each(Object.entries(INVALID))('ends a council whose draft has %s', async (_name, change) => {
    const { code, retryable, events } = await play(
      makeRequest({ taskType: 'council' }),
      tampered('draft', change),
    );
    expect({ code, retryable }).toEqual({ code: 'PROVIDER_INVALID_RESPONSE', retryable: true });
    expect(events.some(({ kind }) => kind === 'answer.completed')).toBe(false);
  });

  it('reports a model that breaks off without a known error as a failure to try again', async () => {
    const provider: MockProvider = {
      ...createMockProvider({ pause: async () => undefined }),
      // eslint-disable-next-line require-yield
      stream: async function* () {
        throw new Error('connection lost');
      },
    };
    const { code, retryable, record } = await play(makeRequest(), provider);
    expect({ code, retryable }).toEqual({ code: 'PROVIDER_FAILED', retryable: true });
    expect(record.answers()).toEqual([]);
  });

  it('refuses an answer without any usage', async () => {
    const provider = tampered('mock-model-a', without('usage.reported'));
    expect((await play(makeRequest(), provider)).code).toBe('UNKNOWN_USAGE');
  });
});
