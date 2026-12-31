import {
  addMicroIdr,
  MICRO_IDR_PER_IDR,
  MicroIdrSchema,
  microIdr,
  subtractMicroIdr,
  type LiveStatus,
  type Locale,
  type MicroIdr,
} from '@ai-hub/contracts';
import { DEFAULT_TIME_ZONE, formatDay } from '@ai-hub/i18n';

const FRACTION = { id: ',', en: '.' } as const satisfies Record<Locale, string>;
const DIGITS = 6;

/**
 * Null if it is not an amount as this language writes it. A separator of thousands is refused, and
 * so is the sign for fractions of the other language, because `18.250` would be another amount there.
 * Exactly three digits after its own sign are refused too, because nobody can tell them from thousands.
 * `real bill` prints six.
 */
export const parseRupiah = (locale: Locale, text: string): MicroIdr | null => {
  const [whole = '', fraction, ...rest] = text.trim().split(FRACTION[locale]);
  if (rest.length > 0 || !/^\d{1,10}$/.test(whole)) return null;
  if (fraction !== undefined && !/^\d{1,6}$/.test(fraction)) return null;
  if (fraction?.length === 3) return null;
  // Whole numbers only, so nothing is rounded.
  const amount =
    BigInt(whole) * BigInt(MICRO_IDR_PER_IDR) + BigInt((fraction ?? '').padEnd(DIGITS, '0'));
  return MicroIdrSchema.safeParse(Number(amount)).data ?? null;
};

/** What is left of the approval. Nothing if the amounts are above it. */
export const remainingOf = ({
  approval,
  settledMicroIdr,
  reservedMicroIdr,
}: Pick<LiveStatus, 'approval' | 'settledMicroIdr' | 'reservedMicroIdr'>): MicroIdr => {
  const used = addMicroIdr(settledMicroIdr, reservedMicroIdr);
  return approval && approval.limitMicroIdr > used
    ? subtractMicroIdr(approval.limitMicroIdr, used)
    : microIdr(0);
};

const JAKARTA_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: DEFAULT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The day in Jakarta, wherever this computer is. */
export const jakartaDay = (locale: Locale, time: number): string =>
  formatDay(locale, JAKARTA_DAY.format(time));

/** An approval ends with the first moment that is no longer in it, so its last day is before that. */
export const lastDayOf = (locale: Locale, endsAt: string): string =>
  jakartaDay(locale, Date.parse(endsAt) - 1);
