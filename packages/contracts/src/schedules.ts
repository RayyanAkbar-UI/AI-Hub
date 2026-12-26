import { z } from 'zod';
import { ChargeSchema } from './money.ts';
import { TimestampSchema, UuidSchema } from './primitives.ts';
import { canonicalJson } from './tasks.ts';
import { WORKFLOW_LIMITS, type Workflow, type WorkflowRun } from './workflows.ts';

export const SCHEDULE_LIMITS = {
  schedules: 10,
  /** Decided times that are kept. The oldest one makes room. */
  occurrences: 200,
} as const;

const isTimeZone = (name: string): boolean => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return true;
  } catch {
    return false;
  }
};

/** An IANA name, for example Asia/Jakarta. An offset such as +07:00 is refused. */
export const TimeZoneSchema = z
  .string()
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/)
  .refine(isTimeZone, { error: 'This time zone is unknown' });

const WeekdaySchema = z.int().min(1).max(7);

export const RecurrenceSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('once'), date: z.iso.date() }),
  z.strictObject({ type: z.literal('daily') }),
  z.strictObject({
    type: z.literal('weekly'),
    /** 1 is Monday and 7 is Sunday. Each day once. */
    weekdays: z
      .array(WeekdaySchema)
      .min(1)
      .max(7)
      .refine((days) => new Set(days).size === days.length, { error: 'Each day is named once' }),
  }),
]);
export type Recurrence = z.infer<typeof RecurrenceSchema>;

/**
 * A reminder to run a saved workflow. **It never starts anything.** While AI Hub is open and a time
 * has come, the person decides whether to run it.
 */
export const ScheduleSchema = z.strictObject({
  id: UuidSchema,
  workflowId: UuidSchema,
  input: z.string().max(WORKFLOW_LIMITS.inputChars),
  recurrence: RecurrenceSchema,
  /** Wall-clock time in `timeZone`. */
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  timeZone: TimeZoneSchema,
  isActive: z.boolean(),
  /**
   * **What makes sure that no time is decided twice.** Only a time after this moment is open. A
   * decision moves it to the decided time and saving to the present, and nothing ever moves it back.
   * It stays when old entries leave `LocalState.occurrences`, which is only a history.
   */
  openAfter: TimestampSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Schedule = z.infer<typeof ScheduleSchema>;

/** What the person did with one planned time. `missed`: AI Hub was closed or nobody decided. */
export const OccurrenceSchema = z
  .strictObject({
    scheduleId: UuidSchema,
    dueAt: TimestampSchema,
    outcome: z.enum(['started', 'skipped', 'missed']),
    workflowRunId: UuidSchema.nullable(),
    /** What the person accepted for the run. Another kind of cost needs a new contract version. */
    maxCharge: ChargeSchema.nullable(),
    decidedAt: TimestampSchema,
  })
  .refine(
    ({ outcome, workflowRunId, maxCharge }) =>
      (outcome === 'started') === (workflowRunId !== null) &&
      (outcome === 'started') === (maxCharge !== null),
    { error: 'Exactly a started run has an ID and an accepted cost', path: ['workflowRunId'] },
  )
  .refine(({ maxCharge }) => !maxCharge || maxCharge.kind === 'simulated', {
    error: 'A schedule never leads to real cost',
    path: ['maxCharge'],
  });
export type Occurrence = z.infer<typeof OccurrenceSchema>;

export const OccurrenceListSchema = z
  .array(OccurrenceSchema)
  .max(SCHEDULE_LIMITS.occurrences)
  .refine(
    (items) =>
      new Set(items.map(({ scheduleId, dueAt }) => `${scheduleId} ${Date.parse(dueAt)}`)).size ===
      items.length,
    { error: 'Every planned time is decided once' },
  );

/**
 * Whether this decision may be stored now, for the schedule and the workflow that are stored in the
 * same transaction. The time must be open and must have come. A started one needs the first
 * revision of a new run of exactly this workflow and input, with exactly the accepted cost.
 * Whether `dueAt` is a time of the schedule at all is for `packages/workflow` to say.
 */
export const isOpenDecision = (
  { schedule, workflow }: { readonly schedule: Schedule; readonly workflow: Workflow },
  occurrence: Occurrence,
  run: WorkflowRun | undefined,
  now: string,
): boolean => {
  const due = Date.parse(occurrence.dueAt);
  if (
    occurrence.scheduleId !== schedule.id ||
    schedule.workflowId !== workflow.id ||
    !schedule.isActive ||
    due <= Date.parse(schedule.openAfter) ||
    due > Date.parse(now)
  ) {
    return false;
  }
  if (occurrence.outcome !== 'started') return run === undefined;
  return (
    run !== undefined &&
    run.id === occurrence.workflowRunId &&
    run.revision === 1 &&
    run.input === schedule.input &&
    canonicalJson(run.workflow) === canonicalJson(workflow) &&
    canonicalJson(run.maxCharge) === canonicalJson(occurrence.maxCharge)
  );
};
