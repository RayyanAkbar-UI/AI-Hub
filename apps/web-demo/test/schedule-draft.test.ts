import { SCHEDULE_LIMITS, WorkflowSchema, type Schedule } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import { createMemoryStateStore, createMockClient } from '@ai-hub/mock-client';
import { describe, expect, it } from 'vitest';
import { openSinceAfter } from '../src/open-since.ts';
import { parseRoute, routeHref } from '../src/route.ts';
import {
  newScheduleDraft,
  scheduleDraftOf,
  scheduleFaultsOf,
  scheduleOf,
  timingOf,
  type ScheduleDraft,
} from '../src/schedule-draft.ts';
import { momentText, ruleText, scheduleName, weekdayName, zoneText } from '../src/schedule-text.ts';

const NOW = '2026-12-26T01:00:00.000Z';
const STEP = '00000000-0000-4000-8000-000000000001';
const EPOCH = '00000000-0000-4000-8000-000000000002';

const workflowOf = (withInput: boolean) =>
  WorkflowSchema.parse({
    id: crypto.randomUUID(),
    title: 'Laporan',
    steps: [
      {
        id: STEP,
        kind: 'task',
        title: 'L1',
        dependsOn: [],
        taskType: 'ask',
        modelId: 'mock-model-a',
        prompt: [{ type: 'text', text: 'Tulis' }, ...(withInput ? [{ type: 'input' }] : [])],
      },
    ],
    createdAt: NOW,
    updatedAt: NOW,
  });
const plain = workflowOf(false);
const asking = workflowOf(true);
const draftOf = (change: Partial<ScheduleDraft> = {}): ScheduleDraft => ({
  ...newScheduleDraft(plain.id, new Date(NOW)),
  timeZone: 'Asia/Jakarta',
  ...change,
});

describe('a schedule draft', () => {
  it('begins with something that can be saved', () => {
    const draft = newScheduleDraft(plain.id, new Date(NOW));
    expect(scheduleFaultsOf(draft, plain, NOW)).toEqual([]);
    expect(draft.date).toMatch(/^2026-12-2[67]$/);
  });

  it.each([
    ['workflow', {}, undefined],
    ['input', { input: ' ' }, asking],
    ['date', { repeat: 'once', date: '' }, plain],
    ['days', { repeat: 'weekly' }, plain],
    ['time', { time: '' }, plain],
    ['past', { repeat: 'once', date: '2026-12-26', time: '08:00' }, plain],
    ['other', { timeZone: 'Nowhere/Town' }, plain],
  ] as const)('names the fault: %s', (fault, change, workflow) => {
    expect(scheduleFaultsOf(draftOf(change), workflow, NOW)).toEqual([fault]);
  });

  it('accepts a time one minute from now, and not the present one', () => {
    const at = (time: string) =>
      scheduleFaultsOf(draftOf({ repeat: 'once', date: '2026-12-26', time }), plain, NOW);
    expect(at('08:01')).toEqual([]);
    expect(at('08:00')).toEqual(['past']);
  });

  it('stores an input only for a workflow that uses one', () => {
    const draft = draftOf({ input: 'Kopi' });
    expect(scheduleOf(draft, asking, NOW)?.input).toBe('Kopi');
    expect(scheduleOf(draft, plain, NOW)?.input).toBe('');
  });

  it.each([
    { type: 'once', date: '2027-01-02' },
    { type: 'daily' },
    { type: 'weekly', weekdays: [1, 5] },
  ] as const)('keeps a stored schedule: $type', (recurrence) => {
    const stored: Schedule = {
      id: crypto.randomUUID(),
      workflowId: asking.id,
      input: 'Kopi',
      recurrence: recurrence.type === 'weekly' ? { type: 'weekly', weekdays: [1, 5] } : recurrence,
      time: '17:30',
      timeZone: 'Asia/Makassar',
      isActive: false,
      openAfter: NOW,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
    };
    const draft = scheduleDraftOf(stored, new Date(NOW));
    expect(scheduleOf(draft, asking, NOW)).toEqual({ ...stored, updatedAt: NOW });
    expect(timingOf(draft)).toEqual({
      recurrence: stored.recurrence,
      time: '17:30',
      timeZone: 'Asia/Makassar',
    });
  });

  it('is accepted by the store up to the limit', async () => {
    const client = createMockClient({ store: createMemoryStateStore() });
    const { epoch } = await client.loadState();
    await client.workflows?.save({ workflow: plain, epoch });
    for (let count = 0; count < SCHEDULE_LIMITS.schedules; count += 1) {
      const schedule = scheduleOf(draftOf(), plain, NOW);
      if (!schedule) throw new Error('The draft has no fault');
      await client.schedules?.save({ schedule, epoch });
    }
    expect((await client.loadState()).schedules).toHaveLength(SCHEDULE_LIMITS.schedules);
  });
});

