import {
  AiHubError,
  microIdr,
  simulatedCredits,
  type ProviderAdapter,
  type RunEvent,
  type TaskRequest,
} from '@ai-hub/contracts';
import { createMockProvider, LOCAL_ANSWER_PRICE, type ModelProvider } from '@ai-hub/providers';
import { createOllamaProvider, OLLAMA_LIMITS } from '@ai-hub/providers/ollama';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  LOCAL_MODEL,
  SECOND_MODEL,
  startFakeOllama,
  type FakeBehavior,
} from '../../providers/test/fake-ollama.ts';
import { runTask, type EventBody, type RunTaskOptions } from '../src/index.ts';

/* An adapter cleans up when its iterator ends, so the engine has to end every one it opened. */

const makeRequest = (changes: Partial<TaskRequest> = {}): TaskRequest => ({
  clientRequestId: '00000000-0000-4000-8000-000000000009',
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
const compare = {
  taskType: 'compare',
  additionalModelIds: ['mock-model-b'],
} as const satisfies Partial<TaskRequest>;

type Ending =
  'normal' | 'failure' | 'invalid' | 'throws' | 'silent' | 'cleanup_throws' | 'cleanup_hangs';

/** Writes down when each call opens and cleans up, and whether it was aborted before that. */
const createWatched = (endingOf: (modelId: string) => Ending = () => 'normal') => {
  const log: string[] = [];
  const mock = createMockProvider({ pause: async () => undefined });
  const provider: ModelProvider = {
    ...mock,
    stream: async function* (request, signal, call) {
      const { modelId } = request;
      const ending = endingOf(modelId);
      log.push(`open ${modelId}`);
      try {
        for await (const event of mock.stream(request, signal, call)) {
          yield event;
          if (event.kind !== 'text.delta') continue;
          if (ending === 'throws') throw new Error('connection lost');
          if (ending === 'invalid') yield { ...event, payload: {} } as never;
          if (ending === 'failure') {
            const error = {
              code: 'RATE_LIMITED',
              humanMessage: 'x',
              requestId: event.runId,
              retryable: true,
              details: {},
            } as const;
            yield { ...event, seq: event.seq + 1, kind: 'run.failed', payload: { error } };
          }
          if (ending === 'silent') {
            await new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true }),
            );
          }
        }
      } finally {
        log.push(`${signal.aborted ? 'close' : 'close without abort'} ${modelId}`);
        // eslint-disable-next-line no-unsafe-finally
        if (ending === 'cleanup_throws') throw new Error('cleanup failed');
        if (ending === 'cleanup_hangs') await new Promise(() => undefined);
      }
    },
  };
  return { provider, log };
};

/** Every time limit passes after this time, whatever the engine asks for. */
const waitAtMost =
  (limit: number) =>
  (_milliseconds: number, signal: AbortSignal): Promise<void> =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, limit);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        resolve();
      });
    });

