import type { Recurrence, Schedule } from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import {
  dueTimes,
  isPlannedTime,
  MISSED_LIMIT,
  nextTimes,
  type Timing,
} from '../src/schedule-times.ts';

const daily: Recurrence = { type: 'daily' };
const weekly = (...weekdays: number[]): Recurrence => ({ type: 'weekly', weekdays });
const once = (date: string): Recurrence => ({ type: 'once', date });
const timing = (timeZone: string, time: string, recurrence: Recurrence = daily): Timing => ({
  timeZone,
  time,
  recurrence,
});
const next = (of: Timing, after: string, count = 3): string[] =>
  nextTimes(of, after, count).map((at) => at.replace(':00.000Z', 'Z'));

/** The clocks of a zone at a moment, read without the offset that the code under test uses. */
const clockOf = (timeZone: string) => {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  return (at: number): string => {
    const parts = new Map(format.formatToParts(at).map(({ type, value }) => [type, value]));
    const [year, month, day, hour, minute] = ['year', 'month', 'day', 'hour', 'minute'].map(
      (type) => parts.get(type as Intl.DateTimeFormatPartTypes),
    );
    return `${year}-${month}-${day}T${hour}:${minute}`;
  };
};

/** Looks at every minute until the clocks show the wanted time or a later one. */
const lookFor = (timeZone: string, date: string, time: string): string => {
  const clock = clockOf(timeZone);
  const wanted = `${date}T${time}`;
  let at = Date.parse(`${wanted}Z`) - 15 * 3_600_000;
  while (clock(at) < wanted) at += 60_000;
  return new Date(at).toISOString();
};

describe('the next times of a schedule', () => {
  it('are the same clock time every day in a zone without summer time', () => {
    expect(next(timing('Asia/Jakarta', '07:30'), '2026-12-26T00:29:59.999Z')).toEqual([
      '2026-12-26T00:30Z',
      '2026-12-27T00:30Z',
      '2026-12-28T00:30Z',
    ]);
    // Only a later time is a next one.
    expect(next(timing('Asia/Jakarta', '07:30'), '2026-12-26T00:30:00.000Z', 1)).toEqual([
      '2026-12-27T00:30Z',
    ]);
  });

  it('fall on the weekdays of the zone and not of UTC', () => {
    // Monday 05:00 in Jakarta is still Sunday in UTC.
    const monday = timing('Asia/Jakarta', '05:00', weekly(1));
    expect(next(monday, '2026-12-26T00:00:00Z', 2)).toEqual([
      '2026-12-27T22:00Z',
      '2027-01-03T22:00Z',
    ]);
    const twice = timing('Asia/Jakarta', '05:00', weekly(5, 1));
    expect(next(twice, '2026-12-26T00:00:00Z')).toEqual([
      '2026-12-27T22:00Z',
      '2026-12-31T22:00Z',
      '2027-01-03T22:00Z',
    ]);
  });

  it('come once for a date and never again', () => {
    const day = timing('Asia/Jakarta', '09:00', once('2028-02-29'));
    expect(next(day, '2026-12-26T00:00:00Z')).toEqual(['2028-02-29T02:00Z']);
    expect(next(day, '2028-02-29T02:00:00Z')).toEqual([]);
  });

  it('follow the clocks of New York over both changes', () => {
    const early = timing('America/New_York', '02:30');
    // 02:30 does not exist on 14 March 2027, so it is 03:00, the first moment after the gap.
    expect(next(early, '2027-03-13T12:00:00Z', 2)).toEqual([
      '2027-03-14T07:00Z',
      '2027-03-15T06:30Z',
    ]);
    // 01:30 exists twice on 7 November 2027. Only the first one counts.
    expect(next(timing('America/New_York', '01:30'), '2027-11-06T12:00:00Z', 2)).toEqual([
      '2027-11-07T05:30Z',
      '2027-11-08T06:30Z',
    ]);
  });

  it('know the half hour of Lord Howe', () => {
    // 02:00 becomes 02:30 on 3 October 2027 and 02:00 becomes 01:30 on 4 April 2027.
    expect(next(timing('Australia/Lord_Howe', '02:15'), '2027-10-02T00:00:00Z', 2)).toEqual([
      '2027-10-02T15:30Z',
      '2027-10-03T15:15Z',
    ]);
    expect(next(timing('Australia/Lord_Howe', '01:45'), '2027-04-03T00:00:00Z', 2)).toEqual([
      '2027-04-03T14:45Z',
      '2027-04-04T15:15Z',
    ]);
  });

  it('go on after the day that Samoa has left out', () => {
    // There was no 30 December 2011. Its time is the first moment after the gap.
    const morning = timing('Pacific/Apia', '08:00');
    expect(next(morning, '2011-12-29T00:00:00Z')).toEqual([
      '2011-12-29T18:00Z',
      '2011-12-30T10:00Z',
      '2011-12-30T18:00Z',
    ]);
    const missing = timing('Pacific/Apia', '08:00', once('2011-12-30'));
    expect(next(missing, '2011-12-01T00:00:00Z')).toEqual(['2011-12-30T10:00Z']);
    // At midnight, both days have the same moment. It is one time.
    expect(next(timing('Pacific/Apia', '00:00'), '2011-12-29T11:00:00Z')).toEqual([
      '2011-12-30T10:00Z',
      '2011-12-31T10:00Z',
      '2012-01-01T10:00Z',
    ]);
  });

  it('agree with a search through every minute of the clocks', () => {
    const cases = [
      ['America/New_York', '2027-03-14'],
      ['America/New_York', '2027-11-07'],
      ['Australia/Lord_Howe', '2027-04-04'],
      ['Australia/Lord_Howe', '2027-10-03'],
      ['Pacific/Apia', '2011-12-29'],
      ['Pacific/Apia', '2011-12-30'],
      ['Pacific/Apia', '2011-12-31'],
      ['Asia/Jakarta', '2026-12-26'],
      ['Asia/Beirut', '2027-03-28'],
      ['America/Havana', '2027-11-07'],
      ['America/St_Johns', '2006-10-29'],
      ['America/Nuuk', '2027-03-27'],
      ['Africa/Casablanca', '2027-02-07'],
      ['Asia/Kathmandu', '1986-01-01'],
      ['Europe/Dublin', '2027-10-31'],
    ] as const;
    for (const [zone, date] of cases) {
      for (const time of ['00:00', '00:30', '01:30', '02:00', '02:15', '02:59', '12:00', '23:30']) {
        const [found] = nextTimes(timing(zone, time, once(date)), '1970-01-01T00:00:00Z', 1);
        expect(found, `${zone} ${date} ${time}`).toBe(lookFor(zone, date, time));
      }
    }
  });

  it('end with what can be stored', () => {
    const last = timing('America/New_York', '23:00', once('9999-12-31'));
    expect(next(last, '2026-12-26T00:00:00Z')).toEqual([]);
    expect(next(timing('UTC', '12:00'), '9999-12-30T12:00:00Z')).toEqual(['9999-12-31T12:00Z']);
    expect(next(timing('UTC', '12:00'), '2026-12-26T00:00:00Z', 0)).toEqual([]);
  });
});

