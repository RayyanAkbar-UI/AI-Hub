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
  'billing.breakdownItem': { part: 'string', credits: 'number' },
  'composer.modelUnavailable': { name: 'string', reason: 'string' },
  'question.version': { current: 'number', total: 'number' },
  'composer.project': { name: 'string' },
  'run.step': { current: 'number', total: 'number' },
  'history.attached': { name: 'string' },
  'history.delete': { title: 'string' },
  'artifact.preview': { name: 'string' },
  'artifact.previewHide': { name: 'string' },
  'artifact.previewAlt': { name: 'string' },
  'onboarding.step': { current: 'number', total: 'number' },
  'approval.costValue': { credits: 'number' },
  'consent.memoryStatusOn': { time: 'string' },
  'project.delete': { name: 'string' },
  'note.delete': { text: 'string' },
  'billing.estimateChanged': { credits: 'number' },
  'server.creditsAmount': { credits: 'number' },
  'server.heldNow': { runs: 'number' },
  'server.runCredits': { used: 'number', released: 'number' },
  'server.runHeld': { held: 'number' },
  'server.accountConsentAt': { time: 'string' },
  'server.localLeft': { time: 'string' },
  'server.localUnconfirmed': { time: 'string' },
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
