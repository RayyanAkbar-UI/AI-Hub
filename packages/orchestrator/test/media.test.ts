import {
  AiHubError,
  EstimateSchema,
  simulatedCredits,
  type Artifact,
  type MediaOptions,
  type TaskRequest,
} from '@ai-hub/contracts';
import { sampleArtifacts } from '@ai-hub/fixtures';
import { createMockProvider } from '@ai-hub/providers';
import { describe, expect, it } from 'vitest';
import { capabilitiesOf, estimateTask, planTask, runTask, type MediaWork } from '../src/index.ts';

type Format = 'image' | 'video' | 'audio';
const ID = '00000000-0000-4000-8000-000000000009';
const requestFor = (outputFormat?: Format, media?: MediaOptions): TaskRequest => ({
  clientRequestId: ID,
  modelId: 'mock-model-a',
  mode: 'mock',
  taskType: 'studio',
  prompt: 'Halo',
  attachmentIds: [],
  ...(outputFormat && { outputFormat }),
  ...(media && { media }),
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(100) },
  maxOutputTokens: 100,
  toolPolicy: {
    allowedCapabilities: ['image_output', 'video_output', 'audio_out'],
    requireApproval: true,
  },
  language: { uiLocale: 'id', responseLanguage: 'id' },
});
const ANSWER = 5;

describe('the cost of media', () => {
  it.each([
    [undefined, undefined, 10, 1, 'image_output'],
    ['image', { count: 1 }, 10, 1, 'image_output'],
    ['image', { count: 3, shape: 'landscape' }, 30, 3, 'image_output'],
    ['image', { count: 4 }, 40, 4, 'image_output'],
    ['video', undefined, 20, 1, 'video_output'],
    ['video', { count: 1, seconds: 10 }, 20, 1, 'video_output'],
    ['video', { count: 1, seconds: 11 }, 40, 1, 'video_output'],
    ['video', { count: 1, seconds: 30 }, 60, 1, 'video_output'],
    ['audio', undefined, 5, 1, 'audio_out'],
    ['audio', { count: 1, seconds: 1 }, 5, 1, 'audio_out'],
    ['audio', { count: 1, seconds: 20 }, 10, 2, 'audio_out'],
    ['audio', { count: 1, seconds: 21 }, 15, 3, 'audio_out'],
  ] as const)(
    'of %s with %o is %i credits and the answer, in %i parts',
    (format, media, credits, parts, capability) => {
      const request = requestFor(format, media);
      const plan = planTask(request);
      expect(plan.credits).toBe(credits + ANSWER);
      expect(plan.flow?.stages).toEqual(Array.from({ length: parts }, () => 'rendering'));
      expect(capabilitiesOf(request)).toEqual(['text', capability]);
      const context = { estimateId: ID, epoch: ID, expiresAt: '2026-12-26T00:00:00.000Z' };
      const estimate = EstimateSchema.parse(estimateTask(request, context));
      expect(estimate.worstCaseCharge).toEqual({
        kind: 'simulated',
        simulatedCredits: credits + ANSWER,
      });
      expect(estimate.breakdown.map(({ item }) => item)).toEqual(['model_output', 'tool']);
    },
  );
});

const files = sampleArtifacts.slice(0, 3) as [Artifact, Artifact, Artifact];
const full = new AiHubError({
  code: 'QUOTA_EXCEEDED',
  humanMessage: 'Full',
  requestId: ID,
  retryable: false,
  details: {},
});

/** Lists the events and the steps of the work in the order in which they happened. */
const play = async (options: { work?: Partial<MediaWork>; stopAt?: string } = {}) => {
  const log: string[] = [];
  const stop = new AbortController();
  const step = (name: string): void => {
    log.push(name);
    if (name === options.stopAt) stop.abort();
  };
  let built = 0;
  const media: MediaWork = {
    build: async () => step(`build ${++built}`),
    check: async () => step('check'),
    store: async () => {
      step('store');
      return files;
    },
    ...options.work,
  };
  let error: unknown;
  try {
    for await (const event of runTask({
      request: requestFor('image', { count: 3 }),
      runId: ID,
      answerIds: [ID],
      locale: 'id',
      provider: createMockProvider({ pause: async () => undefined }),
      file: null,
      media,
      signal: stop.signal,
      now: () => new Date(),
      newId: () => crypto.randomUUID(),
      pause: async () => undefined,
      wait: (_milliseconds, signal) =>
        new Promise((resolve) => signal.addEventListener('abort', () => resolve())),
      decision: async () => 'approved',
    })) {
      if (event.kind === 'tool.progress') {
        const { completedSteps, totalSteps } = event.payload;
        step(`${completedSteps} of ${totalSteps}`);
      } else if (event.kind !== 'text.delta' || log.at(-1) !== 'text.delta') step(event.kind);
    }
  } catch (caught) {
    error = caught;
  }
  return { log, error };
};
const COMPLETE = [
  'tool.requested',
  '0 of 3',
  'build 1',
  '1 of 3',
  'build 2',
  '2 of 3',
  'build 3',
  'check',
  '3 of 3',
  'text.delta',
  'store',
  'artifact.ready',
  'artifact.ready',
  'artifact.ready',
];

describe('a task that makes media', () => {
  it('counts finished parts, and stores all files after the answer', async () => {
    expect(await play()).toEqual({ log: COMPLETE, error: undefined });
  });

  it.each(['0 of 3', 'build 2', 'check', 'text.delta'])(
    'stores nothing if it is stopped at "%s"',
    async (stopAt) => {
      const { log, error } = await play({ stopAt });
      expect(error).toBeUndefined();
      expect(log).not.toContain('store');
      expect(log).not.toContain('artifact.ready');
    },
  );

  it.each(['build', 'check', 'store'] as const)('ends with the error of "%s"', async (name) => {
    const { log, error } = await play({ work: { [name]: () => Promise.reject(full) } });
    expect(error).toBe(full);
    expect(log).not.toContain('artifact.ready');
    // Nobody reads an answer about files that cannot be stored.
    expect(log.includes('text.delta')).toBe(name === 'store');
  });
});
