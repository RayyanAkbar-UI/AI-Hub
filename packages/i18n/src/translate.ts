import type { Locale } from '@ai-hub/contracts';
import { IntlMessageFormat } from 'intl-messageformat';
import { en } from './catalogs/en.ts';
import { id } from './catalogs/id.ts';
import type { TranslateArgs } from './params.ts';
import type { MessageCatalog, MessageKey } from './types.ts';

export const catalogs: Readonly<Record<Locale, MessageCatalog>> = { id, en };

/** Regional format used by Intl for each interface language. */
export const FORMAT_LOCALE: Readonly<Record<Locale, string>> = { id: 'id-ID', en: 'en-US' };

const compiled = new Map<string, IntlMessageFormat>();

const messageFor = (locale: Locale, key: MessageKey): IntlMessageFormat => {
  const cacheKey = `${locale}:${key}`;
  const cached = compiled.get(cacheKey);
  if (cached) return cached;
  const message = new IntlMessageFormat(catalogs[locale][key], FORMAT_LOCALE[locale], undefined, {
    ignoreTag: true,
  });
  compiled.set(cacheKey, message);
  return message;
};

export type Translate = <K extends MessageKey>(key: K, ...args: TranslateArgs<K>) => string;

export const createTranslator =
  (locale: Locale): Translate =>
  (key, ...args) =>
    String(messageFor(locale, key).format(args[0] as Record<string, string | number> | undefined));
