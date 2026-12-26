import {
  AiHubError,
  isTerminalEvent,
  microIdr,
  RunEventSchema,
  simulatedCredits,
  type ErrorCode,
  type ProviderAdapter,
  type RunEvent,
  type TaskRequest,
} from '@ai-hub/contracts';
import {
  createMockProvider,
  createModelRegistry,
  type MockScenario,
  type ModelSource,
} from '@ai-hub/providers';
import { createOllamaProvider } from '@ai-hub/providers/ollama';
import { describe, expect, it, onTestFinished } from 'vitest';
import {
  LOCAL_MODEL,
  SECOND_MODEL,
  startFakeOllama,
  type FakeBehavior,
} from '../../providers/test/fake-ollama.ts';
import {
  capabilitiesOf,
  createTaskRecord,
  estimateTask,
  planTask,
  runTask,
  selectModels,
  type EventBody,
} from '../src/index.ts';

/*
 * The same tests for every adapter. A new adapter is added to `adapters` and needs no test of its
 * own for what is checked here.
 */

const SCENARIOS = {
  normal: null,
  slow: null,
  rate_limit: 'RATE_LIMITED',
  quota: 'QUOTA_EXCEEDED',
  provider_failure: 'PROVIDER_FAILED',
  invalid_response: 'PROVIDER_INVALID_RESPONSE',
  timeout: 'PROVIDER_TIMEOUT',
  unavailable: 'CAPABILITY_UNAVAILABLE',
} as const satisfies Readonly<Record<string, ErrorCode | null>>;
type Scenario = keyof typeof SCENARIOS;

interface Subject {
  readonly mode: 'mock' | 'local';
  readonly models: readonly [string, string, ...string[]];
  /** What one completed answer costs. */
  readonly cost: number;
  readonly open: (scenario: Scenario) => Promise<ProviderAdapter>;
}

const MOCK_BEHAVIOR: Readonly<Record<Scenario, MockScenario>> = {
  normal: 'normal',
  slow: 'slow',
  rate_limit: 'rate_limited',
  quota: 'quota_exceeded',
  provider_failure: 'provider_error',
  invalid_response: 'malformed_event',
  timeout: 'timeout',
  unavailable: 'model_unavailable',
};
const OLLAMA_BEHAVIOR: Readonly<Record<Scenario, FakeBehavior>> = {
  normal: 'normal',
  slow: 'slow',
  rate_limit: 'rate_limited',
  quota: 'quota',
  provider_failure: 'error_later',
  invalid_response: 'not_an_answer',
  timeout: 'silent',
  unavailable: 'normal',
};

const adapters: Readonly<Record<string, Subject>> = {
  'the mock': {
    mode: 'mock',
    models: ['mock-model-a', 'mock-model-b', 'mock-model-c', 'mock-model-d'],
    cost: 5,
    open: async (scenario) =>
      createMockProvider({
        pause: () => new Promise((resolve) => setTimeout(resolve, scenario === 'slow' ? 1 : 0)),
        scenario: () => MOCK_BEHAVIOR[scenario],
      }),
  },
  Ollama: {
    mode: 'local',
    models: [LOCAL_MODEL, SECOND_MODEL],
    cost: 0,
    open: async (scenario) => {
      const fake = await startFakeOllama();
      fake.behavior = OLLAMA_BEHAVIOR[scenario];
      if (scenario === 'unavailable') await fake.close();
      else onTestFinished(() => fake.close());
      return createOllamaProvider({ baseUrl: fake.baseUrl });
    },
  },
};

const RUN = '00000000-0000-4000-8000-000000000001';
const ANSWERS = [2, 3].map((n) => `00000000-0000-4000-8000-00000000000${n}`);

const requestFor = (
  { mode, models }: Subject,
  changes: Partial<TaskRequest> = {},
): TaskRequest => ({
  clientRequestId: '00000000-0000-4000-8000-000000000009',
  modelId: models[0],
  mode,
  taskType: 'ask',
  prompt: 'Halo',
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge:
    mode === 'mock'
      ? { kind: 'simulated', simulatedCredits: simulatedCredits(100) }
      : { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(0) },
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: [], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'id' },
  ...changes,
});

const registryFor = ({ mode }: Subject, provider: ProviderAdapter) => {
  const source: ModelSource = { name: 'Contoh', mode, provider };
  return createModelRegistry({ sources: [source], modes: [mode] });
};