it('a moment is a planned time only if the schedule names exactly it', () => {
  const gap = timing('America/New_York', '02:30');
  expect(isPlannedTime(gap, '2027-03-14T07:00:00.000Z')).toBe(true);
  expect(isPlannedTime(gap, '2027-03-14T07:00:00Z')).toBe(true);
  expect(isPlannedTime(gap, '2027-03-14T07:30:00.000Z')).toBe(false);
  expect(isPlannedTime(gap, '2027-03-15T06:30:00.001Z')).toBe(false);
  // The second 01:30 of that night is not a time of the schedule.
  expect(isPlannedTime(timing('America/New_York', '01:30'), '2027-11-07T06:30:00Z')).toBe(false);
  const friday = timing('Asia/Jakarta', '05:00', weekly(5));
  expect(isPlannedTime(friday, '2026-12-31T22:00:00Z')).toBe(true);
  expect(isPlannedTime(friday, '2026-12-30T22:00:00Z')).toBe(false);
});

describe('due times', () => {
  const schedule: Schedule = {
    id: '00000000-0000-4000-8000-000000000001',
    workflowId: '00000000-0000-4000-8000-000000000002',
    input: '',
    ...timing('Asia/Jakarta', '07:00'),
    isActive: true,
    openAfter: '2026-12-20T12:00:00.000Z',
    createdAt: '2026-12-20T12:00:00.000Z',
    updatedAt: '2026-12-20T12:00:00.000Z',
  };
  const due = (now: string, openSince: string, change: Partial<Schedule> = {}) =>
    dueTimes({ ...schedule, ...change }, { now, openSince });
  const day = (n: number) => `2026-12-${n}T00:00:00.000Z`;

  it('are open if AI Hub was open when they came, and missed otherwise', () => {
    expect(due('2026-12-20T23:59:59.999Z', schedule.openAfter)).toEqual({ missed: [], open: null });
    expect(due(day(21), schedule.openAfter)).toEqual({ missed: [], open: day(21) });
    expect(due('2026-12-21T05:00:00Z', '2026-12-21T04:00:00Z')).toEqual({
      missed: [day(21)],
      open: null,
    });
  });

  it('leave only the last one open', () => {
    expect(due('2026-12-23T05:00:00Z', schedule.openAfter)).toEqual({
      missed: [day(21), day(22)],
      open: day(23),
    });
  });

  it('name only the last missed ones, also after years', () => {
    const { missed, open } = due('2036-12-23T05:00:00Z', '2036-12-23T04:00:00Z');
    expect(open).toBeNull();
    expect(missed).toHaveLength(MISSED_LIMIT);
    expect(missed.at(0)).toBe('2036-12-14T00:00:00.000Z');
    expect(missed.at(-1)).toBe('2036-12-23T00:00:00.000Z');
    expect(due('2036-12-23T05:00:00Z', day(21)).missed).toHaveLength(MISSED_LIMIT);
  });

  it('are none while a schedule is off, before the clock has caught up, or once decided', () => {
    const none = { missed: [], open: null };
    expect(due(day(23), schedule.openAfter, { isActive: false })).toEqual(none);
    expect(due('2020-01-01T00:00:00Z', schedule.openAfter)).toEqual(none);
    expect(due('2026-12-23T05:00:00Z', schedule.openAfter, { openAfter: day(23) })).toEqual(none);
    const single = { recurrence: once('2026-12-22') };
    expect(due(day(23), schedule.openAfter, single).open).toBe(day(22));
    expect(due(day(23), schedule.openAfter, { ...single, openAfter: day(22) })).toEqual(none);
  });
});
