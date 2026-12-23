import { parse, TYPE, type MessageFormatElement } from '@formatjs/icu-messageformat-parser';

export type CatalogProblem = `${string}: ${string}`;

const collectParams = (elements: readonly MessageFormatElement[], into: Set<string>): void => {
  for (const element of elements) {
    if (element.type === TYPE.literal || element.type === TYPE.pound) continue;
    if (element.type === TYPE.tag) {
      collectParams(element.children, into);
      continue;
    }
    into.add(element.value);
    if (element.type === TYPE.select || element.type === TYPE.plural) {
      for (const option of Object.values(element.options)) collectParams(option.value, into);
    }
  }
};

/**
 * Runtime counterpart of the type checks, for catalogs of any origin. Returns one
 * line per problem, and an empty list when the catalogs are complete.
 */
export const findCatalogProblems = (
  source: Readonly<Record<string, string>>,
  translations: Readonly<Record<string, Readonly<Record<string, string>>>>,
  declaredParams: Readonly<Record<string, Readonly<Record<string, string>>>>,
): CatalogProblem[] => {
  const problems: CatalogProblem[] = [];
  const checkMessage = (locale: string, key: string, message: string): void => {
    if (message.trim() === '') {
      problems.push(`${locale}.${key}: empty message`);
      return;
    }
    const found = new Set<string>();
    try {
      collectParams(parse(message, { ignoreTag: true }), found);
    } catch {
      problems.push(`${locale}.${key}: invalid ICU syntax`);
      return;
    }
    const actual = [...found].sort().join(', ');
    const expected = Object.keys(declaredParams[key] ?? {})
      .sort()
      .join(', ');
    if (actual !== expected) {
      problems.push(`${locale}.${key}: parameters [${actual}], expected [${expected}]`);
    }
  };

  for (const [key, message] of Object.entries(source)) checkMessage('id', key, message);
  for (const [locale, catalog] of Object.entries(translations)) {
    for (const key of Object.keys(source)) {
      const message = catalog[key];
      if (message === undefined) problems.push(`${locale}.${key}: missing`);
      else checkMessage(locale, key, message);
    }
    for (const key of Object.keys(catalog)) {
      if (!(key in source)) problems.push(`${locale}.${key}: not in the Indonesian catalog`);
    }
  }
  return problems;
};
