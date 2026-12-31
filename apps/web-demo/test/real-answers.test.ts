import {
  AiHubError,
  LIVE_BOUNDS,
  LIVE_REFUSAL_CODES,
  LiveOffReasonSchema,
  LiveTaskRequestSchema,
  microIdr,
  type ErrorCode,
  type Estimate,
  type LiveStatus,
  type Locale,
  type MicroIdr,
  type RunEvent,
  type Usage,
} from '@ai-hub/contracts';
import { catalogs, createTranslator } from '@ai-hub/i18n';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { isErrorNotice, noticeText } from '../src/notice-text.ts';
import { PreferencesProvider, type PreferenceStores } from '../src/preferences.tsx';
import {
  buildRealRequest,
  highestCostOf,
  realCostText,
  realOutcomeOf,
  realReasonOf,
  realReasonText,
  type RealReason,
} from '../src/real-answers.ts';
import { lastDayOf, parseRupiah, remainingOf } from '../src/real-money.ts';
import { RealComposer } from '../src/RealComposer.tsx';
import type { Notice } from '../src/use-workspace.ts';

const uuid = (n: number): string => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-12-30T04:00:00.000Z';
const LOCALES = ['id', 'en'] as const;
const REASONS = Object.keys(LIVE_REFUSAL_CODES) as RealReason[];
const HIGHEST = microIdr(12_000_000_001);
/** An amount of nothing, however it is written. */
const NOTHING = /(?:Rp|IDR)\s?0(?![\d.,]*[1-9])/;

type EventOf<K extends RunEvent['kind']> = Extract<RunEvent, { kind: K }>;
const event = <K extends RunEvent['kind']>(kind: K, payload: EventOf<K>['payload']): RunEvent =>
  ({ runId: uuid(1), seq: 1, timestamp: at, kind, payload }) as RunEvent;
const bill = (amountMicroIdr: MicroIdr): RunEvent => {
  const usage: Usage = {
    providerRequestId: 'invented-1',
    reportedAt: at,
    inputTokens: 1,
    outputTokens: 1,
    reasoningTokens: 0,
    cachedInputTokens: 0,
    toolCharge: null,
    totalCharge: { kind: 'real', currency: 'IDR', amountMicroIdr },
    priceVersion: 'invented-1',
    status: 'confirmed',
  };
  return event('usage.reported', { usage });
};
const failed = (code: ErrorCode, details = {}): RunEvent =>
  event('run.failed', {
    error: { code, humanMessage: 'Text', requestId: uuid(3), retryable: false, details },
  });
const outcome = (events: readonly RunEvent[], wasStopped = false) =>
  realOutcomeOf(events, { highest: HIGHEST, wasStopped });

describe('the reasons of the service', () => {
  it('have exactly one text each', () => {
    const keys = Object.keys(catalogs.id)
      .filter((key) => key.startsWith('real.reason.'))
      .map((key) => key.replace('real.reason.', ''));
    expect(keys.toSorted()).toEqual(REASONS.toSorted());
  });

  it.each(LOCALES)('each say something of their own in %s', (locale) => {
    const t = createTranslator(locale);
    const texts = REASONS.map((reason) => realReasonText(t, reason));
    expect(new Set(texts).size).toBe(REASONS.length);
    for (const text of texts) expect(text).not.toMatch(/_|\{|\bnull\b/);
  });

  it('are read from an error only if the service named one', () => {
    const errorWith = (details: Record<string, string>) =>
      new AiHubError({
        code: 'MODE_DISABLED',
        humanMessage: 'Text',
        requestId: uuid(3),
        retryable: false,
        details,
      });
    for (const reason of REASONS) expect(realReasonOf(errorWith({ reason }))).toBe(reason);
    expect(realReasonOf(errorWith({ reason: 'toString' }))).toBeNull();
    expect(realReasonOf(errorWith({}))).toBeNull();
    expect(realReasonOf(new Error('busy'))).toBeNull();
  });
});

describe('a real request', () => {
  it('holds the question and nothing else', () => {
    const request = buildRealRequest({ prompt: 'Halo', modelId: 'm', accepted: HIGHEST }, 'id');
    expect(LiveTaskRequestSchema.safeParse(request).success).toBe(true);
    expect(request).toMatchObject({
      attachmentIds: [],
      memoryScope: 'none',
      maxOutputTokens: LIVE_BOUNDS.outputTokens,
      maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: HIGHEST },
    });
    expect(request).not.toHaveProperty('conversationId');
    expect(request).not.toHaveProperty('questionId');
  });

  it('accepts no estimate in credits', () => {
    const real = { kind: 'real', currency: 'IDR', amountMicroIdr: HIGHEST };
    const credits = { kind: 'simulated', simulatedCredits: 5 };
    const read = (mode: string, worstCaseCharge: object) =>
      highestCostOf({ mode, worstCaseCharge } as unknown as Estimate);
    expect(read('live', real)).toBe(HIGHEST);
    expect(read('live', credits)).toBeNull();
    expect(read('mock', real)).toBeNull();
  });
});

