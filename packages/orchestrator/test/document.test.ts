import { AiHubError, simulatedCredits, type Artifact, type TaskRequest } from '@ai-hub/contracts';
import { sampleArtifacts } from '@ai-hub/fixtures';
import { createMockProvider, type ModelProvider } from '@ai-hub/providers';
import { describe, expect, it } from 'vitest';
import { runTask, type DocumentWork } from '../src/index.ts';

const request: TaskRequest = {
  clientRequestId: '00000000-0000-4000-8000-000000000009',
  modelId: 'mock-model-a',
  mode: 'mock',
  taskType: 'create',
  prompt: 'Halo',
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(100) },
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: ['tools'], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'id' },
};
const artifact = sampleArtifacts[0] as Artifact;
const mock = createMockProvider({ pause: async () => undefined });
const full = new AiHubError({
  code: 'QUOTA_EXCEEDED',
  humanMessage: 'Full',
  requestId: request.clientRequestId,
  retryable: false,
  details: {},
});

interface Options {
  readonly work?: Partial<DocumentWork>;
  readonly provider?: ModelProvider;
  /** The step during which the task is stopped. */
  readonly stopAt?: string;
  readonly wait?: () => Promise<void>;
}

/** Lists the events and the steps of the work in the order in which they happened. */
const play = async ({ work, provider = mock, stopAt, wait }: Options = {}) => {
  const log: string[] = [];
  const stop = new AbortController();
  const step = (name: string): void => {
    log.push(name);
    if (name === stopAt) stop.abort();
  };
  const document: DocumentWork = {
    format: 'pdf',
    build: async (description) => {
      step(`build ${(JSON.parse(description) as { format: string }).format}`);
    },
    check: async () => step('check'),
    store: async () => {
      step('store');
      return artifact;
    },
    ...work,
  };
  let error: unknown;
  try {
    for await (const { kind, payload } of runTask({
      request,
      runId: request.clientRequestId,
      answerIds: ['00000000-0000-4000-8000-000000000002'],
      locale: 'id',
      provider,
      file: null,
      document,
      signal: stop.signal,
      now: () => new Date(),
      newId: () => crypto.randomUUID(),
      pause: async () => undefined,
      wait: wait ?? (() => new Promise(() => undefined)),
      decision: async () => 'denied',
    })) {
      const name = kind === 'tool.progress' ? payload.stage : kind;
      if (log.at(-1) !== name) step(name);
    }
  } catch (caught) {
    error = caught;
  }
  return { log, code: error instanceof AiHubError ? error.data.code : error };
};

const STEPS = ['outlining', 'writing', 'building_file', 'build pdf', 'checking_file', 'check'];

describe('a task that creates a file', () => {
  it('makes it in the steps that it reports, and stores it after the answer', async () => {
    expect(await play()).toEqual({
      log: [
        'tool.requested',
        ...STEPS,
        // The last step, now with all of them done.
        'checking_file',
        'text.delta',
        'store',
        'artifact.ready',
      ],
      code: undefined,
    });
  });

  it.each(['writing', 'build pdf', 'check', 'text.delta'])(
    'stores nothing if it is stopped at "%s"',
    async (stopAt) => {
      const { log, code } = await play({ stopAt });
      expect(log.at(-1)).toBe(stopAt);
      expect(code).toBeUndefined();
    },
  );

  it('ends quietly if a stop makes a step fail', async () => {
    const { log, code } = await play({
      stopAt: 'building_file',
      work: { build: () => Promise.reject(new Error('Stopped')) },
    });
    expect([log.at(-1), code]).toEqual(['building_file', undefined]);
  });

  it.each(['build', 'check'] as const)('gives no answer if "%s" fails', async (step) => {
    const { log, code } = await play({ work: { [step]: () => Promise.reject(full) } });
    expect(code).toBe('QUOTA_EXCEEDED');
    expect(log).not.toContain('text.delta');
    expect(log).not.toContain('store');
  });

  it('has no file event if storing fails', async () => {
    const { log, code } = await play({ work: { store: () => Promise.reject(full) } });
    expect([log.at(-1), code]).toEqual(['text.delta', 'QUOTA_EXCEEDED']);
  });

  it('stores nothing if the answer fails', async () => {
    const provider = createMockProvider({
      pause: async () => undefined,
      scenario: () => 'provider_error',
    });
    const { log, code } = await play({ provider });
    expect(code).toBe('PROVIDER_FAILED');
    expect(log).not.toContain('store');
  });

  it.each([
    ['cannot describe files', undefined, 'CAPABILITY_UNAVAILABLE'],
    ['fails with an error of its own', () => Promise.reject(new Error('Lost')), 'PROVIDER_FAILED'],
    [
      'throws at once',
      () => {
        throw new Error('Lost');
      },
      'PROVIDER_FAILED',
    ],
  ])('ends if the model %s', async (_name, describeDocument, expected) => {
    const provider = { ...mock, describeDocument } as ModelProvider;
    const { log, code } = await play({ provider });
    expect([log.at(-1), code]).toEqual(['writing', expected]);
  });

  it('ends if the model never describes the file, and aborts the call', async () => {
    let wasAborted = false;
    const provider: ModelProvider = {
      ...mock,
      describeDocument: (_request, _format, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            wasAborted = true;
            reject(new Error('Stopped'));
          });
        }),
    };
    const { log, code } = await play({ provider, wait: async () => undefined });
    expect([log.at(-1), code, wasAborted]).toEqual(['writing', 'PROVIDER_TIMEOUT', true]);
  });
});
