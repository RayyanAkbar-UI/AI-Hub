import {
  LocalStateSchema,
  SCHEDULE_LIMITS,
  simulatedCredits,
  WORKFLOW_LIMITS,
  type AiHubClient,
  type Charge,
  type Occurrence,
  type Schedule,
  type Uuid,
  type Workflow,
  type WorkflowRun,
} from '@ai-hub/contracts';
import { MISSED_LIMIT, nextTimes } from '@ai-hub/workflow';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import {
  createIndexedDbStateStore,
  createMemoryStateStore,
  createMockClient,
  type StateStore,
} from '../src/index.ts';

const START = '2026-12-26T12:00:00.000Z';
/** 07:00 in Jakarta. */
const day = (n: number): string => `2026-12-${n}T00:00:00.000Z`;
const STEP = '00000000-0000-4000-8000-000000000001';

const workflowOf = (id: Uuid = crypto.randomUUID()): Workflow => ({
  id,
  title: 'Report',
  steps: [{ id: STEP, kind: 'approval', title: 'Go on?', dependsOn: [] }],
  createdAt: START,
  updatedAt: START,
});
const scheduleOf = (workflowId: Uuid, change: Partial<Schedule> = {}): Schedule => ({
  id: crypto.randomUUID(),
  workflowId,
  input: 'Sales',
  recurrence: { type: 'daily' },
  time: '07:00',
  timeZone: 'Asia/Jakarta',
  isActive: true,
  openAfter: START,
  createdAt: START,
  updatedAt: START,
  ...change,
});
const ten: Charge = { kind: 'simulated', simulatedCredits: simulatedCredits(10) };
const runOf = (workflow: Workflow, change: Partial<WorkflowRun> = {}): WorkflowRun => ({
  id: crypto.randomUUID(),
  workflow,
  input: 'Sales',
  conversationId: null,
  status: 'running',
  steps: [
    {
      stepId: STEP,
      status: 'pending',
      request: null,
      runId: null,
      messageId: null,
      charge: null,
      errorCode: null,
    },
  ],
  maxCharge: ten,
  revision: 1,
  createdAt: START,
  updatedAt: START,
  finishedAt: null,
  ...change,
});
const without = (
  scheduleId: Uuid,
  dueAt: string,
  outcome: 'skipped' | 'missed' = 'skipped',
): Occurrence => ({
  scheduleId,
  dueAt,
  outcome,
  workflowRunId: null,
  maxCharge: null,
  decidedAt: START,
});
/** The run is made for this time, unless the test says when it was made. */
const startOf = (scheduleId: Uuid, dueAt: string, given: WorkflowRun, createdAt = dueAt) => {
  const run = { ...given, createdAt };
  return { occurrence: occurrenceOf(scheduleId, dueAt, run), run };
};
const occurrenceOf = (scheduleId: Uuid, dueAt: string, run: WorkflowRun): Occurrence => ({
  ...without(scheduleId, dueAt),
  outcome: 'started',
  workflowRunId: run.id,
  maxCharge: run.maxCharge,
});
const refused = (reason: string) => ({ data: { code: 'INVALID_INPUT', details: { reason } } });

const open = (store: StateStore, clock: { now: string }) => {
  const client: AiHubClient = createMockClient({ store, now: () => new Date(clock.now) });
  const { schedules, workflows } = client;
  if (!schedules || !workflows) throw new Error('The demo stores schedules');
  return { client, schedules, workflows };
};
const setUp = async (store: StateStore = createMemoryStateStore()) => {
  const clock = { now: START };
  const tab = open(store, clock);
  const { epoch } = await tab.client.loadState();
  const workflow = workflowOf();
  await tab.workflows.save({ workflow, epoch });
  const schedule = scheduleOf(workflow.id);
  await tab.schedules.save({ schedule, epoch });
  const state = () => tab.client.loadState();
  const stored = async () => (await state()).schedules[0];
  return { ...tab, epoch, store, clock, workflow, schedule, state, stored };
};

