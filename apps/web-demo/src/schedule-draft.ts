import {
  ScheduleSchema,
  TimeZoneSchema,
  type Recurrence,
  type Schedule,
  type Uuid,
  type Workflow,
} from '@ai-hub/contracts';
import { DEFAULT_TIME_ZONE, type Translate } from '@ai-hub/i18n';
import { nextTimes, type Timing } from '@ai-hub/workflow';

/** A schedule while it is edited. Keeps every choice, also those that the repetition does not use. */
export interface ScheduleDraft {
  readonly id: Uuid;
  /** Empty if the person still has to choose one. */
  readonly workflowId: string;
  readonly input: string;
  readonly repeat: Recurrence['type'];
  readonly date: string;
  readonly weekdays: readonly number[];
  readonly time: string;
  readonly timeZone: string;
  readonly isActive: boolean;
  readonly createdAt: string | null;
  /** `updatedAt` of the stored version that it began with. Null for a new one. */
  readonly basedOn: string | null;
}

export const PREVIEW_TIMES = 5;

/** Whether a workflow asks for an input when it starts. */
export const needsInput = ({ steps }: Workflow): boolean =>
  steps.some((step) => step.kind === 'task' && step.prompt.some(({ type }) => type === 'input'));

/** The time zone of this computer, or the usual one if its name cannot be stored. */
export const ownTimeZone = (): string => {
  const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
  return TimeZoneSchema.safeParse(timeZone).success ? timeZone : DEFAULT_TIME_ZONE;
};

export const newScheduleDraft = (workflowId: string, now: Date): ScheduleDraft => {
  const timeZone = ownTimeZone();
  const tomorrow = new Date(now.getTime() + 86_400_000);
  return {
    id: crypto.randomUUID(),
    workflowId,
    input: '',
    repeat: 'daily',
    // This language writes a date as an HTML field needs it.
    date: new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(tomorrow),
    weekdays: [],
    time: '08:00',
    timeZone,
    isActive: true,
    createdAt: null,
    basedOn: null,
  };
};

export const scheduleDraftOf = (schedule: Schedule, now: Date): ScheduleDraft => {
  const { id, workflowId, input, recurrence, time, timeZone, isActive, createdAt } = schedule;
  return {
    ...newScheduleDraft(workflowId, now),
    id,
    input,
    repeat: recurrence.type,
    ...(recurrence.type === 'once' && { date: recurrence.date }),
    ...(recurrence.type === 'weekly' && { weekdays: recurrence.weekdays }),
    time,
    timeZone,
    isActive,
    createdAt,
    basedOn: schedule.updatedAt,
  };
};

const recurrenceOf = ({ repeat, date, weekdays }: ScheduleDraft): Recurrence => {
  switch (repeat) {
    case 'once':
      return { type: 'once', date };
    case 'daily':
      return { type: 'daily' };
    case 'weekly':
      return { type: 'weekly', weekdays: weekdays.toSorted((a, b) => a - b) };
  }
};

/** Null if the draft cannot be stored like this. The store sets `openAfter` itself. */
export const scheduleOf = (
  draft: ScheduleDraft,
  workflow: Workflow | undefined,
  now: string,
): Schedule | null => {
  const { id, workflowId, input, time, timeZone, isActive, createdAt } = draft;
  const parsed = ScheduleSchema.safeParse({
    id,
    workflowId,
    // Without a field for it on the screen, an old input would be stored unseen.
    input: workflow && needsInput(workflow) ? input : '',
    recurrence: recurrenceOf(draft),
    time,
    timeZone,
    isActive,
    openAfter: now,
    createdAt: createdAt ?? now,
    updatedAt: now,
  });
  return parsed.success ? parsed.data : null;
};

/** Null while a field that decides the times is missing. */
export const timingOf = (draft: ScheduleDraft): Timing | null => {
  const parsed = ScheduleSchema.pick({ recurrence: true, time: true, timeZone: true }).safeParse({
    recurrence: recurrenceOf(draft),
    time: draft.time,
    timeZone: draft.timeZone,
  });
  return parsed.success ? parsed.data : null;
};

export type ScheduleFault = 'workflow' | 'input' | 'date' | 'days' | 'time' | 'past' | 'other';

const FAULT_KEYS = {
  workflow: 'schedule.faultWorkflow',
  input: 'schedule.faultInput',
  date: 'schedule.faultDate',
  days: 'schedule.faultDays',
  time: 'schedule.faultTime',
  past: 'schedule.faultPast',
  other: 'schedule.faultOther',
} as const satisfies Record<ScheduleFault, string>;

export const scheduleFaultText = (t: Translate, fault: ScheduleFault): string =>
  t(FAULT_KEYS[fault]);

export const scheduleFaultsOf = (
  draft: ScheduleDraft,
  workflow: Workflow | undefined,
  now: string,
): readonly ScheduleFault[] => {
  const faults: ScheduleFault[] = [];
  if (!workflow) faults.push('workflow');
  else if (needsInput(workflow) && draft.input.trim() === '') faults.push('input');
  if (draft.repeat === 'once' && draft.date === '') faults.push('date');
  if (draft.repeat === 'weekly' && draft.weekdays.length === 0) faults.push('days');
  if (draft.time === '') faults.push('time');
  if (faults.length > 0) return faults;
  const timing = timingOf(draft);
  if (!timing || !scheduleOf(draft, workflow, now)) return ['other'];
  return nextTimes(timing, now, 1).length === 0 ? ['past'] : [];
};