describe('the end of a real answer', () => {
  const started = event('run.started', { modelId: 'm', mode: 'live' });
  const known = { kind: 'known', amount: 18_000_003 };
  const used = bill(microIdr(18_000_003));
  const completed = (cutOff?: 'output_limit') =>
    event('run.completed', { messageId: uuid(2), ...(cutOff && { cutOff }) });
  const cancelled = (reason: EventOf<'run.cancelled'>['payload']['reason']) =>
    event('run.cancelled', { reason });

  it.each([
    ['complete', [used, completed()], 'completed', known],
    ['cut off', [used, completed('output_limit')], 'cut_off', known],
    ['complete without a bill', [completed()], 'completed', { kind: 'unclear' }],
    ['stopped, with a bill', [used, cancelled('user')], 'stopped', known],
    ['stopped before it was sent', [cancelled('user')], 'stopped', { kind: 'none' }],
    ['ended by an administrator', [used, cancelled('budget')], 'off', known],
    ['deleted here', [cancelled('deleted')], 'deleted', { kind: 'unclear' }],
    ['reset here', [cancelled('reset')], 'reset', { kind: 'unclear' }],
    ['unknown', [failed('UNKNOWN_USAGE')], 'failed', { kind: 'held', amount: HIGHEST }],
    ['refused with a bill', [used, failed('PROVIDER_FAILED')], 'failed', known],
    ['refused before sending', [failed('PROVIDER_FAILED')], 'failed', { kind: 'none' }],
    ['no answer of the service', [failed('SERVER_FAILED')], 'failed', { kind: 'unclear' }],
    ['no events', [], 'failed', { kind: 'unclear' }],
    [
      'refused for a reason',
      [failed('MODE_DISABLED', { reason: 'stopped' })],
      { reason: 'stopped' },
      { kind: 'none' },
    ],
  ] as const)('%s', (_name, events, ending, cost) => {
    expect(outcome([started, ...events])).toEqual({ ending, cost });
  });

  it('never knows the cost if the service says that it is unknown', () => {
    expect(outcome([started, used, failed('UNKNOWN_USAGE')], true)).toEqual({
      ending: 'stopped',
      cost: { kind: 'held', amount: HIGHEST },
    });
  });

  it.each(LOCALES)('never shows an unknown or a small cost as nothing in %s', (locale) => {
    const t = createTranslator(locale);
    const costs = [
      { kind: 'held', amount: HIGHEST },
      { kind: 'unclear' },
      { kind: 'known', amount: microIdr(1) },
      { kind: 'known', amount: microIdr(499_999) },
      { kind: 'known', amount: microIdr(18_000_003) },
    ] as const;
    for (const cost of costs) {
      const text = realCostText(t, locale, cost);
      expect(text).not.toMatch(NOTHING);
      expect(text).not.toBe(t('real.costNone'));
      const notice: Notice = { kind: 'real_ended', ending: 'failed', cost, failure: null };
      expect(noticeText(t, locale, notice)).toContain(text);
      expect(isErrorNotice(notice)).toBe(true);
    }
    // Micro-rupiah are written in full, so that nothing is rounded away.
    const separator = locale === 'id' ? ',' : '.';
    expect(realCostText(t, locale, costs[4])).toContain(`18${separator}000003`);
    expect(realCostText(t, locale, costs[2])).toContain(`0${separator}000001`);
  });
});

