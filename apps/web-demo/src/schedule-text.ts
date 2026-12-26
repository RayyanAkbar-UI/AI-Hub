import type { Locale, Schedule } from '@ai-hub/contracts';
import { FORMAT_LOCALE, type Translate } from '@ai-hub/i18n';
import type { Timing } from '@ai-hub/workflow';

/** Monday, 1 January 2024. */
const MONDAY = Date.UTC(2024, 0, 1);
const DAY_MS = 86_400_000;

/** 1 is Monday and 7 is Sunday, as in the contract. */
export const weekdayName = (locale: Locale, weekday: number): string =>
  new Intl.DateTimeFormat(FORMAT_LOCALE[locale], { weekday: 'long', timeZone: 'UTC' }).format(
    MONDAY + (weekday - 1) * DAY_MS,
  );

/** The wall-clock time as it is written in this language. */
const clockText = (locale: Locale, time: string): string =>
  new Intl.DateTimeFormat(FORMAT_LOCALE[locale], {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(`2024-01-01T${time}:00Z`));

/** What repeats and when, for example “Setiap hari pukul 08.00”. Without the time zone. */
export const ruleText = (
  t: Translate,
  locale: Locale,
  { recurrence, time }: Pick<Timing, 'recurrence' | 'time'>,
): string => {
  const clock = clockText(locale, time);
  switch (recurrence.type) {
    case 'once':
      return t('schedule.once', {
        date: new Intl.DateTimeFormat(FORMAT_LOCALE[locale], {
          dateStyle: 'full',
          timeZone: 'UTC',
        }).format(new Date(`${recurrence.date}T00:00:00Z`)),
        time: clock,
      });
    case 'daily':
      return t('schedule.daily', { time: clock });
    case 'weekly':
      return t('schedule.weekly', {
        days: new Intl.ListFormat(FORMAT_LOCALE[locale]).format(
          recurrence.weekdays
            .toSorted((a, b) => a - b)
            .map((weekday) => weekdayName(locale, weekday)),
        ),
        time: clock,
      });
  }
};

/** The IANA name, and the name that people use if there is one. */
export const zoneText = (locale: Locale, timeZone: string): string => {
  const name = new Intl.DateTimeFormat(FORMAT_LOCALE[locale], {
    timeZone,
    timeZoneName: 'longGeneric',
  })
    .formatToParts()
    .find(({ type }) => type === 'timeZoneName')?.value;
  return name === undefined || /^(GMT|UTC)/.test(name) ? timeZone : `${timeZone} (${name})`;
};

/** A planned time with its day of the week, in the zone of the schedule and with its short name. */
export const momentText = (locale: Locale, at: string, timeZone: string): string =>
  new Intl.DateTimeFormat(FORMAT_LOCALE[locale], {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
    timeZoneName: 'short',
  }).format(new Date(at));

/** Tells schedules of the same workflow apart, for buttons and lists. */
export const scheduleName = (
  t: Translate,
  locale: Locale,
  schedule: Schedule,
  title: string,
): string => t('schedule.named', { title, rule: ruleText(t, locale, schedule) });
