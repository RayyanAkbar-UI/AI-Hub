/*
 * What a model proposes. It is data from outside, so nothing in it is trusted: what does not have
 * the expected form is left out and counted.
 */

export interface ProposedClaim {
  readonly claim: string;
  /** The page it was given, by its address. */
  readonly url: string;
  readonly excerpt: string;
}

/** More than any honest proposal needs. */
export const MAX_PROPOSAL_CHARS = 100_000;
const MAX_QUERY_CHARS = 200;

/** The list under this name. Undefined if the text is not JSON or has no such list. */
export const readList = (text: string, name: string): readonly unknown[] | undefined => {
  if (text.length > MAX_PROPOSAL_CHARS) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const list: unknown =
    value !== null && typeof value === 'object' && Object.hasOwn(value, name)
      ? Reflect.get(value, name)
      : undefined;
  return Array.isArray(list) ? list : undefined;
};

/** Different searches, in their order. */
export const readQueries = (text: string): readonly string[] | undefined => {
  const queries = readList(text, 'queries')?.flatMap((query) =>
    typeof query === 'string' && query.trim() !== ''
      ? [query.trim().slice(0, MAX_QUERY_CHARS)]
      : [],
  );
  return queries && [...new Set(queries)];
};

/** `null` stands for an entry that is not a claim. */
export const readClaims = (text: string): readonly (ProposedClaim | null)[] | undefined =>
  readList(text, 'claims')?.map((entry) => {
    if (entry === null || typeof entry !== 'object') return null;
    const { claim, url, excerpt } = entry as Readonly<Record<string, unknown>>;
    return typeof claim === 'string' && typeof url === 'string' && typeof excerpt === 'string'
      ? { claim, url, excerpt }
      : null;
  });