describe('an amount that a person types', () => {
  it.each([
    ['id', '18', 18_000_000],
    ['id', ' 18,25 ', 18_250_000],
    ['id', '0,000001', 1],
    ['id', '0', 0],
    ['en', '18.25', 18_250_000],
    // As `real bill` prints them.
    ['id', '1250,069900', 1_250_069_900],
    ['en', '1250.069900', 1_250_069_900],
  ] as const)('%s: %s', (locale, text, amount) => {
    expect(parseRupiah(locale, text)).toBe(amount);
  });

  it.each([
    ['id', '18.250'],
    ['id', '18.25'],
    ['id', '18.250,5'],
    ['en', '18,250'],
    ['en', '18,25'],
    ['en', '1,018.25'],
    // A fraction or thousands: nobody can tell.
    ['id', '1,250'],
    ['en', '1.250'],
    ['id', '1250,069'],
    ['en', '0.500'],
    ['id', ''],
    ['id', '-1'],
    ['id', '1e3'],
    ['id', 'Rp18'],
    ['id', '18,'],
    ['id', ',5'],
    ['id', '1,2,3'],
    ['id', '0,0000001'],
    ['id', '99999999999'],
    ['id', '１８'],
  ] as const)('%s refuses %s', (locale, text) => {
    expect(parseRupiah(locale, text)).toBeNull();
  });
});

const STATUS: LiveStatus = {
  offReason: null,
  approval: {
    id: uuid(9),
    provider: 'openai',
    modelId: 'invented-model',
    limitMicroIdr: microIdr(50_000_000_000),
    maxCalls: 20,
    startsAt: at,
    endsAt: '2027-01-06T17:00:00.000Z',
  },
  calls: 1,
  settledMicroIdr: microIdr(18_000_003),
  reservedMicroIdr: HIGHEST,
  held: { count: 1, amountMicroIdr: HIGHEST },
};

describe('the numbers of an approval', () => {
  it('count what is held as gone, and never fall below nothing', () => {
    expect(remainingOf(STATUS)).toBe(50_000_000_000 - 18_000_003 - 12_000_000_001);
    expect(remainingOf({ ...STATUS, settledMicroIdr: microIdr(60_000_000_000) })).toBe(0);
    expect(remainingOf({ ...STATUS, approval: null })).toBe(0);
  });

  it('name the last day that is still in it, in Jakarta', () => {
    // The first moment of 7 January there.
    expect(lastDayOf('en', '2027-01-06T17:00:00.000Z')).toMatch(/\b6\b/);
    expect(lastDayOf('id', '2027-01-06T17:00:00.000Z')).toMatch(/\b6\b/);
  });
});

describe('the form for a real question', () => {
  const fixed = <T>(value: T) => ({
    get: () => value,
    set: () => undefined,
    migrate: () => undefined,
    adopt: () => undefined,
    subscribe: () => () => undefined,
  });
  const storesOf = (locale: Locale): PreferenceStores => ({
    locale: fixed(locale),
    theme: fixed('dark'),
    intro: fixed('done'),
  });
  /** An apostrophe has another form in HTML. */
  const inHtml = (text: string): string => text.replaceAll("'", '&#x27;');
  const form = (locale: Locale, status: LiveStatus, question = 'Halo'): string =>
    renderToStaticMarkup(
      createElement(
        PreferencesProvider,
        { stores: storesOf(locale), children: null },
        createElement(RealComposer, {
          status,
          question,
          onQuote: () => Promise.reject(new Error('unused')),
          onQuestion: () => undefined,
          hasOtherChoices: true,
          running: false,
          onSend: () => undefined,
        }),
      ),
    );

  it.each(LOCALES)('names every reason why it is off, and then sends nothing, in %s', (locale) => {
    const t = createTranslator(locale);
    for (const offReason of LiveOffReasonSchema.options) {
      const html = form(locale, { ...STATUS, offReason });
      expect(html).toContain(inHtml(realReasonText(t, offReason)));
      expect(html).toMatch(/<button type="submit"[^>]*aria-disabled="true"/);
    }
    expect(form(locale, STATUS)).toMatch(/<button type="submit"[^>]*aria-disabled="false"/);
  });

  it.each(LOCALES)('says what is sent, what is not, and how long it may be, in %s', (locale) => {
    const t = createTranslator(locale);
    const html = form(locale, STATUS, 'x'.repeat(LIVE_BOUNDS.questionChars + 1));
    expect(html).toContain(t('real.sent', { provider: 'OpenAI' }));
    expect(html).toContain(t('real.kept', { provider: 'OpenAI' }));
    expect(html).toContain(t('real.unavailable'));
    expect(html).toContain(t('real.leftOut'));
    expect(html).toContain('aria-invalid="true"');
  });
});
