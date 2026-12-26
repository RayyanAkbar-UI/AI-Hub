import type { Locale } from '@ai-hub/contracts';
import { FORMAT_LOCALE } from '@ai-hub/i18n';

export const secondsUntil = (time: string, now: number): number =>
  Math.max(0, Math.ceil((Date.parse(time) - now) / 1_000));

/** Minutes and seconds, as on a clock. */
export const clockText = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** What is read aloud: the time at the start and once more shortly before the end. */
export const spokenMinutes = (seconds: number, atStart: number): number =>
  seconds <= 60 ? 1 : Math.max(1, Math.round(atStart / 60));

export const minutesText = (locale: Locale, minutes: number): string =>
  new Intl.NumberFormat(FORMAT_LOCALE[locale], {
    style: 'unit',
    unit: 'minute',
    unitDisplay: 'long',
  }).format(minutes);
