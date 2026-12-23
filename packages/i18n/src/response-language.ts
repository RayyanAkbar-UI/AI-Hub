import type { LanguagePreference, Locale } from '@ai-hub/contracts';

const EXPLICIT: Readonly<Record<Locale, RegExp>> = {
  id: /\b(?:in|into|to|using) (?:bahasa )?indonesian?\b|\b(?:dalam|ke|pakai|gunakan|menggunakan|dengan) bahasa indonesia\b/gi,
  en: /\b(?:in|into|to|using) english\b|\b(?:dalam|ke|pakai|gunakan|menggunakan|dengan) bahasa inggris\b/gi,
};

const COMMON_WORDS: Readonly<Record<Locale, ReadonlySet<string>>> = {
  id: new Set(
    'yang dan di ke dari untuk dengan apa bagaimana mengapa kenapa saya anda ini itu buat buatkan jelaskan tolong adalah tidak bisa akan pada atau dalam sebuah tentang'.split(
      ' ',
    ),
  ),
  en: new Set(
    'the and of to for with what how why i you this that is are make write explain please not can will on or in a an about'.split(
      ' ',
    ),
  ),
};

const lastMatchIndex = (text: string, pattern: RegExp): number =>
  [...text.matchAll(pattern)].at(-1)?.index ?? -1;

const explicitLanguage = (prompt: string): Locale | undefined => {
  const idAt = lastMatchIndex(prompt, EXPLICIT.id);
  const enAt = lastMatchIndex(prompt, EXPLICIT.en);
  if (idAt === enAt) return undefined;
  return idAt > enAt ? 'id' : 'en';
};

const detectLanguage = (prompt: string): Locale | undefined => {
  const words = prompt.toLowerCase().match(/\p{L}+/gu) ?? [];
  const score = (locale: Locale) => words.filter((word) => COMMON_WORDS[locale].has(word)).length;
  const difference = score('id') - score('en');
  return difference === 0 ? undefined : difference > 0 ? 'id' : 'en';
};

/**
 * Order: explicit instruction in the prompt, saved response preference, language of
 * the prompt, then interface language. Detection is a word-list heuristic that is good
 * enough for demo fixtures. Real models follow the prompt themselves.
 */
export const resolveResponseLanguage = (prompt: string, preference: LanguagePreference): Locale =>
  explicitLanguage(prompt) ??
  (preference.responseLanguage === 'auto' ? undefined : preference.responseLanguage) ??
  detectLanguage(prompt) ??
  preference.uiLocale;