describe('saving a schedule', () => {
  it('is open only from now on, whatever the page says', async () => {
    const { schedules, epoch, schedule, stored, clock } = await setUp();
    await schedules.save({ schedule: { ...schedule, openAfter: day(20) }, epoch });
    expect(await stored()).toMatchObject({ openAfter: START });
    clock.now = day(27);
    await schedules.save({
      schedule: { ...schedule, time: '08:00', openAfter: day(20), createdAt: day(27) },
      epoch,
    });
    expect(await stored()).toMatchObject({
      time: '08:00',
      openAfter: day(27),
      createdAt: START,
    });
  });

  it('needs a stored workflow and has a limit', async () => {
    const { schedules, epoch, workflow, state } = await setUp();
    await expect(
      schedules.save({ schedule: scheduleOf(crypto.randomUUID()), epoch }),
    ).rejects.toMatchObject(refused('unknown_workflow'));
    for (let count = 1; count < SCHEDULE_LIMITS.schedules; count += 1) {
      await schedules.save({ schedule: scheduleOf(workflow.id), epoch });
    }
    await expect(
      schedules.save({ schedule: scheduleOf(workflow.id), epoch }),
    ).rejects.toMatchObject(refused('too_many'));
    const { schedules: all } = await state();
    expect(all).toHaveLength(SCHEDULE_LIMITS.schedules);
    // An existing one can still change.
    const [first] = all;
    if (!first) throw new Error('No schedule');
    await schedules.save({ schedule: { ...first, isActive: false }, epoch });
    await expect(
      schedules.save({ schedule: { ...first, time: '25:00' }, epoch }),
    ).rejects.toMatchObject({ data: { code: 'INVALID_INPUT' } });
  });
});

