import type { BrowserStepResult } from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import { browserReport } from '../src/index.ts';

const step = (action: BrowserStepResult['action'], index: number): BrowserStepResult => ({
  index,
  action,
  outcome: 'failed',
  reason: 'timeout',
  screenshotId: null,
});
const NO_CLAIMS = { claims: 0, dropped: 0, claimsOverLimit: 0 };

describe('the report of a browser task', () => {
  it.each([
    ['id', 'gagal: waktu habis; jika Anda sudah menyetujuinya, formulirnya mungkin tetap terkirim'],
    ['en', 'failed: out of time; if you had approved it, the form may have been sent all the same'],
  ] as const)('does not say that a late form was not sent (%s)', (locale, text) => {
    const steps = [step({ type: 'read' }, 0), step({ type: 'submit', target: 'Daftar' }, 1)];
    const [read, submit] = browserReport(steps, NO_CLAIMS, locale).before.split('\n').slice(-2);
    expect(submit).toContain(text);
    expect(read).not.toContain(';');
  });
});
