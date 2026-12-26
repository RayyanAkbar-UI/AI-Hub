import { simulatedCredits, type RunEvent, type TaskRequest } from '@ai-hub/contracts';
import { createMockProvider, type ModelProvider } from '@ai-hub/providers';
import { describe, expect, it } from 'vitest';
import { planTask, runTask, SILENCE_LIMIT_SECONDS, totalSeconds } from '../src/index.ts';

const PAUSE_MS = 120;

const makeRequest = (changes: Partial<TaskRequest>): TaskRequest => ({
  clientRequestId: '00000000-0000-4000-8000-000000000009',
  modelId: 'mock-model-a',
  mode: 'mock',
  taskType: 'ask',
  prompt: 'Halo',
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(100) },
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: ['computer'], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'id' },
  ...changes,
});

describe('the total time of a task', () => {
  it.each([
    ['ask', undefined, 121],
    ['compare', ['mock-model-b'], 242],
    ['council', undefined, 363],
    // One answer, 12 pauses, 2 minutes to approve, 30 seconds to plan and 120 seconds in the browser.
    ['agent', undefined, 393],
    // One answer, 16 pauses, the description of the file and 30 seconds to make it.
    ['create', undefined, 183],
    // One answer, 12 pauses, 30 seconds to plan and 60 seconds to read.
    ['research', undefined, 213],
  ] as const)('covers every part of "%s"', (taskType, others, seconds) => {
    const request = makeRequest({
      taskType,
      ...(others && { additionalModelIds: [...others] }),
    });
    expect(totalSeconds(planTask(request), 'mock', PAUSE_MS)).toBe(seconds);
  });

  it.each(['ask', 'council', 'agent', 'research'] as const)(
    'does not cut off "%s" with slow answers and a late approval',
    async (taskType) => {
      const request = makeRequest({ taskType });
      let clock = 0;
      const mock = createMockProvider({ pause: async () => undefined });
      // Almost as silent as an answer may be, three times in each answer.
      const slow: ModelProvider = {
        ...mock,
        stream: async function* (...call): AsyncGenerator<RunEvent> {
          let count = 0;
          for await (const event of mock.stream(...call)) {
            if (count < 3) clock += (SILENCE_LIMIT_SECONDS.mock - 1) * 1_000;
            count += 1;
            yield event;
          }
        },
      };
      const kinds: string[] = [];
      for await (const { kind } of runTask({
        request,
        runId: '00000000-0000-4000-8000-000000000001',
        answerIds: [2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000000${n}`),
        locale: 'id',
        provider: slow,
        file: null,
        signal: new AbortController().signal,
        now: () => new Date(clock),
        newId: () => crypto.randomUUID(),
        pause: async () => {
          clock += PAUSE_MS;
        },
        wait: () => new Promise(() => undefined),
        decision: async () => {
          clock += 2 * 60_000;
          return 'approved';
        },
      })) {
        kinds.push(kind);
      }
      expect(kinds).toContain('text.delta');
      expect(clock / 1_000).toBeGreaterThan(SILENCE_LIMIT_SECONDS.mock);
      expect(clock / 1_000).toBeLessThan(totalSeconds(planTask(request), 'mock', PAUSE_MS));
    },
  );
});