describe('a schedule that another tab has changed', () => {
  it('is not replaced by an editor that has not seen the change', async () => {
    const { schedules, epoch, schedule, stored, state } = await setUp();
    const seen = schedule.updatedAt;
    const theirs = { ...schedule, input: 'Theirs', updatedAt: day(27) };
    await schedules.save({ schedule: theirs, replaces: seen, epoch });
    const mine = { ...schedule, input: 'Mine', updatedAt: day(28) };
    await expect(schedules.save({ schedule: mine, replaces: seen, epoch })).rejects.toMatchObject(
      refused('schedule_changed'),
    );
    expect(await stored()).toMatchObject({ input: 'Theirs' });
    // Whoever has seen it can decide to replace it.
    await schedules.save({ schedule: mine, replaces: day(27), epoch });
    expect(await stored()).toMatchObject({ input: 'Mine' });

    await schedules.delete({ id: schedule.id, epoch });
    await expect(
      schedules.save({ schedule: mine, replaces: day(28), epoch }),
    ).rejects.toMatchObject(refused('schedule_changed'));
    expect((await state()).schedules).toEqual([]);
    await schedules.save({ schedule: mine, replaces: null, epoch });
    expect((await state()).schedules).toHaveLength(1);
  });

  it.each([
    ['within one tick of the clock', START],
    ['after the clock was set back', '2026-12-25T12:00:00.000Z'],
  ])('is another version, also if it was changed %s', async (_, now) => {
    const { schedules, epoch, schedule, stored, clock } = await setUp();
    clock.now = now;
    const seen = [schedule.updatedAt];
    const theirs = { ...schedule, input: 'Theirs', updatedAt: now };
    const changes = [
      () => schedules.save({ schedule: theirs, replaces: schedule.updatedAt, epoch }),
      () => schedules.setActive({ id: schedule.id, isActive: false, epoch }),
      () => schedules.save({ schedule: theirs, epoch }),
    ];
    for (const change of changes) {
      await change();
      const current = await stored();
      // No version that somebody has seen before can replace this one.
      for (const old of seen) {
        await expect(
          schedules.save({ schedule: { ...schedule, updatedAt: now }, replaces: old, epoch }),
        ).rejects.toMatchObject(refused('schedule_changed'));
      }
      expect(await stored()).toEqual(current);
      seen.push(String(current?.updatedAt));
    }
    expect(seen).toEqual(seen.toSorted());
    expect(new Set(seen).size).toBe(4);
    // Whoever has seen the last one still can.
    await schedules.save({ schedule: theirs, replaces: String(seen.at(-1)), epoch });
    expect(await stored()).toMatchObject({ input: 'Theirs' });
  });

  it('keeps every other field when it is switched, and records what was missed', async () => {
    const { schedules, epoch, schedule, stored, state, clock } = await setUp();
    await schedules.save({
      schedule: { ...schedule, input: 'Theirs', time: '07:00', updatedAt: START },
      epoch,
    });
    clock.now = '2026-12-27T00:05:00.000Z';
    await schedules.setActive({ id: schedule.id, isActive: false, epoch });
    const off = await stored();
    expect(off).toEqual({
      ...schedule,
      input: 'Theirs',
      isActive: false,
      openAfter: clock.now,
      updatedAt: clock.now,
    });
    expect((await state()).occurrences).toMatchObject([{ dueAt: day(27), outcome: 'missed' }]);
    // The same again changes nothing, whenever it comes.
    clock.now = '2026-12-28T00:05:00.000Z';
    await schedules.setActive({ id: schedule.id, isActive: false, epoch });
    expect(await stored()).toEqual(off);
  });

  it('opens no old time when it is switched on, also with a clock that was set back', async () => {
    const { schedules, epoch, schedule, stored, clock } = await setUp();
    clock.now = '2026-12-28T00:05:00.000Z';
    await schedules.setActive({ id: schedule.id, isActive: false, epoch });
    clock.now = START;
    await schedules.setActive({ id: schedule.id, isActive: true, epoch });
    expect(await stored()).toMatchObject({ isActive: true, openAfter: '2026-12-28T00:05:00.000Z' });
  });

  it('does not come back when it is switched', async () => {
    const { schedules, epoch, schedule, state } = await setUp();
    await schedules.delete({ id: schedule.id, epoch });
    for (const isActive of [true, false]) {
      await expect(schedules.setActive({ id: schedule.id, isActive, epoch })).rejects.toMatchObject(
        refused('unknown_schedule'),
      );
    }
    expect((await state()).schedules).toEqual([]);
  });

  it('loses nothing in any order of two tabs', async () => {
    for (let round = 0; round < 24; round += 1) {
      const factory = new IDBFactory();
      const setup = await setUp(createIndexedDbStateStore(factory));
      const { epoch, schedule, clock, state } = setup;
      const [first, second] = [1, 2].map(() => open(createIndexedDbStateStore(factory), clock));
      if (!first || !second) throw new Error('Two tabs');
      const isDeletion = round % 2 === 0;
      const wait = async (tab: typeof first, turns: number) => {
        for (let turn = 0; turn < turns; turn += 1) await tab.client.loadState();
      };
      const [switched] = await Promise.allSettled([
        wait(first, round % 5).then(() =>
          first.schedules.setActive({ id: schedule.id, isActive: false, epoch }),
        ),
        wait(second, round % 3).then(() =>
          isDeletion
            ? second.schedules.delete({ id: schedule.id, epoch })
            : second.schedules.save({
                schedule: { ...schedule, input: 'Theirs', updatedAt: day(27) },
                epoch,
              }),
        ),
      ]);
      const { schedules: left } = await state();
      if (isDeletion) {
        expect(left).toEqual([]);
        if (switched.status === 'rejected') {
          expect(switched.reason).toMatchObject(refused('unknown_schedule'));
        }
      } else expect(left).toMatchObject([{ input: 'Theirs' }]);
    }
  });
});

