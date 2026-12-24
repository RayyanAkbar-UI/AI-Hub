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