/** Runs a task the way a client does. Stops after the given number of texts. */
const play = async (
  subject: Subject,
  provider: ProviderAdapter,
  request: TaskRequest,
  { stopAfter = Infinity, isSilent = false } = {},
) => {
  // The timeouts under test come from the engine, so they need no real time.
  const wait = (_ms: number, signal: AbortSignal): Promise<void> =>
    new Promise((resolve) => {
      if (isSilent) setTimeout(resolve, 300);
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
  // The state of the list is tested elsewhere. Here, a chosen model fails when it is called.
  const listed = await adapters[subject.mode === 'mock' ? 'the mock' : 'Ollama']?.open('normal');
  if (!listed) throw new Error('No adapter');
  const { priceOf } = await selectModels(registryFor(subject, listed), request);
  const plan = planTask(request, priceOf);
  const answerIds = ANSWERS.slice(0, plan.answers.length);
  const record = createTaskRecord(plan, answerIds, () => '');
  const stop = new AbortController();
  const events: EventBody[] = [];
  let error: AiHubError | undefined;
  try {
    for await (const event of runTask({
      request,
      runId: RUN,
      answerIds,
      locale: 'id',
      provider,
      priceOf,
      file: null,
      signal: stop.signal,
      now: () => new Date(),
      newId: () => crypto.randomUUID(),
      pause: async () => undefined,
      wait,
      decision: async () => 'denied',
    })) {
      events.push(event);
      record.apply(event);
      if (events.filter(({ kind }) => kind === 'text.delta').length >= stopAfter) stop.abort();
    }
    if (!stop.signal.aborted) record.finish('completed');
  } catch (reason) {
    if (!(reason instanceof AiHubError)) throw reason;
    error = reason;
    record.finish('failed');
  }
  const charge = record.charge();
  return {
    events,
    error,
    answers: record.answers(),
    charged: charge.kind === 'simulated' ? charge.simulatedCredits : charge.amountMicroIdr,
    kind: charge.kind,
  };
};

const isText = (event: { readonly kind: string }): boolean => event.kind === 'text.delta';

describe.each(Object.entries(adapters))('%s, as a provider adapter', (_name, subject) => {
  const scenarios = Object.entries(SCENARIOS) as [Scenario, ErrorCode | null][];

  it('lists models that can be used, in its own mode', async () => {
    const models = await (await subject.open('normal')).listModels();
    expect(models.map(({ id }) => id)).toEqual(subject.models);
    for (const model of models) expect(model).toMatchObject({ mode: subject.mode, enabled: true });
  });

  it('gives an estimate of the right kind before the task', async () => {
    const request = requestFor(subject);
    const registry = registryFor(subject, await subject.open('normal'));
    const { priceOf } = await selectModels(registry, request);
    const context = { estimateId: RUN, epoch: RUN, expiresAt: '2026-12-24T00:00:00.000Z' };
    const { mode, worstCaseCharge, warnings } = estimateTask(request, context, priceOf);
    expect(mode).toBe(subject.mode);
    expect(worstCaseCharge.kind).toBe(subject.mode === 'mock' ? 'simulated' : 'real');
    expect(warnings).toEqual(subject.mode === 'mock' ? ['simulated'] : []);
  });

  // A silent adapter waits for its caller, and an invalid event is for the engine to find.
  it.each(scenarios.filter(([name]) => name !== 'timeout' && name !== 'invalid_response'))(
    'sends numbered events with one end when "%s" (%s)',
    async (scenario, code) => {
      const adapter = await subject.open(scenario);
      const events: readonly RunEvent[] = await Array.fromAsync(
        adapter.stream(requestFor(subject), new AbortController().signal),
      );
      for (const [index, event] of events.entries()) {
        expect(RunEventSchema.parse(event)).toEqual(event);
        expect(event).toMatchObject({ seq: index + 1, runId: events[0]?.runId });
      }
      expect(events[0]?.kind).toBe('run.started');
      expect(events.filter(isTerminalEvent)).toEqual([events.at(-1)]);
      const last = events.at(-1);
      expect(last?.kind === 'run.failed' ? last.payload.error.code : null).toBe(code);
      expect(events.filter(({ kind }) => kind === 'usage.reported')).toHaveLength(code ? 0 : 1);
    },
  );

  it.each(scenarios)('ends a run as expected when "%s" (%s)', async (scenario, code) => {
    const request = requestFor(subject);
    const isSilent = scenario === 'timeout';
    const run = await play(subject, await subject.open(scenario), request, { isSilent });
    expect(run.error?.data.code ?? null).toBe(code);
    expect(run.charged).toBe(code ? 0 : subject.cost);
    expect(run.kind).toBe(subject.mode === 'mock' ? 'simulated' : 'real');
    if (code) expect(run.answers.every(({ ending }) => ending === 'failed')).toBe(true);
    else expect(run.answers).toMatchObject([{ id: ANSWERS[0], modelId: subject.models[0] }]);
    // The IDs of the adapter stay inside.
    for (const event of run.events.filter(isText)) {
      expect(event.payload).toMatchObject({ messageId: ANSWERS[0] });
    }
  });

  it('does not accept an answer whose usage is missing', async () => {
    const adapter = await subject.open('normal');
    const silent: ProviderAdapter = {
      ...adapter,
      stream: async function* (request, signal) {
        let seq = 0;
        for await (const event of adapter.stream(request, signal)) {
          if (event.kind !== 'usage.reported') yield { ...event, seq: ++seq };
        }
      },
    };
    const { error, charged } = await play(subject, silent, requestFor(subject));
    expect({ code: error?.data.code, charged }).toEqual({ code: 'UNKNOWN_USAGE', charged: 0 });
  });

  it('stops when asked, keeps the text so far and charges nothing', async () => {
    const adapter = await subject.open('slow');
    const run = await play(subject, adapter, requestFor(subject), { stopAfter: 1 });
    expect(run.error).toBeUndefined();
    expect(run.events.map(({ kind }) => kind)).toEqual(['text.delta']);
    expect(run.answers).toMatchObject([{ ending: 'stopped' }]);
    expect(run.charged).toBe(0);
  });

  it('answers a comparison with both models, each under its own name', async () => {
    const [first, second] = subject.models;
    const request = requestFor(subject, { taskType: 'compare', additionalModelIds: [second] });
    const run = await play(subject, await subject.open('normal'), request);
    expect(run.answers.map(({ modelId }) => modelId)).toEqual([first, second]);
    expect(run.events.filter(({ kind }) => kind === 'answer.completed')).toHaveLength(2);
    expect(run.charged).toBe(2 * subject.cost);
  });

  it('charges nothing for a comparison in which every model fails', async () => {
    const [, second] = subject.models;
    const request = requestFor(subject, { taskType: 'compare', additionalModelIds: [second] });
    const run = await play(subject, await subject.open('rate_limit'), request);
    expect(run.error?.data.code).toBe('RATE_LIMITED');
    expect(run.charged).toBe(0);
  });
});

describe('tasks outside mock mode', () => {
  const local = adapters.Ollama;
  if (!local) throw new Error('No adapter');
  const price = {
    priceVersion: 'x',
    charge: { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(0) },
  } as const;

  it.each([
    'council',
    'create',
    'research',
    'studio',
    'agent',
    'code',
    'voice',
    'automation',
  ] as const)('refuses "%s", whose steps are only simulated', (taskType) => {
    expect(() => planTask(requestFor(local, { taskType }), () => price)).toThrow(
      'CAPABILITY_UNAVAILABLE',
    );
  });

  it('refuses the options and the audio of contract 2.9.0 until they are built', () => {
    const simulated = { ...local, mode: 'mock' as const };
    const image = { taskType: 'studio', outputFormat: 'image' } as const;
    expect(() => planTask(requestFor(simulated, { ...image, media: { count: 2 } }))).toThrow(
      'CAPABILITY_UNAVAILABLE',
    );
    const audio = requestFor(simulated, { taskType: 'studio', outputFormat: 'audio' });
    expect(() => planTask(audio)).toThrow('CAPABILITY_UNAVAILABLE');
    expect(() => capabilitiesOf(audio)).toThrow('CAPABILITY_UNAVAILABLE');
  });

  it('refuses a price of the wrong kind, and two price lists in one task', () => {
    expect(() => planTask(requestFor(local))).toThrow('CAPABILITY_UNAVAILABLE');
    const request = requestFor(local, { taskType: 'compare', additionalModelIds: [SECOND_MODEL] });
    const priceOf = (modelId: string) => ({ ...price, priceVersion: modelId });
    expect(() => planTask(request, priceOf)).toThrow('CAPABILITY_UNAVAILABLE');
  });
});