describe('deciding a planned time', () => {
  it('stores the decision and the run together and closes the time', async () => {
    const { schedules, epoch, workflow, schedule, state, clock } = await setUp();
    clock.now = '2026-12-27T00:05:00.000Z';
    const run = runOf(workflow);
    await schedules.decide({ ...startOf(schedule.id, day(27), run), epoch });
    const after = await state();
    expect(after.workflowRuns).toEqual([{ ...run, createdAt: day(27) }]);
    expect(after.occurrences).toEqual([
      {
        scheduleId: schedule.id,
        dueAt: day(27),
        outcome: 'started',
        workflowRunId: run.id,
        maxCharge: ten,
        // By the clock of the store, not of the page.
        decidedAt: clock.now,
      },
    ]);
    expect(after.schedules[0]?.openAfter).toBe(day(27));
    for (const again of [
      startOf(schedule.id, day(27), runOf(workflow)),
      { occurrence: without(schedule.id, '2026-12-27T00:00:00Z') },
      { occurrence: without(schedule.id, day(27), 'missed') },
    ]) {
      await expect(schedules.decide({ ...again, epoch })).rejects.toMatchObject(
        refused('already_decided'),
      );
    }
    expect(await state()).toEqual(after);
  });

  it('refuses everything that does not fit what is stored, and then stores nothing', async () => {
    const { schedules, epoch, workflow, schedule, state, clock } = await setUp();
    clock.now = '2026-12-27T00:05:00.000Z';
    const before = await state();
    const at = day(27);
    const good = startOf(schedule.id, at, runOf(workflow));
    const changed = (change: Partial<WorkflowRun>) =>
      startOf(schedule.id, at, runOf(workflow, change));
    const cases = {
      'a time that the schedule does not name': startOf(
        schedule.id,
        '2026-12-27T00:01:00.000Z',
        runOf(workflow),
      ),
      'a time that has not come': startOf(schedule.id, day(28), runOf(workflow)),
      'another workflow': changed({ workflow: workflowOf() }),
      'a changed workflow': changed({ workflow: { ...workflow, title: 'Other' } }),
      'another input': changed({ input: 'Other' }),
      'another cost': {
        ...good,
        run: {
          ...good.run,
          maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(11) } as const,
        },
      },
      'another run': { ...good, run: { ...good.run, id: crypto.randomUUID() } },
      'no run': { occurrence: good.occurrence },
      'a run for a skipped time': { occurrence: without(schedule.id, at), run: good.run },
      'a run that has gone on': changed({ revision: 2 }),
      'a run that has a decision': changed({
        status: 'waiting_approval',
        steps: good.run.steps.map((step) => ({ ...step, status: 'waiting_approval' })),
      }),
      'a run that cannot be read': { ...good, run: { ...good.run, steps: [] } },
      'an unknown schedule': startOf(crypto.randomUUID(), at, runOf(workflow)),
    };
    for (const [name, input] of Object.entries(cases)) {
      await expect(schedules.decide({ ...input, epoch }), name).rejects.toMatchObject({
        data: { code: 'INVALID_INPUT' },
      });
    }
    expect(await state()).toEqual(before);
    await schedules.decide({ ...good, epoch });
    expect((await state()).workflowRuns).toHaveLength(1);
  });

  it('refuses a run that exists or was started by an earlier time', async () => {
    const { schedules, workflows, epoch, workflow, schedule, state, clock } = await setUp();
    clock.now = '2026-12-27T00:05:00.000Z';
    const run = runOf(workflow);
    await workflows.saveRun({ run, epoch });
    const invalid = { data: { code: 'INVALID_INPUT' } };
    await expect(
      schedules.decide({ ...startOf(schedule.id, day(27), run), epoch }),
    ).rejects.toMatchObject(invalid);
    const second = runOf(workflow);
    await schedules.decide({ ...startOf(schedule.id, day(27), second), epoch });
    const ended: WorkflowRun = {
      ...second,
      createdAt: day(27),
      status: 'cancelled',
      steps: second.steps.map((step) => ({ ...step, status: 'skipped' })),
      revision: 2,
      finishedAt: START,
    };
    await workflows.saveRun({ run: ended, epoch });
    await workflows.deleteRun({ id: second.id, epoch });
    clock.now = '2026-12-28T00:05:00.000Z';
    await expect(
      schedules.decide({ ...startOf(schedule.id, day(28), second), epoch }),
    ).rejects.toMatchObject(invalid);
    // Not made for this time, whatever its ID is.
    for (const createdAt of ['2026-12-27T23:59:59.999Z', '2026-12-28T00:05:00.001Z']) {
      const other = startOf(schedule.id, day(28), runOf(workflow), createdAt);
      await expect(schedules.decide({ ...other, epoch })).rejects.toMatchObject(invalid);
    }
    expect((await state()).schedules[0]?.openAfter).toBe(day(27));
  });

  it('is refused while the schedule is off, and if there is no room for the run', async () => {
    const { schedules, workflows, epoch, workflow, schedule, state, clock } = await setUp();
    await schedules.save({ schedule: { ...schedule, isActive: false }, epoch });
    clock.now = '2026-12-27T00:05:00.000Z';
    const skip = { occurrence: without(schedule.id, day(27)), epoch };
    await expect(schedules.decide(skip)).rejects.toMatchObject(refused('schedule_changed'));
    // Turning it on again does not open what has passed.
    await schedules.save({ schedule, epoch });
    await expect(schedules.decide(skip)).rejects.toMatchObject(refused('already_decided'));

    for (let count = 0; count < WORKFLOW_LIMITS.runs; count += 1) {
      await workflows.saveRun({ run: runOf(workflow), epoch });
    }
    clock.now = '2026-12-28T00:05:00.000Z';
    await expect(
      schedules.decide({ ...startOf(schedule.id, day(28), runOf(workflow)), epoch }),
    ).rejects.toMatchObject(refused('too_many'));
    // The time stays open, so the person can still skip it.
    expect((await state()).occurrences).toEqual([]);
    await schedules.decide({ occurrence: without(schedule.id, day(28)), epoch });
  });

  it('keeps the last decided times, and one that was dropped does not open again', async () => {
    const { schedules, epoch, schedule, state, clock } = await setUp();
    const times = nextTimes(schedule, START, SCHEDULE_LIMITS.occurrences + 5);
    clock.now = '2028-01-01T00:00:00.000Z';
    for (const dueAt of times) {
      await schedules.decide({ occurrence: without(schedule.id, dueAt, 'missed'), epoch });
    }
    const { occurrences } = await state();
    expect(occurrences.map(({ dueAt }) => dueAt)).toEqual(times.slice(5));
    for (const dueAt of times.slice(0, 6)) {
      await expect(
        schedules.decide({ occurrence: without(schedule.id, dueAt), epoch }),
      ).rejects.toMatchObject(refused('already_decided'));
    }
  });
});

