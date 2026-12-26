import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  BROWSER_LIMITS,
  BrowserActionSchema,
  BrowserPlanSchema,
  BrowserStepResultSchema,
  canTransitionJob,
  isOpenDecision,
  isTerminalJobStatus,
  MEDIA_LIMITS,
  MessageSchema,
  OccurrenceListSchema,
  OccurrenceSchema,
  RunEventSchema,
  ScheduleSchema,
  SourceCheckSchema,
  TaskRequestSchema,
  simulatedCredits,
  WorkflowSchema,
  type BrowserAction,
  type WorkflowRun,
} from '../src/index.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-12-26T10:00:00.000Z';
const credits = (amount: number) => ({
  kind: 'simulated' as const,
  simulatedCredits: simulatedCredits(amount),
});
const accepts = (schema: z.ZodType, value: unknown): boolean => schema.safeParse(value).success;

describe('options for media', () => {
  const fits = (change: object): boolean =>
    accepts(TaskRequestSchema, {
      clientRequestId: uuid(1),
      modelId: 'a',
      mode: 'mock',
      taskType: 'studio',
      prompt: 'Poster',
      attachmentIds: [],
      memoryScope: 'none',
      maxCharge: credits(5),
      maxOutputTokens: 100,
      toolPolicy: { allowedCapabilities: [], requireApproval: true },
      language: { uiLocale: 'id', responseLanguage: 'auto' },
      ...change,
    });

  it.each([
    ['image', { count: MEDIA_LIMITS.images, shape: 'square' }, true],
    ['image', { count: MEDIA_LIMITS.images + 1 }, false],
    ['image', { count: 0 }, false],
    ['image', { count: 1, seconds: 5 }, false],
    ['video', { count: 1, seconds: MEDIA_LIMITS.seconds }, true],
    ['video', { count: 2, seconds: 5 }, false],
    ['video', { count: 1, shape: 'square' }, false],
    ['audio', { count: 1, seconds: 5 }, true],
    ['audio', { count: 1, seconds: MEDIA_LIMITS.seconds + 1 }, false],
  ])('%s with %j is accepted: %s', (outputFormat, media, isAccepted) => {
    expect(fits({ outputFormat, media })).toBe(isAccepted);
  });

  it('need a format and the task type studio', () => {
    expect(fits({ media: { count: 1 } })).toBe(false);
    expect(fits({ taskType: 'ask', media: { count: 1 } })).toBe(false);
    expect(fits({ taskType: 'create', outputFormat: 'pdf', media: { count: 1 } })).toBe(false);
    expect(fits({ taskType: 'create', outputFormat: 'audio' })).toBe(false);
  });
});

describe('a source', () => {
  const source = { url: 'https://kopi.example/a', title: 'Kopi', outcome: 'used', reason: null };

  it('has a reason exactly if it was not read', () => {
    expect(accepts(SourceCheckSchema, source)).toBe(true);
    expect(accepts(SourceCheckSchema, { ...source, reason: 'timeout' })).toBe(false);
    for (const outcome of ['blocked', 'failed']) {
      expect(accepts(SourceCheckSchema, { ...source, outcome })).toBe(false);
      expect(accepts(SourceCheckSchema, { ...source, outcome, reason: 'not_found' })).toBe(true);
    }
  });

  it('may name an address that AI Hub refused, whatever it looks like', () => {
    const blocked = { title: null, outcome: 'blocked', reason: 'address_not_allowed' };
    expect(accepts(SourceCheckSchema, { ...blocked, url: 'file:///etc/passwd' })).toBe(true);
  });
});

