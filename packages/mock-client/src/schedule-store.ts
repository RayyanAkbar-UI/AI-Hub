import {
  isNextWorkflowRun,
  isOpenDecision,
  OccurrenceSchema,
  SCHEDULE_LIMITS,
  ScheduleSchema,
  WorkflowRunSchema,
  type LocalState,
  type Occurrence,
  type Schedule,
  type ScheduleStore,
  type Uuid,
} from '@ai-hub/contracts';
import { dueBefore, isPlannedTime, lastDueTime, MISSED_LIMIT } from '@ai-hub/workflow';
import type { LocalStateService } from './local-state.ts';
import { createRefuse, withNewRun } from './workflow-store.ts';

/** Also forgets their decided times. The runs that they led to stay. */
export const withoutSchedules = <S extends LocalState>(
  state: S,
  isDeleted: (schedule: Schedule) => boolean,
): S => {
  const deleted = new Set(state.schedules.filter(isDeleted).map(({ id }) => id));
  if (deleted.size === 0) return state;
  return {
    ...state,
    schedules: state.schedules.filter(({ id }) => !deleted.has(id)),
    occurrences: state.occurrences.filter(({ scheduleId }) => !deleted.has(scheduleId)),
  };
};

const later = (a: string, b: string): string => (Date.parse(a) > Date.parse(b) ? a : b);

/**
 * `updatedAt` for a change of a stored version. It is always later than the one before, also within
 * one tick of the clock and after the clock was set back. So it names exactly one version, and
 * `replaces` can rely on it. Must run in the transaction that writes.
 */
export const versionAfter = (stored: string, wanted: string): string =>
  Date.parse(wanted) > Date.parse(stored) ? wanted : new Date(Date.parse(stored) + 1).toISOString();

/** Whether a run with this ID is stored, or was started by a planned time. */
const isKnownRun = ({ workflowRuns, occurrences }: LocalState, runId: Uuid): boolean =>
  workflowRuns.some(({ id }) => id === runId) ||
  occurrences.some(({ workflowRunId }) => workflowRunId === runId);

/**
 * The history with these new entries, and before them every time of the schedule that came earlier
 * and was not decided. **This is the same write that moves `openAfter`**, so no tab can close a time
 * without a trace, however late another tab records what was missed.
 */
const withHistory = (
  { occurrences }: LocalState,
  schedule: Schedule,
  {
    until,
    now,
    decided,
  }: {
    readonly until: string;
    readonly now: string;
    readonly decided: readonly Occurrence[];
  },
): Occurrence[] => {
  const missed = dueBefore(schedule, until).map((dueAt): Occurrence => ({
    scheduleId: schedule.id,
    dueAt,
    outcome: 'missed',
    workflowRunId: null,
    maxCharge: null,
    decidedAt: now,
  }));
  // One that is recorded as missed itself counts for the limit.
  const room = MISSED_LIMIT - decided.filter(({ outcome }) => outcome === 'missed').length;
  return [...occurrences, ...missed.slice(-room), ...decided].slice(-SCHEDULE_LIMITS.occurrences);
};

/** Stores a changed schedule. This closes what is due by the old plan, also a time that the page asks about. */
const withChanged = <S extends LocalState>(
  state: S,
  existing: Schedule,
  changed: Schedule,
  now: string,
): S => ({
  ...state,
  schedules: state.schedules.map((item) =>
    item === existing
      ? {
          ...changed,
          createdAt: existing.createdAt,
          updatedAt: versionAfter(existing.updatedAt, changed.updatedAt),
          openAfter: later(existing.openAfter, now),
        }
      : item,
  ),
  occurrences: withHistory(state, existing, {
    until: new Date(Date.parse(now) + 1).toISOString(),
    now,
    decided: [],
  }),
});

/**
 * Schedules and what became of their times, in the state of this browser. It starts nothing. Every
 * rule is checked in the transaction that writes, with the clock of that moment, so it also holds
 * between tabs that know nothing of each other.
 */
