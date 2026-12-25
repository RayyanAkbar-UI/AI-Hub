import type { Locale } from '@ai-hub/contracts';
import { FORMAT_LOCALE } from '@ai-hub/i18n';

export const LANGUAGE = FORMAT_LOCALE;

type ColumnFormat = 'general' | 'integer' | 'decimal' | 'percent' | 'idr' | 'date';

/** From here on, a number is shown as a power of ten, because it fits no column. */
const MAX_PLAIN = 1e15;

const isPlain = (value: number): boolean => Math.abs(value) < MAX_PLAIN;

/**
 * Formats of Excel. The names of months and the sign of the currency follow the language of the
 * file. The signs for thousands and decimals follow the settings of the computer: no format of
 * Excel can fix them.
 */
export const EXCEL_FORMATS: Readonly<Record<Locale, Readonly<Record<ColumnFormat, string>>>> = {
  id: {
    general: 'General',
    integer: '#,##0',
    decimal: '#,##0.00',
    percent: '0.0%',
    idr: '[$Rp-421]#,##0;-[$Rp-421]#,##0',
    date: '[$-421]d mmm yyyy',
  },
  en: {
    general: 'General',
    integer: '#,##0',
    decimal: '#,##0.00',
    percent: '0.0%',
    idr: '[$IDR-409] #,##0;-[$IDR-409] #,##0',
    date: '[$-409]mmm d, yyyy',
  },
};

/** A date in a column of numbers stays a date, and the other way round. */
export const formatFor = (
  column: ColumnFormat,
  isDate: boolean,
  value: number | undefined,
): ColumnFormat => {
  if (isDate) return 'date';
  if (column === 'date' || (value !== undefined && !isPlain(value))) return 'general';
  return column;
};

const OPTIONS: Readonly<Record<ColumnFormat, Intl.NumberFormatOptions>> = {
  general: { maximumFractionDigits: 10 },
  integer: { maximumFractionDigits: 0 },
  decimal: { minimumFractionDigits: 2, maximumFractionDigits: 2 },
  percent: { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 },
  idr: { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 },
  date: {},
};

/** One set of formatters for one file, because making them is slow. */
export const createFormatter = (locale: Locale) => {
  const numbers = new Map<ColumnFormat, Intl.NumberFormat>();
  const dates = new Intl.DateTimeFormat(LANGUAGE[locale], {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return {
    number: (value: number, format: ColumnFormat): string => {
      if (!isPlain(value)) return value.toExponential(5);
      let formatter = numbers.get(format);
      if (!formatter) {
        formatter = new Intl.NumberFormat(LANGUAGE[locale], OPTIONS[format]);
        numbers.set(format, formatter);
      }
      return formatter.format(value);
    },
    date: (value: Date): string => dates.format(value),
  };
};
export type Formatter = ReturnType<typeof createFormatter>;
export type { ColumnFormat };
