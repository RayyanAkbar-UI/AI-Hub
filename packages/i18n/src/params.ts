import type { MessageKey } from './types.ts';

type ParamType = 'string' | 'number';

/** Parameters each message needs, in every language. Messages not listed take none. */
export const messageParams = {
  'billing.balance': { credits: 'number' },
  'billing.estimate': { credits: 'number' },
  'run.completed': { credits: 'number' },
  'history.count': { count: 'number' },
  'history.sentAt': { time: 'string' },
  'artifact.meta': { extension: 'string', bytes: 'number' },
  'artifact.downloadNamed': { name: 'string' },
  'artifact.downloaded': { name: 'string' },
} as const satisfies Partial<Record<MessageKey, Readonly<Record<string, ParamType>>>>;

type Declared = typeof messageParams;
type ValueOf<T> = T extends 'number' ? number : string;

export type ParamsFor<K extends MessageKey> = K extends keyof Declared
  ? { readonly [P in keyof Declared[K]]: ValueOf<Declared[K][P]> }
  : undefined;

/** Makes the second argument of `t` required only when the message has parameters. */
export type TranslateArgs<K extends MessageKey> = K extends keyof Declared
  ? [params: ParamsFor<K>]
  : [];
