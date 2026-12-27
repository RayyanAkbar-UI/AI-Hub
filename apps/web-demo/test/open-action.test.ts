import type { RunEvent } from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import { openActionOf } from '../src/open-action.ts';

const RUN = '00000000-0000-4000-8000-000000000001';
const TOOL = '00000000-0000-4000-8000-000000000002';

type Told = RunEvent extends infer E
  ? E extends RunEvent
    ? Pick<E, 'kind' | 'payload'>
    : never
  : never;
const play = (...told: readonly Told[]): readonly RunEvent[] =>
  told.map((body, index) => ({
    ...body,
    runId: RUN,
    seq: index + 1,
    timestamp: '2026-12-26T12:00:00.000Z',
  }));
const decided = (outcome: 'approved' | 'denied'): Told => ({
  kind: 'tool.decided',
  payload: { toolCallId: TOOL, outcome },
});
const progress = (stage: string, completedSteps: number): Told => ({
  kind: 'tool.progress',
  payload: { toolCallId: TOOL, stage, completedSteps, totalSteps: 9 },
});
const sending = progress('submitting_form', 7);
const failed = (code: 'SERVER_FAILED' | 'PROVIDER_FAILED'): Told => ({
  kind: 'run.failed',
  payload: {
    error: {
      code,
      humanMessage: 'It failed',
      retryable: false,
      requestId: RUN,
      details: {},
    },
  },
});
const stopped = (reason: 'user' | 'timeout' | 'reset' | 'deleted'): Told => ({
  kind: 'run.cancelled',
  payload: { reason },
});

describe('an approved action whose run has ended', () => {
  it('was missed if the service told everything and never began to send', () => {
    // The progress before the question belongs to the look at the form.
    const before = [sending, decided('approved')];
    for (const end of [stopped('user'), stopped('timeout'), failed('PROVIDER_FAILED')]) {
      expect(openActionOf(play(...before, end))).toBe('missed');
    }
  });

  it('is unknown if the form was just being sent', () => {
    for (const end of [stopped('user'), stopped('timeout'), failed('PROVIDER_FAILED')]) {
      expect(openActionOf(play(decided('approved'), sending, end))).toBe('unknown');
    }
  });

  it('is unknown if the page may have missed something', () => {
    for (const end of [failed('SERVER_FAILED'), stopped('reset'), stopped('deleted')]) {
      expect(openActionOf(play(decided('approved'), end))).toBe('unknown');
    }
    expect(openActionOf(play(decided('approved')))).toBe('unknown');
  });

  it('needs no words of its own if it was refused, or its step says what became of it', () => {
    const step = {
      index: 7,
      action: { type: 'submit', target: 'Kirim' },
      outcome: 'failed',
      reason: 'timeout',
      screenshotId: null,
    } as const;
    const told: Told = { kind: 'browser.step', payload: { toolCallId: TOOL, step } };
    expect(openActionOf(play(stopped('user')))).toBeNull();
    expect(openActionOf(play(decided('denied'), stopped('user')))).toBeNull();
    expect(
      openActionOf(play(decided('approved'), sending, told, failed('SERVER_FAILED'))),
    ).toBeNull();
    expect(
      openActionOf(play(decided('approved'), progress('submitting_form', 9), stopped('user'))),
    ).toBeNull();
  });
});
