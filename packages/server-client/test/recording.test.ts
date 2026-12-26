import type { RunEvent, TaskRequest } from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { recordRun } from '../src/recording.ts';
import { task } from './support.ts';

const request: TaskRequest = task('Isi formulir', {
  taskType: 'agent',
  toolPolicy: { allowedCapabilities: ['computer'], requireApproval: true },
});

describe('an approved action that never happened', () => {
  it.each([
    ['failed', { kind: 'run.failed', payload: {} }],
    ['stopped', { kind: 'run.cancelled', payload: { reason: 'user' } }],
  ] as const)('is stored as %s if nothing else was written', (ending, last) => {
    const toolCallId = randomUUID();
    const decided = { kind: 'tool.decided', payload: { toolCallId, outcome: 'approved' } };
    // Only what the record reads.
    const events = [decided, last] as unknown as readonly RunEvent[];
    expect(recordRun(request, events, 'id', randomUUID).answers()).toMatchObject([
      { ending, contentParts: [{ type: 'tool_call_result', toolCallId, outcome: 'denied' }] },
    ]);
  });
});

describe('the cost of an answer', () => {
  const cost = (credits: number) => ({ kind: 'simulated', simulatedCredits: credits });
  const first = randomUUID();
  const second = randomUUID();
  const compared = task('Bandingkan', {
    taskType: 'compare',
    additionalModelIds: ['mock-model-c'],
  });
  const answered = [
    {
      kind: 'answer.started',
      payload: { messageId: first, modelId: compared.modelId, stage: null },
    },
    { kind: 'answer.completed', payload: { messageId: first, charge: cost(5) } },
    {
      kind: 'answer.started',
      payload: { messageId: second, modelId: 'mock-model-c', stage: null },
    },
    { kind: 'answer.failed', payload: { messageId: second, error: {} } },
  ];
  const chargesOf = (task: TaskRequest, events: readonly object[]) =>
    recordRun(task, events as readonly RunEvent[], 'id', randomUUID)
      .answers()
      .map(({ charge }) => charge);
  const usage = { kind: 'usage.reported', payload: { usage: { totalCharge: cost(10) } } };
  const completed = { kind: 'run.completed', payload: { messageId: null } };

  it('comes from the server, and only an answer that is complete has one', () => {
    expect(chargesOf(compared, [...answered, usage, completed])).toEqual([cost(5), undefined]);
  });

  it.each([
    { kind: 'run.failed', payload: { error: { code: 'UNKNOWN_USAGE' } } },
    { kind: 'run.cancelled', payload: { reason: 'user' } },
  ])('is not claimed after $kind, because nobody told what was booked', (last) => {
    expect(chargesOf(compared, [...answered, last])).toEqual([undefined, undefined]);
  });

  it('is the whole total for an only answer, and unknown without a total', () => {
    const text = { kind: 'text.delta', payload: { messageId: first, text: 'Halo' } };
    expect(chargesOf(request, [text, usage, completed])).toEqual([cost(10)]);
    expect(chargesOf(request, [text, completed])).toEqual([undefined]);
  });
});