describe('a later time that has come', () => {
  it('ends the earlier one, also for a tab that slept and before anybody has recorded it', async () => {
    const { store, epoch, workflow, schedule, state, clock } = await setUp();
    const sleeping = open(store, clock);
    await sleeping.client.loadState();
    clock.now = '2026-12-28T00:00:00.000Z';
    const before = await state();
    for (const old of [
      startOf(schedule.id, day(27), runOf(workflow)),
      { occurrence: without(schedule.id, day(27)) },
    ]) {
      await expect(sleeping.schedules.decide({ ...old, epoch })).rejects.toMatchObject(
        refused('superseded'),
      );
    }
    // No run, no entry, and `openAfter` has not moved.
    expect(await state()).toEqual(before);
    await sleeping.schedules.decide({ occurrence: without(schedule.id, day(27), 'missed'), epoch });
    expect((await state()).occurrences).toMatchObject([{ dueAt: day(27), outcome: 'missed' }]);
  });

  it('records the earlier ones in the write that decides it', async () => {
    const { schedules, epoch, workflow, schedule, state, clock } = await setUp();
    clock.now = '2026-12-30T00:05:00.000Z';
    await schedules.decide({ ...startOf(schedule.id, day(30), runOf(workflow)), epoch });
    const expected = [
      [day(27), 'missed'],
      [day(28), 'missed'],
      [day(29), 'missed'],
      [day(30), 'started'],
    ];
    const outcomes = async () =>
      (await state()).occurrences.map(({ dueAt, outcome }) => [dueAt, outcome]);
    expect(await outcomes()).toEqual(expected);
    // The late write of another tab changes nothing.
    for (const n of [27, 28, 29]) {
      await expect(
        schedules.decide({ occurrence: without(schedule.id, day(n), 'missed'), epoch }),
      ).rejects.toMatchObject(refused('already_decided'));
    }
    expect(await outcomes()).toEqual(expected);
  });

  it('is recorded as missed if the schedule is saved before anybody has answered', async () => {
    const { schedules, epoch, schedule, state, clock } = await setUp();
    // Exactly at the planned time.
    clock.now = day(28);
    await schedules.save({ schedule: { ...schedule, time: '09:00' }, epoch });
    expect((await state()).occurrences).toMatchObject([
      { dueAt: day(27), outcome: 'missed' },
      { dueAt: day(28), outcome: 'missed' },
    ]);
    // Turning it off closes nothing more, and nothing is missed while it is off.
    await schedules.save({ schedule: { ...schedule, isActive: false }, epoch });
    clock.now = day(31);
    await schedules.save({ schedule, epoch });
    expect((await state()).occurrences).toHaveLength(2);
  });

  it('keeps the limit of missed times in one write', async () => {
    for (const outcome of ['missed', 'skipped'] as const) {
      const { schedules, epoch, schedule, state, clock } = await setUp();
      clock.now = '2027-02-01T00:00:00.000Z';
      await schedules.decide({ occurrence: without(schedule.id, clock.now, outcome), epoch });
      const { occurrences } = await state();
      expect(occurrences.filter((one) => one.outcome === 'missed')).toHaveLength(MISSED_LIMIT);
      expect(occurrences.at(-1)).toMatchObject({ dueAt: clock.now, outcome });
    }
  });
});