describe('a browser task', () => {
  const submit: BrowserAction = { type: 'submit', target: 'Kirim' };
  const open: BrowserAction = { type: 'open', url: 'https://acara.example/' };

  it('has no action outside the list', () => {
    for (const type of ['click_at', 'type', 'upload', 'evaluate', 'login', 'download']) {
      expect(accepts(BrowserActionSchema, { type, target: 'x', value: 'x' })).toBe(false);
    }
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x']) {
      expect(accepts(BrowserActionSchema, { type: 'open', url })).toBe(false);
    }
    expect(accepts(BrowserActionSchema, { ...submit, selector: '#a' })).toBe(false);
  });

  it('never submits without an approval and has a limited number of steps', () => {
    const step = { action: open, needsApproval: false };
    expect(accepts(BrowserPlanSchema, [step, { action: submit, needsApproval: true }])).toBe(true);
    expect(accepts(BrowserPlanSchema, [step, { action: submit, needsApproval: false }])).toBe(
      false,
    );
    expect(accepts(BrowserPlanSchema, [])).toBe(false);
    expect(accepts(BrowserPlanSchema, Array(BROWSER_LIMITS.steps).fill(step))).toBe(true);
    expect(accepts(BrowserPlanSchema, Array(BROWSER_LIMITS.steps + 1).fill(step))).toBe(false);
  });

  it('says why an action did not happen, and has a file only for a screenshot', () => {
    const done = { index: 0, action: open, outcome: 'done', reason: null, screenshotId: null };
    const fits = (change: object) => accepts(BrowserStepResultSchema, { ...done, ...change });
    expect(fits({})).toBe(true);
    expect(fits({ outcome: 'blocked' })).toBe(false);
    expect(fits({ outcome: 'blocked', reason: 'sensitive_action' })).toBe(true);
    expect(fits({ outcome: 'denied' })).toBe(true);
    expect(fits({ screenshotId: uuid(5) })).toBe(false);
    const action = { type: 'screenshot' };
    expect(fits({ action, screenshotId: uuid(5) })).toBe(true);
    expect(fits({ action })).toBe(false);
    expect(fits({ action, outcome: 'skipped' })).toBe(true);
    expect(fits({ index: BROWSER_LIMITS.steps })).toBe(false);
  });

  it('can be paused only while it runs', () => {
    expect(canTransitionJob('running', 'paused')).toBe(true);
    expect(canTransitionJob('paused', 'running')).toBe(true);
    expect(canTransitionJob('paused', 'cancelled')).toBe(true);
    expect(canTransitionJob('paused', 'completed')).toBe(false);
    expect(canTransitionJob('queued', 'paused')).toBe(false);
    expect(canTransitionJob('waiting_approval', 'paused')).toBe(false);
    expect(isTerminalJobStatus('paused')).toBe(false);
  });

  it('sends its plan, its log and its pauses as events', () => {
    const envelope = { runId: uuid(1), seq: 1, timestamp: at };
    const step = { index: 0, action: open, outcome: 'done', reason: null, screenshotId: null };
    const toolCallId = uuid(2);
    for (const body of [
      {
        kind: 'browser.planned',
        payload: { toolCallId, steps: [{ action: open, needsApproval: false }] },
      },
      { kind: 'browser.step', payload: { toolCallId, step } },
      { kind: 'run.paused', payload: { expiresAt: at } },
      { kind: 'run.resumed', payload: {} },
    ]) {
      expect(accepts(RunEventSchema, { ...envelope, ...body })).toBe(true);
      expect(accepts(RunEventSchema, { ...envelope, ...body, more: 1 })).toBe(false);
    }
  });
});