describe('the words of a schedule', () => {
  const weekly = {
    recurrence: { type: 'weekly' as const, weekdays: [5, 1, 3] },
    time: '08:05',
    timeZone: 'Asia/Jakarta',
  };

  it('follow the language', () => {
    const id = createTranslator('id');
    const en = createTranslator('en');
    expect(ruleText(id, 'id', weekly)).toBe('Setiap Senin, Rabu, dan Jumat pukul 08.05');
    expect(ruleText(en, 'en', weekly)).toBe('Every Monday, Wednesday, and Friday at 08:05 AM');
    const once = { ...weekly, recurrence: { type: 'once' as const, date: '2027-01-02' } };
    expect(ruleText(id, 'id', once)).toBe('Satu kali, Sabtu, 02 Januari 2027, pukul 08.05');
    expect(ruleText(en, 'en', once)).toBe('Once, on Saturday, January 2, 2027 at 08:05 AM');
    const schedule = scheduleOf(draftOf(), plain, NOW);
    expect(schedule && scheduleName(id, 'id', schedule, 'Laporan')).toBe(
      'Laporan (Setiap hari pukul 08.00)',
    );
  });

  it('name the days as the contract counts them', () => {
    expect([1, 7].map((day) => weekdayName('id', day))).toEqual(['Senin', 'Minggu']);
  });

  it('name the time zone, and only its address if it has no name', () => {
    expect(zoneText('id', 'Asia/Jakarta')).toBe('Asia/Jakarta (Waktu Indonesia Barat)');
    expect(zoneText('en', 'Etc/GMT-3')).toBe('Etc/GMT-3');
    expect(momentText('id', NOW, 'Asia/Jakarta')).toMatch(/^Sab, 26 Des 2026.*08\.00 WIB$/);
  });
});

describe('since when AI Hub is open', () => {
  const since = '2026-12-26T00:00:00.000Z';
  const kept = (change: object = {}): string =>
    JSON.stringify({ epoch: EPOCH, openSince: since, leftAt: NOW, ...change });
  const after = (ms: number): Date => new Date(Date.parse(NOW) + ms);

  it('stays the same over a reload', () => {
    expect(openSinceAfter(kept(), EPOCH, after(0))).toBe(since);
    expect(openSinceAfter(kept(), EPOCH, after(30_000))).toBe(since);
  });

  it.each([
    ['the page was away for longer', kept(), 30_001],
    ['the clock was set back', kept(), -1],
    ['the data belongs to someone else', kept({ epoch: STEP }), 1],
    ['the entry contradicts itself', kept({ openSince: '2027-01-01T00:00:00.000Z' }), 1],
    ['a time is missing', kept({ leftAt: undefined }), 1],
    ['it is not from AI Hub', 'x', 1],
    ['it is empty', 'null', 1],
    ['there is none', null, 1],
  ])('begins anew if %s', (_, stored, ms) => {
    expect(openSinceAfter(stored, EPOCH, after(ms))).toBe(after(ms).toISOString());
  });
});

describe('the addresses of schedules', () => {
  it.each([
    { view: 'schedules', page: 'list', id: null, dueAt: null },
    { view: 'schedules', page: 'new', id: null, dueAt: null },
    { view: 'schedules', page: 'new', id: STEP, dueAt: null },
    { view: 'schedules', page: 'edit', id: STEP, dueAt: null },
    { view: 'schedules', page: 'due', id: STEP, dueAt: Date.parse(NOW) },
  ] as const)('lead back: $page $id', (route) => {
    expect(parseRoute(routeHref(route))).toEqual(route);
  });

  it.each([
    '#schedules/edit',
    `#schedules/due/${STEP}`,
    `#schedules/due/${STEP}/x`,
    '#schedules/y',
  ])('show the list if something is missing: %s', (hash) => {
    expect(parseRoute(hash)).toMatchObject({ view: 'schedules', page: 'list' });
  });
});
