import {
  MessageSchema,
  microIdr,
  type ErrorCode,
  type LocalState,
  type Message,
  type RunEvent,
} from '@ai-hub/contracts';
import { createTranslator, formatMicroIdr } from '@ai-hub/i18n';
import { withAnswers } from '@ai-hub/mock-client/local-state';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { recordRun } from '../../../packages/server-client/src/recording.ts';
import { branchOf } from '../src/branches.ts';
import { exportConversation } from '../src/conversation-export.ts';
import { Conversation } from '../src/Conversation.tsx';
import { FilesContext } from '../src/files.ts';
import { PreferencesProvider, type PreferenceStores } from '../src/preferences.tsx';
import { buildRealRequest, realOutcomeOf } from '../src/real-answers.ts';

/*
 * The same end of a real answer in four places: the notice at once, what is stored, the history
 * after a reload and the exported file. None may say less about its cost than the one before, except
 * that an amount that is only held is not stored, because its bill can be booked later.
 */

const uuid = (n: number): string => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-12-31T04:00:00.000Z';
const HIGHEST = microIdr(12_000_000_001);
const USED = microIdr(18_000_003);
const NOTHING = /(?:Rp|IDR)\s?0(?![\d.,]*[1-9])/;
const RUN = uuid(1);
const ANSWER = uuid(2);
const QUESTION = uuid(3);
const CONVERSATION = uuid(4);

type EventOf<K extends RunEvent['kind']> = Extract<RunEvent, { kind: K }>;
const event = <K extends RunEvent['kind']>(kind: K, payload: EventOf<K>['payload']): RunEvent =>
  ({ runId: RUN, seq: 1, timestamp: at, kind, payload }) as RunEvent;
const started = event('run.started', { modelId: 'invented-model', mode: 'live' });
const text = event('text.delta', { messageId: ANSWER, text: 'Jawaban' });
const bill = event('usage.reported', {
  usage: {
    providerRequestId: 'invented-1',
    reportedAt: at,
    inputTokens: 1,
    outputTokens: 1,
    reasoningTokens: 0,
    cachedInputTokens: 0,
    toolCharge: null,
    totalCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: USED },
    priceVersion: 'invented-1',
    status: 'confirmed',
  },
});
const completed = (cutOff?: 'output_limit') =>
  event('run.completed', { messageId: ANSWER, ...(cutOff && { cutOff }) });
const cancelled = (reason: EventOf<'run.cancelled'>['payload']['reason']) =>
  event('run.cancelled', { reason });
const failed = (code: ErrorCode) =>
  event('run.failed', {
    error: { code, humanMessage: 'Text', requestId: uuid(9), retryable: false, details: {} },
  });

const question: Message = {
  id: QUESTION,
  conversationId: CONVERSATION,
  role: 'user',
  contentParts: [{ type: 'text', text: 'Halo' }],
  createdAt: at,
  parentId: null,
  modelId: null,
  mode: 'live',
};
const conversation = {
  id: CONVERSATION,
  projectId: null,
  title: 'Halo',
  mode: 'live',
  createdAt: at,
  updatedAt: at,
} as const;

/** What the browser reads after a reload. Everything has to be valid for the contract. */
const store = (events: readonly RunEvent[]): Message[] => {
  const state = {
    conversations: [conversation],
    messages: [question],
    citations: [],
  } as unknown as LocalState;
  const request = buildRealRequest(
    { prompt: 'Halo', modelId: 'invented-model', accepted: HIGHEST },
    'id',
  );
  const place = { runId: RUN, questionId: QUESTION, conversationId: CONVERSATION };
  const record = recordRun(request, events, 'id', () => uuid(8));
  const { messages } = withAnswers(state, place, record, at, 'live');
  return messages.map((message) => MessageSchema.parse(JSON.parse(JSON.stringify(message))));
};

