import type { Locale } from '@ai-hub/contracts';

/** What to ask the browser for, as BCP 47 tags. */
export const LANGUAGE_TAGS: Readonly<Record<Locale, string>> = { id: 'id-ID', en: 'en-US' };

/** Some systems write `id_ID`, and older ones use the former code `in` for Indonesian. */
export const isLanguage = (tag: string, locale: Locale): boolean => {
  const [language = ''] = tag.toLowerCase().split(/[-_]/);
  return language === locale || (locale === 'id' && language === 'in');
};
