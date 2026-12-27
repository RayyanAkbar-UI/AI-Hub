export type PlainObject = Readonly<Record<string, unknown>>;

/** Not a list, a `Map` or a `Date`: they would look like an object without any part. */
export const isPlainObject = (value: unknown): value is PlainObject => {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/**
 * Compares the names of all parts with the known ones. A part that nobody knows could be billed, so
 * it is never left out in silence.
 */
export const findShapeProblem = (
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
): 'missing' | 'unknown_part' | null => {
  if (!isPlainObject(value)) return 'missing';
  const known: readonly unknown[] = [...required, ...optional];
  if (Reflect.ownKeys(value).some((name) => !known.includes(name))) return 'unknown_part';
  return required.every((name) => Object.hasOwn(value, name)) ? null : 'missing';
};