export const createScheduleStore = <S extends LocalState>({
  fail,
  timestamp,
  enqueue,
  commit,
}: Pick<LocalStateService<S>, 'fail' | 'timestamp' | 'enqueue' | 'commit'>): ScheduleStore => {
  const refuse = createRefuse(fail);

  return {
    save: ({ schedule: input, replaces, epoch }) =>
      enqueue(async () => {
        const parsed = ScheduleSchema.safeParse(input);
        if (!parsed.success) throw fail('INVALID_INPUT', 'The schedule is not valid');
        const schedule = parsed.data;
        await commit(epoch, (state) => {
          if (!state.workflows.some(({ id }) => id === schedule.workflowId)) {
            throw refuse('The workflow of the schedule is not stored', 'unknown_workflow');
          }
          const existing = state.schedules.find(({ id }) => id === schedule.id);
          if (replaces !== undefined && (existing?.updatedAt ?? null) !== replaces) {
            throw refuse('Another version of the schedule is stored', 'schedule_changed');
          }
          const now = timestamp();
          if (existing) return withChanged(state, existing, schedule, now);
          if (state.schedules.length >= SCHEDULE_LIMITS.schedules) {
            throw refuse('There are too many schedules', 'too_many');
          }
          return { ...state, schedules: [...state.schedules, { ...schedule, openAfter: now }] };
        });
      }),

    setActive: ({ id, isActive, epoch }) =>
      enqueue(() =>
        commit(epoch, (state) => {
          const existing = state.schedules.find((item) => item.id === id);
          if (!existing) throw refuse('The schedule is not stored', 'unknown_schedule');
          // Another tab was faster. Nothing is due by another plan now.
          if (existing.isActive === isActive) return state;
          const now = timestamp();
          return withChanged(state, existing, { ...existing, isActive, updatedAt: now }, now);
        }),
      ),

    delete: ({ id, epoch }) =>
      enqueue(() =>
        commit(epoch, (state) => withoutSchedules(state, (schedule) => schedule.id === id)),
      ),

    decide: ({ occurrence: input, run: givenRun, epoch }) =>
      enqueue(async () => {
        const parsed = OccurrenceSchema.safeParse(input);
        if (!parsed.success) throw fail('INVALID_INPUT', 'The decision is not valid');
        const parsedRun = WorkflowRunSchema.optional().safeParse(givenRun);
        if (!parsedRun.success) throw fail('INVALID_INPUT', 'The run of the workflow is not valid');
        const run = parsedRun.data;
        const dueAt = new Date(parsed.data.dueAt).toISOString();
        await commit(epoch, (state) => {
          const now = timestamp();
          const occurrence: Occurrence = { ...parsed.data, dueAt, decidedAt: now };
          const schedule = state.schedules.find(({ id }) => id === occurrence.scheduleId);
          const workflow = state.workflows.find(({ id }) => id === schedule?.workflowId);
          if (!schedule || !workflow) {
            throw refuse('The schedule is not stored', 'unknown_schedule');
          }
          if (Date.parse(dueAt) <= Date.parse(schedule.openAfter)) {
            throw refuse('This time is not open any more', 'already_decided');
          }
          if (
            !isPlannedTime(schedule, dueAt) ||
            !isOpenDecision({ schedule, workflow }, occurrence, run, now)
          ) {
            throw refuse('The decision does not fit the stored schedule', 'schedule_changed');
          }
          if (occurrence.outcome !== 'missed' && lastDueTime(schedule, now) !== dueAt) {
            throw refuse('A later time has come, so this one is missed', 'superseded');
          }
          const decided: S = {
            ...state,
            schedules: state.schedules.map((item) =>
              item === schedule ? { ...item, openAfter: dueAt } : item,
            ),
            occurrences: withHistory(state, schedule, {
              until: dueAt,
              now,
              decided: [occurrence],
            }),
          };
          if (!run) return decided;
          const isMadeForIt =
            Date.parse(run.createdAt) >= Date.parse(dueAt) &&
            Date.parse(run.createdAt) <= Date.parse(now);
          if (isKnownRun(state, run.id) || !isMadeForIt || !isNextWorkflowRun(null, run)) {
            throw fail('INVALID_INPUT', 'A planned time starts a new run');
          }
          return withNewRun(decided, run, refuse);
        });
      }),
  };
};
