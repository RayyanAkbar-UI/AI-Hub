import { MICRO_IDR_PER_IDR, type Locale, type MicroIdr, type Timestamp } from '@ai-hub/contracts';
import { FORMAT_LOCALE } from './translate.ts';

export const DEFAULT_TIME_ZONE = 'Asia/Jakarta';

export const formatNumber = (locale: Locale, value: number): string =>
  new Intl.NumberFormat(FORMAT_LOCALE[locale]).format(value);

/**
 * Formats a stored amount without changing it. The amount reaches Intl as an exact
 * decimal string, so no floating-point rounding happens before display.
 */
export const formatMicroIdr = (locale: Locale, amount: MicroIdr): string => {
  const unit = BigInt(MICRO_IDR_PER_IDR);
  const fraction = (BigInt(amount) % unit).toString().padStart(6, '0');
  const decimal = `${BigInt(amount) / unit}.${fraction}` as Intl.StringNumericLiteral;
  return new Intl.NumberFormat(FORMAT_LOCALE[locale], {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 6,
  }).format(decimal);
};

/** A calendar day without a time, such as `2026-12-27`. It is the same day in every time zone. */
export const formatDay = (locale: Locale, day: string): string =>
  new Intl.DateTimeFormat(FORMAT_LOCALE[locale], { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );

/** The time zone is always shown, because timestamps are stored in UTC. */
export const formatTimestamp = (
  locale: Locale,
  timestamp: Timestamp,
  timeZone: string = DEFAULT_TIME_ZONE,
): string =>
  new Intl.DateTimeFormat(FORMAT_LOCALE[locale], {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
    timeZoneName: 'short',
  }).format(new Date(timestamp));
