import { isObject, UnreadableStream, type StreamData } from './sse.ts';

/* Small helpers for the readers. They refuse instead of guessing. */

export const unreadable = (why: string): never => {
  throw new UnreadableStream(why);
};

export const objectAt = (data: StreamData, name: string): StreamData => {
  const value = data[name];
  return isObject(value) ? value : unreadable(`No object "${name}"`);
};

export const textAt = (data: StreamData, name: string): string => {
  const value = data[name];
  return typeof value === 'string' ? value : unreadable(`No text "${name}"`);
};

export const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

export const requestIdOf = (value: unknown): string | null =>
  typeof value === 'string' && /^[\w-]{1,200}$/.test(value) ? value : null;

const isNothing = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  value === 0 ||
  (isObject(value) && Object.values(value).every(isNothing));

/** Whether a report names something that nobody here knows. It could be billed. */
export const hasOtherAmounts = (data: StreamData, known: readonly string[]): boolean =>
  Object.entries(data).some(([name, value]) => !known.includes(name) && !isNothing(value));