describe('a time never opens again', () => {
  /** Decides 28 December with the clock at that morning. */
  const decided = async () => {
    const setup = await setUp();
    setup.clock.now = '2026-12-28T00:05:00.000Z';
    await setup.schedules.decide({
      occurrence: without(setup.schedule.id, day(28)),
      epoch: setup.epoch,
    });
    return setup;
  };
  const expectClosed = async (setup: Awaited<ReturnType<typeof setUp>>, times: string[]) => {
    const { schedules, schedule, epoch, workflow } = setup;
    for (const dueAt of times) {
      await expect(
        schedules.decide({ ...startOf(schedule.id, dueAt, runOf(workflow)), epoch }),
      ).rejects.toMatchObject(refused('already_decided'));
    }
  };

  it('after an old tab saves what it still has on the screen', async () => {
    const setup = await decided();
    const { client, schedules } = open(setup.store, setup.clock);
    await client.loadState();
    await schedules.save({ schedule: { ...setup.schedule, input: 'Old' }, epoch: setup.epoch });
    await expectClosed(setup, [day(27), day(28)]);
    expect((await setup.stored())?.openAfter).toBe(setup.clock.now);
  });

  it('after the clock was set back and the schedule was saved again', async () => {
    const setup = await decided();
    setup.clock.now = '2026-12-26T13:00:00.000Z';
    await setup.schedules.save({ schedule: setup.schedule, epoch: setup.epoch });
    expect((await setup.stored())?.openAfter).toBe(day(28));
    setup.clock.now = '2026-12-28T00:10:00.000Z';
    await expectClosed(setup, [day(27), day(28)]);
  });

  it('after a change of the time zone or of the time', async () => {
    const setup = await decided();
    const { schedules, schedule, epoch, clock } = setup;
    // 07:00 in Makassar is an hour earlier, and 06:00 in Jakarta as well.
    for (const change of [{ timeZone: 'Asia/Makassar' }, { time: '06:00' }]) {
      await schedules.save({ schedule: { ...schedule, ...change }, epoch });
      await expectClosed(setup, ['2026-12-27T23:00:00.000Z', day(28)]);
    }
    // Later on the same day is a new time.
    await schedules.save({ schedule: { ...schedule, time: '09:00' }, epoch });
    clock.now = '2026-12-28T02:00:00.000Z';
    await schedules.decide({
      occurrence: without(schedule.id, '2026-12-28T02:00:00.000Z'),
      epoch,
    });
  });
});

