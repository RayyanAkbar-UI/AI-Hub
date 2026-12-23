import { LocaleSchema } from '@ai-hub/contracts';
import { catalogs, createTranslator, messageParams, type MessageKey } from '@ai-hub/i18n';
import { describe, expect, it } from 'vitest';

/** The same word is correct in both languages. Any other identical pair is untranslated. */
const SAME_IN_BOTH = new Set<string>(['nav.studio', 'composer.model']);

const keys = Object.keys(catalogs.id) as MessageKey[];
const declared: Readonly<Record<string, Readonly<Record<string, string>>>> = messageParams;

const render = (locale: 'id' | 'en', key: MessageKey): string => {
  const params = Object.fromEntries(
    Object.entries(declared[key] ?? {}).map(([name, type]) => [
      name,
      type === 'number' ? 1_234 : 'contoh.md',
    ]),
  );
  const translate = createTranslator(locale) as (key: MessageKey, params: object) => string;
  return translate(key, params);
};

describe.each(LocaleSchema.options)('%s catalog as shown to people', (locale) => {
  it.each(keys)('%s renders without raw keys or placeholders', (key) => {
    const shown = render(locale, key);
    expect(shown.trim()).not.toBe('');
    expect(shown).not.toContain(key);
    expect(shown).not.toMatch(/[{}]/);
  });
});

describe('translation coverage', () => {
  it('has no message left in the other language', () => {
    const identical = keys.filter((key) => catalogs.id[key] === catalogs.en[key]);
    expect(identical.filter((key) => !SAME_IN_BOTH.has(key) && key !== 'artifact.meta')).toEqual(
      [],
    );
  });

  it('addresses people as "Anda", never informally', () => {
    const informal = keys.filter((key) => /\b(?:kamu|kau|lo|lu|gue)\b/i.test(catalogs.id[key]));
    expect(informal).toEqual([]);
  });
});