const fixed = <T>(value: T) => ({
  get: () => value,
  set: () => undefined,
  migrate: () => undefined,
  adopt: () => undefined,
  subscribe: () => () => undefined,
});
const storesOf = (locale: 'id' | 'en'): PreferenceStores => ({
  locale: fixed(locale),
  theme: fixed('dark'),
  intro: fixed('done'),
});
const show = (locale: 'id' | 'en', messages: Message[]): string =>
  renderToStaticMarkup(
    createElement(
      PreferencesProvider,
      {
        stores: storesOf(locale),
        children: null,
      },
      createElement(
        FilesContext,
        {
          value: {
            samples: [],
            download: async () => undefined,
            read: () => Promise.reject(new Error('unused')),
            isGone: () => true,
          },
        },
        createElement(Conversation, {
          state: { citations: [] } as unknown as LocalState,
          branch: branchOf(messages, null),
          storedCount: messages.length,
          models: [],
          run: null,
          canAnswerAgain: false,
          onAgain: () => undefined,
          edits: {},
          canEdit: false,
          canSendEdit: false,
          estimate: null,
          onEdit: () => undefined,
          onSendEdit: () => undefined,
          onVersion: () => undefined,
          liveEndRef: null,
        }),
      ),
    ),
  );
const write = (locale: 'id' | 'en', messages: Message[]): string =>
  exportConversation({
    conversation,
    state: { messages, citations: [], files: [], artifacts: [], instructions: [], notes: [] },
    models: [],
    samples: [],
    t: createTranslator(locale),
    locale,
    now: at,
  });

const ENDS = [
  ['refused, with a bill', [bill, failed('PROVIDER_FAILED')], USED],
  ['stopped, with a bill', [bill, cancelled('user')], USED],
  ['ended by an administrator, with a bill', [bill, cancelled('budget')], USED],
  ['too late, with a bill', [bill, failed('PROVIDER_TIMEOUT')], USED],
  ['lost after its bill', [bill, failed('SERVER_FAILED')], USED],
  ['stopped before it was sent', [cancelled('user')], 0],
  ['refused before it was sent', [failed('MODE_DISABLED')], 0],
  ['of an unknown cost', [failed('UNKNOWN_USAGE')], null],
  ['of a cost that was taken back', [bill, failed('UNKNOWN_USAGE')], null],
  ['lost', [failed('SERVER_FAILED')], null],
] as const;

describe.each([
  ['with a text', [started, text]],
  ['without any text', [started]],
])('an incomplete real answer %s', (_name, begin) => {
  const hasText = begin.length === 2;

  it.each(ENDS)('%s says the same everywhere', (_end, end, amount) => {
    const events = [...begin, ...end];
    const { cost } = realOutcomeOf(events, { highest: HIGHEST, wasStopped: false });
    const noticed = cost.kind === 'known' ? cost.amount : cost.kind === 'none' ? 0 : null;
    expect(noticed, 'the notice').toBe(amount);

    const messages = store(events);
    const answer = messages[1];
    expect(messages).toHaveLength(2);
    expect(answer?.ending).toBe(end.at(-1)?.kind === 'run.cancelled' ? 'stopped' : 'failed');
    expect(answer?.contentParts).toHaveLength(hasText ? 1 : 0);
    expect(answer?.charge).toEqual(
      amount === null ? undefined : { kind: 'real', currency: 'IDR', amountMicroIdr: amount },
    );

    for (const locale of ['id', 'en'] as const) {
      const t = createTranslator(locale);
      for (const shown of [show(locale, messages), write(locale, messages)]) {
        expect(shown.includes(t('export.noAnswer'))).toBe(!hasText);
        expect(shown.split(t('real.costNotHere'))).toHaveLength(amount === null ? 2 : 1);
        if (amount === null) expect(shown).not.toMatch(NOTHING);
        else {
          expect(shown).toContain(
            t('real.cost', { amount: formatMicroIdr(locale, microIdr(amount)) }),
          );
        }
      }
    }
  });
});

it.each([
  ['complete', completed(), undefined],
  ['cut off', completed('output_limit'), 'output_limit'],
])('a real answer that is %s keeps its cost and has not ended early', (_name, end, cutOff) => {
  const [, answer] = store([started, text, bill, end]);
  expect(answer).toMatchObject({ charge: { amountMicroIdr: USED } });
  expect(answer?.cutOff).toBe(cutOff);
  expect(answer?.ending).toBeUndefined();
});