const run = (
  provider: RunTaskOptions['provider'],
  request: TaskRequest,
  options: Partial<RunTaskOptions> = {},
): AsyncGenerator<EventBody> =>
  runTask({
    request,
    runId: '00000000-0000-4000-8000-000000000001',
    answerIds: [2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000000${n}`),
    locale: 'id',
    provider,
    file: null,
    signal: new AbortController().signal,
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
    pause: async () => undefined,
    wait: waitAtMost(50),
    decision: async () => 'denied',
    ...options,
  });

const codeOf = async (events: AsyncIterable<EventBody>): Promise<string | null> => {
  try {
    await Array.fromAsync(events);
    return null;
  } catch (error) {
    return error instanceof AiHubError ? error.data.code : String(error);
  }
};

describe('the cleanup of an adapter', () => {
  it.each([
    ['normal', null],
    ['failure', 'RATE_LIMITED'],
    ['invalid', 'PROVIDER_INVALID_RESPONSE'],
    ['throws', 'PROVIDER_FAILED'],
    ['silent', 'PROVIDER_TIMEOUT'],
    // A broken cleanup changes neither a good result nor an error, and holds nothing up.
    ['cleanup_throws', null],
    ['cleanup_hangs', null],
  ] as const)('runs once before the task ends if the call is "%s"', async (ending, code) => {
    const { provider, log } = createWatched(() => ending);
    expect(await codeOf(run(provider, makeRequest()))).toBe(code);
    const close = ending === 'throws' ? 'close without abort' : 'close';
    expect(log).toEqual(['open mock-model-a', `${close} mock-model-a`]);
  });

  it('keeps the first error if the cleanup fails too', async () => {
    const provider: ProviderAdapter = {
      ...createMockProvider({ pause: async () => undefined }),
      stream: () => ({
        [Symbol.asyncIterator]: () => ({
          next: async (): Promise<IteratorResult<RunEvent>> => ({
            done: false,
            value: {} as never,
          }),
          return: () => {
            throw new Error('cleanup failed');
          },
        }),
      }),
    };
    expect(await codeOf(run(provider, makeRequest()))).toBe('PROVIDER_INVALID_RESPONSE');
  });

  it('accepts an iterator without a cleanup', async () => {
    const mock = createMockProvider({ pause: async () => undefined });
    const provider: ProviderAdapter = {
      ...mock,
      stream: (request, signal) => {
        const events = mock.stream(request, signal)[Symbol.asyncIterator]();
        return { [Symbol.asyncIterator]: () => ({ next: () => events.next() }) };
      },
    };
    expect(await codeOf(run(provider, makeRequest()))).toBeNull();
  });

  it('finishes one stage of a council before the next one starts', async () => {
    const { provider, log } = createWatched();
    await Array.fromAsync(run(provider, makeRequest({ taskType: 'council' })));
    const stage = ['open mock-model-a', 'close mock-model-a'];
    expect(log).toEqual([...stage, ...stage, ...stage]);
  });

  it.each(['the caller stops reading', 'the person stops the task'])(
    'reaches every open answer of a comparison when %s',
    async (how) => {
      const { provider, log } = createWatched();
      const stop = new AbortController();
      let texts = 0;
      for await (const { kind } of run(provider, makeRequest(compare), { signal: stop.signal })) {
        if (kind !== 'text.delta') continue;
        texts += 1;
        // Both answers have begun, and neither has ended.
        if (texts < 2) continue;
        if (how === 'the caller stops reading') break;
        stop.abort();
      }
      expect(texts).toBe(2);
      expect(log.slice(0, 2)).toEqual(['open mock-model-a', 'open mock-model-b']);
      expect(log.slice(2).sort()).toEqual(['close mock-model-a', 'close mock-model-b']);
    },
  );

  it('opens nothing for an answer that had not begun', async () => {
    const { provider, log } = createWatched();
    for await (const { kind } of run(provider, makeRequest(compare))) {
      if (kind === 'answer.started') break;
    }
    expect(log).toEqual([]);
  });

  it('leaves the other answer alone when one fails', async () => {
    const { provider, log } = createWatched((id) => (id === 'mock-model-a' ? 'failure' : 'normal'));
    const events = await Array.fromAsync(run(provider, makeRequest(compare)));
    expect(events.map(({ kind }) => kind)).toContain('answer.completed');
    expect(log.slice(2)).toEqual(['close mock-model-a', 'close mock-model-b']);
  });
});

describe('the connections and timers of Ollama', () => {
  /** Follows the timers that would otherwise live for as long as an answer may take. */
  const watchTimers = () => {
    const set = vi.spyOn(globalThis, 'setTimeout');
    const clear = vi.spyOn(globalThis, 'clearTimeout');
    return () => {
      const cleared = new Set<unknown>(clear.mock.calls.map(([timer]) => timer));
      const long = set.mock.calls.flatMap(([, delay], index) =>
        delay === OLLAMA_LIMITS.answerMs || delay === OLLAMA_LIMITS.silenceMs
          ? [set.mock.results[index]?.value as unknown]
          : [],
      );
      return { started: long.length, left: long.filter((timer) => !cleared.has(timer)).length };
    };
  };
  const local = {
    mode: 'local',
    modelId: LOCAL_MODEL,
    maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(0) },
  } as const satisfies Partial<TaskRequest>;
  const both = {
    ...local,
    taskType: 'compare' as const,
    additionalModelIds: [SECOND_MODEL],
  } satisfies Partial<TaskRequest>;
  const open = async (behavior: FakeBehavior) => {
    const fake = await startFakeOllama();
    onTestFinished(() => fake.close());
    fake.behavior = behavior;
    return { fake, provider: createOllamaProvider({ baseUrl: fake.baseUrl }) };
  };
  const priceOf = () => LOCAL_ANSWER_PRICE;
  // Long enough for the fake server to answer.
  const wait = waitAtMost(400);

  it.each([
    ['normal', null],
    ['error_later', 'PROVIDER_FAILED'],
    ['not_json', 'PROVIDER_INVALID_RESPONSE'],
    ['silent', 'PROVIDER_TIMEOUT'],
  ] as const)('are gone after an answer that is "%s"', async (behavior, code) => {
    const { fake, provider } = await open(behavior);
    const timers = watchTimers();
    expect(await codeOf(run(provider, makeRequest(local), { priceOf, wait }))).toBe(code);
    const { started, left } = timers();
    expect(started).toBeGreaterThan(0);
    expect(left).toBe(0);
    await vi.waitFor(() => expect(fake.openAnswers).toBe(0));
  });

  it.each(['break', 'stop'])('are gone after a comparison ends early by a %s', async (how) => {
    const { fake, provider } = await open('silent');
    const timers = watchTimers();
    const stop = new AbortController();
    let texts = 0;
    const events = run(provider, makeRequest(both), {
      priceOf,
      signal: stop.signal,
      wait,
    });
    for await (const { kind } of events) {
      if (kind !== 'text.delta' || ++texts < 2) continue;
      expect(fake.openAnswers).toBe(2);
      if (how === 'break') break;
      stop.abort();
    }
    expect(texts).toBe(2);
    expect(timers()).toMatchObject({ left: 0 });
    await vi.waitFor(() => expect(fake.openAnswers).toBe(0));
  });
});
