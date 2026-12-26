import type { Schedule, Uuid } from '@ai-hub/contracts';
import { createMemoryStateStore, createMockClient, type StateStore } from '@ai-hub/mock-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWorkflowRunner,
  watchSchedules,
  type OpenTime,
  type ScheduleWatch,
} from '../src/index.ts';
import { approvalStep, createLocks, credits, ids, workflowOf } from './support.ts';

const START = '2026-12-26T12:00:00.000Z';
/** 07:00 in Jakarta. */
const day = (n: number): string => `2026-12-${n}T00:00:00.000Z`;
const workflow = workflowOf(approvalStep(ids.first));
const SCHEDULE: Uuid = '00000000-0000-4000-8000-0000000000aa';
const schedule: Schedule = {
  id: SCHEDULE,
  workflowId: workflow.id,
  input: '',
  recurrence: { type: 'daily' },
  time: '07:00',
  timeZone: 'Asia/Jakarta',
  isActive: true,
  openAfter: START,
  createdAt: START,
  updatedAt: START,
};
const at = (dueAt: string): OpenTime[] => [{ scheduleId: SCHEDULE, dueAt }];

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(START) });
});
afterEach(() => {
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(20_000);
const setClock = async (now: string) => {
  vi.setSystemTime(now);
  await settle();
};

const setUp = async () => {
  const store = createMemoryStateStore();
  const locks = createLocks();
  const openTab = (openSince?: string, of: StateStore = store) => {
    const client = createMockClient({ store: of });
    const owner = {};
    const shown: (readonly OpenTime[])[] = [];
    const tabLocks = locks.forTab(owner);
    const watch: ScheduleWatch = watchSchedules({
      client,
      locks: tabLocks,
      now: () => new Date(),
      onOpen: (times) => shown.push(times),
      ...(openSince !== undefined && { openSince }),
    });
    const runner = createWorkflowRunner({
      client,
      locks: tabLocks,
      now: () => new Date(),
      newId: () => crypto.randomUUID(),
      language: () => ({ uiLocale: 'id', responseLanguage: 'auto' }),
      costOf: client.costOf,
    });
    /** A second client stands for the state in the other tabs. */
    const refresh = () => client.loadState();
    return { client, shown, watch, runner, refresh };
  };
  const tab = openTab();
  const { epoch } = await tab.client.loadState();
  await tab.client.workflows?.save({ workflow, epoch });
  await tab.client.schedules?.save({ schedule, epoch });
  const state = () => tab.client.loadState();
  const outcomes = async () =>
    (await state()).occurrences.map(({ dueAt, outcome }) => [dueAt, outcome]);
  return { ...tab, openTab, epoch, state, outcomes, store };
};

describe('watching the schedules', () => {
  it('asks when a time comes and starts nothing', async () => {
    const { shown, state, watch } = await setUp();
    await settle();
    expect(shown).toEqual([[]]);
    await setClock('2026-12-27T00:00:01.000Z');
    expect(shown).toEqual([[], at(day(27))]);
    // Hours later, nothing has happened.
    await setClock('2026-12-27T06:00:00.000Z');
    expect(shown).toHaveLength(2);
    expect(await state()).toMatchObject({ workflowRuns: [], occurrences: [], messages: [] });
    watch.close();
  });

  it('stores a run with its decision, once, and stops asking in every tab', async () => {
    const { runner, openTab, epoch, state, shown } = await setUp();
    const other = openTab();
    await setClock('2026-12-27T00:00:01.000Z');
    const start = {
      workflow,
      input: '',
      maxCharge: credits(10),
      planned: { scheduleId: SCHEDULE, dueAt: day(27) },
      epoch,
    };
    const run = await runner.create(start);
    await expect(other.runner.create(start)).rejects.toMatchObject({
      data: { details: { reason: 'already_decided' } },
    });
    await other.refresh();
    expect((await state()).workflowRuns).toEqual([run]);
    expect((await state()).occurrences).toMatchObject([
      { outcome: 'started', workflowRunId: run.id, maxCharge: credits(10) },
    ]);
    expect(shown.at(-1)).toEqual([]);
    expect(other.shown.at(-1)).toEqual([]);
  });

  it('records what was missed while AI Hub was closed, once, also after weeks', async () => {
    const { watch, openTab, outcomes } = await setUp();
    watch.close();
    await setClock('2026-12-29T05:00:00.000Z');
    expect(await outcomes()).toEqual([]);
    const tabs = [openTab(), openTab()];
    await settle();
    const missed = [27, 28, 29].map((n) => [day(n), 'missed']);
    expect(await outcomes()).toEqual(missed);
    for (const { shown, watch: one } of tabs) {
      expect(shown.flat()).toEqual([]);
      one.close();
    }
    await setClock('2027-02-20T05:00:00.000Z');
    openTab();
    openTab();
    await settle();
    await settle();
    // Only the last ten of the 53 days are listed. The others do not open again either.
    const all = await outcomes();
    expect(all).toHaveLength(13);
    expect(all.at(-1)).toEqual(['2027-02-20T00:00:00.000Z', 'missed']);
  });

  it('records the time before if the next one has come without an answer', async () => {
    const { shown, outcomes } = await setUp();
    await setClock('2026-12-27T01:00:00.000Z');
    await setClock('2026-12-28T01:00:00.000Z');
    expect(shown.at(-1)).toEqual(at(day(28)));
    expect(await outcomes()).toEqual([[day(27), 'missed']]);
  });

  it('loses no missed time if a newer decision is stored before the late write', async () => {
    const { store, watch, openTab, outcomes } = await setUp();
    watch.close();
    await setClock('2026-12-27T23:59:00.000Z');
    // This tab records what was missed, but its writes are held.
    const held = Promise.withResolvers<undefined>();
    let isHeld = false;
    const slow: StateStore = {
      read: () => store.read(),
      update: async (change) => {
        isHeld = true;
        await held.promise;
        await store.update(change);
      },
    };
    const late = openTab(undefined, slow);
    const other = openTab();
    const { epoch } = await other.refresh();
    await setClock('2026-12-28T00:00:30.000Z');
    expect(isHeld).toBe(true);
    expect(other.shown.at(-1)).toEqual(at(day(28)));
    const planned = { scheduleId: SCHEDULE, dueAt: day(28) };
    await other.runner.create({ workflow, input: '', maxCharge: credits(10), planned, epoch });
    held.resolve(undefined);
    await settle();
    await late.refresh();
    expect(await outcomes()).toEqual([
      [day(27), 'missed'],
      [day(28), 'started'],
    ]);
  });

  it('refuses yesterday from a tab that slept', async () => {
    const { store, runner, watch, epoch, state } = await setUp();
    await setClock('2026-12-27T00:01:00.000Z');
    watch.close();
    vi.setSystemTime('2026-12-28T00:01:00.000Z');
    const before = await store.read();
    const planned = { scheduleId: SCHEDULE, dueAt: day(27) };
    await expect(
      runner.create({ workflow, input: '', maxCharge: credits(10), planned, epoch }),
    ).rejects.toMatchObject({ data: { details: { reason: 'superseded' } } });
    expect(await store.read()).toEqual(before);
    expect((await state()).workflowRuns).toEqual([]);
  });

  it('does not take the question away when another tab opens later', async () => {
    const { shown, watch, openTab, outcomes } = await setUp();
    await setClock('2026-12-27T00:01:00.000Z');
    const late = openTab();
    await settle();
    expect(shown.at(-1)).toEqual(at(day(27)));
    expect(late.shown).toEqual([[]]);
    expect(await outcomes()).toEqual([]);
    // Nobody can answer any more once the tab that asked is closed.
    watch.close();
    await settle();
    expect(await outcomes()).toEqual([[day(27), 'missed']]);
  });

  it('asks again after a reload if the page has kept since when it is open', async () => {
    const { watch, openTab } = await setUp();
    await setClock('2026-12-27T00:01:00.000Z');
    watch.close();
    const reloaded = openTab(START);
    await settle();
    expect(reloaded.shown.at(-1)).toEqual(at(day(27)));
  });

  it('starts and asks nothing twice if the clock of the computer changes', async () => {
    const { shown, client, epoch, outcomes } = await setUp();
    await setClock('2026-12-27T00:01:00.000Z');
    await client.schedules?.decide({
      occurrence: {
        scheduleId: SCHEDULE,
        dueAt: day(27),
        outcome: 'skipped',
        workflowRunId: null,
        maxCharge: null,
        decidedAt: START,
      },
      epoch,
    });
    const count = shown.length;
    await setClock('2026-12-26T23:00:00.000Z');
    await setClock('2026-12-27T00:30:00.000Z');
    expect(shown).toHaveLength(count);
    expect(await outcomes()).toEqual([[day(27), 'skipped']]);
  });

  it('still asks if the clock was wrong when the page was opened', async () => {
    const { watch, openTab, outcomes } = await setUp();
    watch.close();
    vi.setSystemTime('2026-12-26T23:50:00.000Z');
    const early = openTab('2026-12-27T01:00:00.000Z');
    await settle();
    await setClock('2026-12-27T00:01:00.000Z');
    expect(early.shown.at(-1)).toEqual(at(day(27)));
    expect(await outcomes()).toEqual([]);
  });

  it('goes on after a reset and tries again after a failed write', async () => {
    const { watch, store, openTab, client, outcomes } = await setUp();
    watch.close();
    await setClock('2026-12-27T05:00:00.000Z');
    let isBroken = true;
    const flaky: StateStore = {
      read: () => store.read(),
      update: (change) =>
        isBroken ? Promise.reject(new Error('The disk is full')) : store.update(change),
    };
    const tab = openTab(undefined, flaky);
    await settle();
    expect(await outcomes()).toEqual([]);
    isBroken = false;
    await settle();
    expect(await outcomes()).toEqual([[day(27), 'missed']]);

    const { epoch } = await tab.client.resetState();
    await client.loadState();
    await client.workflows?.save({ workflow, epoch });
    await client.schedules?.save({ schedule, epoch });
    await tab.refresh();
    await setClock('2026-12-28T00:01:00.000Z');
    expect(tab.shown.at(-1)).toEqual(at(day(28)));
  });
});