describe('a schedule', () => {
  const schedule = {
    id: uuid(1),
    workflowId: uuid(2),
    input: '',
    recurrence: { type: 'weekly', weekdays: [1, 5] },
    time: '07:30',
    timeZone: 'Asia/Jakarta',
    isActive: true,
    openAfter: at,
    createdAt: at,
    updatedAt: at,
  };
  const fits = (change: object): boolean => accepts(ScheduleSchema, { ...schedule, ...change });

  it('has a real time, a real date and a named time zone', () => {
    expect(fits({})).toBe(true);
    for (const time of ['24:00', '7:30', '07:60', '07:30:00']) expect(fits({ time })).toBe(false);
    for (const timeZone of ['UTC', 'America/New_York', 'America/Argentina/Buenos_Aires']) {
      expect(fits({ timeZone })).toBe(true);
    }
    for (const timeZone of ['+07:00', 'Asia/Atlantis', '', 'WIB jam 7']) {
      expect(fits({ timeZone })).toBe(false);
    }
    expect(fits({ recurrence: { type: 'once', date: '2028-02-29' } })).toBe(true);
    expect(fits({ recurrence: { type: 'once', date: '2027-02-29' } })).toBe(false);
  });

  it('names each weekday once', () => {
    for (const weekdays of [[], [0], [8], [1, 1], [1.5]]) {
      expect(fits({ recurrence: { type: 'weekly', weekdays } })).toBe(false);
    }
  });

  const skipped = {
    scheduleId: uuid(1),
    dueAt: at,
    outcome: 'skipped',
    workflowRunId: null,
    maxCharge: null,
    decidedAt: at,
  };

  it('has a run and an accepted cost exactly for a time that was started', () => {
    const run = { workflowRunId: uuid(3), maxCharge: credits(10) };
    expect(accepts(OccurrenceSchema, skipped)).toBe(true);
    expect(accepts(OccurrenceSchema, { ...skipped, ...run })).toBe(false);
    expect(accepts(OccurrenceSchema, { ...skipped, ...run, outcome: 'started' })).toBe(true);
    for (const missing of ['workflowRunId', 'maxCharge']) {
      expect(
        accepts(OccurrenceSchema, { ...skipped, ...run, outcome: 'started', [missing]: null }),
      ).toBe(false);
    }
  });

  it('never leads to real cost', () => {
    const maxCharge = { kind: 'real', currency: 'IDR', amountMicroIdr: 0 };
    const started = { ...skipped, outcome: 'started', workflowRunId: uuid(3), maxCharge };
    expect(accepts(OccurrenceSchema, started)).toBe(false);
  });

  describe('a decision', () => {
    const before = '2026-12-26T09:00:00.000Z';
    const step = {
      id: uuid(20),
      title: 'Tanya',
      dependsOn: [],
      kind: 'task',
      taskType: 'ask',
      modelId: 'a',
      prompt: [{ type: 'text', text: 'Halo' }],
    };
    const workflow = WorkflowSchema.parse({
      id: uuid(2),
      title: 'Alur',
      steps: [step],
      createdAt: before,
      updatedAt: before,
    });
    // Only what the rule reads. The store checks the whole run with its schema.
    const run = {
      id: uuid(3),
      revision: 1,
      workflow,
      input: '',
      maxCharge: credits(10),
    } as unknown as WorkflowRun;
    const stored = {
      schedule: ScheduleSchema.parse({ ...schedule, openAfter: before }),
      workflow,
    };
    const start = OccurrenceSchema.parse({
      ...skipped,
      outcome: 'started',
      workflowRunId: run.id,
      maxCharge: credits(10),
    });
    const skip = OccurrenceSchema.parse(skipped);
    const isOpen = (openAfter: string, occurrence = start) =>
      isOpenDecision(
        { ...stored, schedule: { ...stored.schedule, openAfter } },
        occurrence,
        occurrence === start ? run : undefined,
        at,
      );

    it('is open only after the last decided time and once its time has come', () => {
      expect(isOpen(before)).toBe(true);
      expect(isOpen(before, skip)).toBe(true);
      // Decided, whether or not the history still has the entry.
      expect(isOpen(at)).toBe(false);
      expect(isOpen(at, skip)).toBe(false);
      expect(isOpen('2027-01-01T00:00:00.000Z')).toBe(false);
      expect(isOpenDecision(stored, start, run, '2026-12-26T09:59:59.999Z')).toBe(false);
      const off = { ...stored, schedule: { ...stored.schedule, isActive: false } };
      expect(isOpenDecision(off, start, run, at)).toBe(false);
    });

    it('starts only a new run of the stored workflow with exactly the accepted cost', () => {
      const fits = (change: object, occurrence = start) =>
        isOpenDecision(stored, occurrence, { ...run, ...change }, at);
      expect(fits({})).toBe(true);
      expect(fits({ id: uuid(4) })).toBe(false);
      expect(fits({ revision: 2 })).toBe(false);
      expect(fits({ input: 'lain' })).toBe(false);
      expect(fits({ maxCharge: credits(11) })).toBe(false);
      expect(fits({ workflow: { ...workflow, title: 'Lain' } })).toBe(false);
      expect(fits({}, skip)).toBe(false);
      expect(isOpenDecision(stored, start, undefined, at)).toBe(false);
      expect(fits({}, { ...start, scheduleId: uuid(8) })).toBe(false);
      const other = { ...stored, workflow: { ...workflow, id: uuid(9) } };
      expect(isOpenDecision(other, start, run, at)).toBe(false);
    });
  });

  it('decides each time once, however it is written', () => {
    expect(accepts(OccurrenceListSchema, [skipped, { ...skipped, scheduleId: uuid(9) }])).toBe(
      true,
    );
    const same = { ...skipped, dueAt: '2026-12-26T10:00:00Z', outcome: 'missed' };
    expect(accepts(OccurrenceListSchema, [skipped, same])).toBe(false);
  });
});

it('a stored answer can say what it cost, and one from before says nothing', () => {
  const answer = {
    id: uuid(1),
    conversationId: uuid(2),
    role: 'assistant',
    contentParts: [{ type: 'text', text: 'Halo' }],
    createdAt: at,
    parentId: null,
    modelId: 'a',
    mode: 'mock',
  };
  expect(MessageSchema.parse(answer)).not.toHaveProperty('charge');
  for (const amount of [0, 5]) {
    const charge = credits(amount);
    expect(MessageSchema.parse({ ...answer, charge }).charge).toEqual(charge);
  }
  const fits = (change: object) => accepts(MessageSchema, { ...answer, ...change });
  const real = { kind: 'real', currency: 'IDR', amountMicroIdr: 0 };
  for (const change of [
    { ending: 'stopped' },
    { ending: 'failed' },
    { role: 'user', modelId: null },
    { role: 'tool' },
    { role: 'system' },
    { mode: 'local' },
    { mode: 'live' },
    { charge: real },
  ]) {
    expect(fits({ charge: credits(5), ...change })).toBe(false);
  }
  expect(fits({ mode: 'live', charge: real })).toBe(true);
});
