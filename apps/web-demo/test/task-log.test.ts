import { BrowserStepResultSchema, SourceCheckSchema } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import { describe, expect, it } from 'vitest';
import {
  browserActionText,
  browserReasonText,
  loggedSteps,
  sourceReasonText,
} from '../src/browser-text.ts';
import { plainText } from '../src/plain-text.ts';
import { clockText, minutesText, secondsUntil, spokenMinutes } from '../src/time-left.ts';

describe('a text from outside', () => {
  it('names every character that no one sees, and keeps the lines', () => {
    expect(plainText('a\u202Egnp.exe')).toBe('a[U+202E]gnp.exe');
    expect(plainText('a\u200Bb\u0000c\u2066d\u{E0041}')).toBe(
      'a[U+200B]b[U+0000]c[U+2066]d[U+E0041]',
    );
    expect(plainText('satu\r\ndua\ntiga')).toBe('satu\ndua\ntiga');
    expect(plainText('<b>biasa</b>')).toBe('<b>biasa</b>');
  });

  it('keeps a text that is read from the right apart from the words around it', () => {
    expect(plainText('שלום')).toBe('\u2068שלום\u2069');
    expect(plainText('مرحبا\u2069')).toBe('\u2068مرحبا[U+2069]\u2069');
  });
});

for (const locale of ['id', 'en'] as const) {
  const t = createTranslator(locale);

  it(`has a text of its own for every reason, ${locale}`, () => {
    const reasons = SourceCheckSchema.shape.reason
      .unwrap()
      .options.map((reason) =>
        sourceReasonText(t, { url: 'x', title: null, outcome: 'failed', reason }),
      );
    expect(new Set(reasons).size).toBe(SourceCheckSchema.shape.reason.unwrap().options.length);
    const own = BrowserStepResultSchema.shape.reason.unwrap().options;
    const read = { type: 'read' } as const;
    expect(new Set(own.map((reason) => browserReasonText(t, { action: read, reason }))).size).toBe(
      own.length,
    );
    // Nobody knows whether a form arrived whose answer came too late.
    const submit = { type: 'submit', target: 'Kirim' } as const;
    expect(browserReasonText(t, { action: submit, reason: 'timeout' })).toBe(t('browser.whyLate'));
  });

  it(`shows the whole name and value of an action, ${locale}`, () => {
    const text = browserActionText(t, { type: 'fill', target: '<i>', value: '{value}\u202E' });
    expect(text).toContain('<i>');
    expect(text).toContain('{value}[U+202E]');
  });
}

it('puts what happened next to its step of the plan', () => {
  const action = { type: 'read' } as const;
  const result = { index: 1, action, outcome: 'done', reason: null, screenshotId: null } as const;
  const plan = [0, 1, 2].map(() => ({ action, needsApproval: false }));
  expect(loggedSteps(plan, [result]).map((step) => step.result)).toEqual([null, result, null]);
  expect(loggedSteps(null, [result])).toEqual([{ action, needsApproval: false, result }]);
});

it('counts a pause in seconds, and is read aloud only at its start and shortly before its end', () => {
  const start = Date.parse('2026-12-26T12:00:00.000Z');
  const until = '2026-12-26T12:10:00.000Z';
  expect(secondsUntil(until, start)).toBe(600);
  expect(secondsUntil(until, start + 700_000)).toBe(0);
  expect([600, 61, 9, 0].map(clockText)).toEqual(['10:00', '1:01', '0:09', '0:00']);
  const spoken = Array.from({ length: 601 }, (_, passed) => spokenMinutes(600 - passed, 600));
  expect(spoken.filter((minutes, index) => minutes !== spoken[index - 1])).toEqual([10, 1]);
  expect(minutesText('id', 10)).toBe('10 menit');
  expect(minutesText('en', 1)).toBe('1 minute');
});