it('two tabs that start the same time lead to exactly one run', async () => {
  for (let round = 0; round < 30; round += 1) {
    const factory = new IDBFactory();
    const setup = await setUp(createIndexedDbStateStore(factory));
    const { epoch, workflow, schedule, clock } = setup;
    clock.now = '2026-12-27T00:05:00.000Z';
    const tabs = [1, 2, 3].map(() => open(createIndexedDbStateStore(factory), clock));
    const results = await Promise.allSettled(
      tabs.map(async ({ client, schedules }, index) => {
        // The tabs arrive in another order in every round.
        for (let turn = 0; turn < (round * (index + 1)) % 7; turn += 1) await client.loadState();
        const run = runOf(workflow);
        await schedules.decide({ ...startOf(schedule.id, day(27), run), epoch });
        return run.id;
      }),
    );
    const started = results.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : [],
    );
    const { workflowRuns, occurrences } = await setup.state();
    expect(started).toHaveLength(1);
    expect(workflowRuns.map(({ id }) => id)).toEqual(started);
    expect(occurrences.map(({ workflowRunId }) => workflowRunId)).toEqual(started);
    for (const result of results) {
      if (result.status === 'rejected') {
        expect(result.reason).toMatchObject(refused('already_decided'));
      }
    }
  }
});

describe('deleting', () => {
  it('a schedule or its workflow also deletes the decided times, and keeps the runs', async () => {
    for (const isWorkflow of [true, false]) {
      const { schedules, workflows, epoch, workflow, schedule, state, clock } = await setUp();
      const other = workflowOf();
      await workflows.save({ workflow: other, epoch });
      const kept = scheduleOf(other.id);
      await schedules.save({ schedule: kept, epoch });
      clock.now = '2026-12-27T00:05:00.000Z';
      await schedules.decide({ ...startOf(schedule.id, day(27), runOf(workflow)), epoch });
      await schedules.decide({ occurrence: without(kept.id, day(27)), epoch });
      if (isWorkflow) await workflows.delete({ id: workflow.id, epoch });
      else await schedules.delete({ id: schedule.id, epoch });
      await schedules.delete({ id: schedule.id, epoch });
      const after = await state();
      expect(after.schedules.map(({ id }) => id)).toEqual([kept.id]);
      expect(after.occurrences.map(({ scheduleId }) => scheduleId)).toEqual([kept.id]);
      expect(after.workflowRuns).toHaveLength(1);
      await expect(
        schedules.decide({ occurrence: without(schedule.id, day(27)), epoch }),
      ).rejects.toMatchObject(refused('unknown_schedule'));
    }
  });

  it('all data ends every schedule, also for a tab that has not noticed', async () => {
    const { client, schedules, epoch, schedule, state } = await setUp();
    await client.resetState();
    expect(await state()).toMatchObject({ schedules: [], occurrences: [] });
    const reset = { data: { code: 'STATE_RESET' } };
    await expect(schedules.save({ schedule, epoch })).rejects.toMatchObject(reset);
    await expect(
      schedules.decide({ occurrence: without(schedule.id, day(27)), epoch }),
    ).rejects.toMatchObject(reset);
  });
});

it('data from before contract 2.9.0 has no schedules and can get some', async () => {
  const { store, epoch, workflow } = await setUp();
  const {
    schedules: _schedules,
    occurrences: _occurrences,
    ...older
  } = LocalStateSchema.parse(await store.read());
  const tab = open(createMemoryStateStore(older), { now: START });
  expect(await tab.client.loadState()).toMatchObject({
    workflows: [workflow],
    schedules: [],
    occurrences: [],
  });
  await tab.schedules.save({ schedule: scheduleOf(workflow.id), epoch });
  expect((await tab.client.loadState()).schedules).toHaveLength(1);
});
