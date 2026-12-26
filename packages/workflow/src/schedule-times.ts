import type { Schedule } from '@ai-hub/contracts';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** More than any time zone is or was away from UTC. */
const FARTHEST_OFFSET_MS = 16 * HOUR_MS;
/** Every schedule has a time in this many days, also around a day that a time zone has left out. */
const LONGEST_GAP_DAYS = 9;
/** Times that `dueTimes` returns as missed. Older ones are gone, but they never open again. */
export const MISSED_LIMIT = 10;

/** What decides the times. A schedule that is not saved yet has all of it, for a preview. */
export type Timing = Pick<Schedule, 'recurrence' | 'time' | 'timeZone'>;

const formatters = new Map<string, Intl.DateTimeFormat>();

/** How far the clocks of a time zone are ahead of UTC at a moment. */
const offsetAt = (timeZone: string, at: number): number => {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
    formatters.set(timeZone, formatter);
  }
  const name = formatter.formatToParts(at).find(({ type }) => type === 'timeZoneName')?.value;
  const match = /^GMT(?:([+-])(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(name ?? '');
  if (!match) throw new Error(`The offset of ${timeZone} is not readable`);
  const [, sign, hours = '0', minutes = '0', seconds = '0'] = match;
  const size = ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1_000;
  return sign === '-' ? -size : size;
};

/**
 * The first moment at which the clocks of the zone show this wall-clock time or a later one. So a
 * time that exists twice is its first one, and a time that the clocks leave out is the first
 * moment after the gap. `wall` is the wall-clock time, read as if it were UTC.
 */
const firstMoment = (timeZone: string, wall: number): number => {
  const early = wall - FARTHEST_OFFSET_MS;
  const late = wall + FARTHEST_OFFSET_MS;
  const before = offsetAt(timeZone, early);
  const after = offsetAt(timeZone, late);
  const fitting = [wall - before, wall - after].filter(
    (at) => at + offsetAt(timeZone, at) === wall,
  );
  if (fitting.length > 0) return Math.min(...fitting);
  // The clocks jump over it, somewhere between these two.
  let [skipped, reached] = [early, late];
  while (reached - skipped > 1) {
    const middle = Math.floor((skipped + reached) / 2);
    if (middle + offsetAt(timeZone, middle) < wall) skipped = middle;
    else reached = middle;
  }
  return reached;
};

/** 1 is Monday and 7 is Sunday. */
const weekdayOf = (day: number): number => ((new Date(day).getUTCDay() + 6) % 7) + 1;

/** The planned moment of one calendar day, or null if there is none. `day` is its UTC midnight. */
const plannedOn = ({ recurrence, time, timeZone }: Timing, day: number): number | null => {
  if (recurrence.type === 'weekly' && !recurrence.weekdays.includes(weekdayOf(day))) return null;
  if (recurrence.type === 'once' && Date.parse(recurrence.date) !== day) return null;
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  const at = firstMoment(timeZone, day + hours * HOUR_MS + minutes * 60_000);
  // Only such a moment can be stored.
  return /^\d{4}-/.test(new Date(at).toISOString()) ? at : null;
};

/** The calendar day in the zone at a moment, as its UTC midnight. */
const dayAt = (timeZone: string, at: number): number =>
  Math.floor((at + offsetAt(timeZone, at)) / DAY_MS) * DAY_MS;

/** The next planned times after a moment, the earliest first. Fewer if there are no more. */
export const nextTimes = (timing: Timing, after: string, count: number): readonly string[] => {
  const { recurrence, timeZone } = timing;
  const start = Date.parse(after);
  const times: number[] = [];
  const add = (day: number): boolean => {
    const at = plannedOn(timing, day);
    // Two days can have the same moment, if the zone has left out the first one.
    if (at === null || at <= (times.at(-1) ?? start)) return false;
    times.push(at);
    return true;
  };
  if (recurrence.type === 'once') {
    if (count > 0) add(Date.parse(recurrence.date));
  } else {
    // A time of the day before can have moved to this one.
    let day = dayAt(timeZone, start) - DAY_MS;
    let without = 0;
    while (times.length < count && without <= LONGEST_GAP_DAYS) {
      without = add(day) ? 0 : without + 1;
      day += DAY_MS;
    }
  }
  return times.map((at) => new Date(at).toISOString());
};

/** Whether the schedule names exactly this moment. */
export const isPlannedTime = (timing: Timing, at: string): boolean => {
  const moment = Date.parse(at);
  const [next] = nextTimes(timing, new Date(moment - 1).toISOString(), 1);
  return next !== undefined && Date.parse(next) === moment;
};

export interface DueTimes {
  /** Nobody can decide these any more, the earliest first. At most the last `MISSED_LIMIT`. */
  readonly missed: readonly string[];
  /** The one that the page asks about now. */
  readonly open: string | null;
}

/**
 * What has become due and is not decided. Only the last planned time can still be answered, and
 * only if AI Hub was open when it came. All others are missed.
 */
export const dueTimes = (
  schedule: Schedule,
  { now, openSince }: { readonly now: string; readonly openSince: string },
): DueTimes => {
  if (!schedule.isActive) return { missed: [], open: null };
  const { recurrence, timeZone, openAfter } = schedule;
  const end = Date.parse(now);
  const start = Date.parse(openAfter);
  const times: number[] = [];
  const add = (day: number): void => {
    const at = plannedOn(schedule, day);
    if (at !== null && at > start && at <= end && at !== times[0]) times.unshift(at);
  };
  if (recurrence.type === 'once') add(Date.parse(recurrence.date));
  else {
    const first = dayAt(timeZone, start) - DAY_MS;
    let day = dayAt(timeZone, end);
    // From the present backwards, so that a schedule from years ago is as quick as a new one.
    while (times.length <= MISSED_LIMIT && day >= first) {
      add(day);
      day -= DAY_MS;
    }
  }
  const last = times.at(-1);
  const open = last !== undefined && last >= Date.parse(openSince) ? last : null;
  const missed = (open === null ? times : times.slice(0, -1)).slice(-MISSED_LIMIT);
  return {
    missed: missed.map((at) => new Date(at).toISOString()),
    open: open === null ? null : new Date(open).toISOString(),
  };
};

/** The only time that a person can still answer: the last one that has come and is not decided. */
export const lastDueTime = (schedule: Schedule, now: string): string | null =>
  dueTimes(schedule, { now, openSince: schedule.openAfter }).open;

/** Up to `MISSED_LIMIT` times that are not decided and came before a moment, the earliest first. */
export const dueBefore = (schedule: Schedule, moment: string): readonly string[] => {
  const now = new Date(Date.parse(moment) - 1).toISOString();
  // Nothing is open, because AI Hub counts as opened at the moment itself.
  return dueTimes(schedule, { now, openSince: moment }).missed;
};
