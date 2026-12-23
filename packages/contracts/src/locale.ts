import { z } from 'zod';

export const LocaleSchema = z.enum(['id', 'en']);
export type Locale = z.infer<typeof LocaleSchema>;

export const DEFAULT_LOCALE: Locale = 'id';

export const ResponseLanguageSchema = z.enum(['auto', 'id', 'en']);
export type ResponseLanguage = z.infer<typeof ResponseLanguageSchema>;

/** Interface language and answer language are independent settings. */
export const LanguagePreferenceSchema = z.strictObject({
  uiLocale: LocaleSchema.default(DEFAULT_LOCALE),
  responseLanguage: ResponseLanguageSchema.default('auto'),
});
export type LanguagePreference = z.infer<typeof LanguagePreferenceSchema>;
