import { DocumentPlanSchema } from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import { RENDER_LIMITS, renderDocument } from '../src/index.ts';
import { largestPlans } from './largest.ts';
import { requestFor } from './plans.ts';

/** ADR-016 has the measured times. This leaves room for a slow computer. */
const MOST_MILLISECONDS = 20_000;

describe.each(largestPlans())('the largest plan: %s', (_name, plan) => {
  it('is finished in time, and other work goes on', { timeout: 60_000 }, async () => {
    expect(DocumentPlanSchema.safeParse(plan).success).toBe(true);
    let ticks = 0;
    const timer = setInterval(() => (ticks += 1), 5);
    const from = performance.now();
    const { bytes } = await renderDocument(requestFor(plan), new AbortController().signal);
    clearInterval(timer);
    expect(performance.now() - from).toBeLessThan(MOST_MILLISECONDS);
    expect(bytes.length).toBeLessThan(RENDER_LIMITS.fileBytes);
    expect(ticks).toBeGreaterThan(3);
  });

  it('ends soon after a stop', { timeout: 60_000 }, async () => {
    const controller = new AbortController();
    let stoppedAt = 0;
    setTimeout(() => {
      stoppedAt = performance.now();
      controller.abort(new Error('stop'));
    }, 100);
    await expect(renderDocument(requestFor(plan), controller.signal)).rejects.toThrow('stop');
    expect(performance.now() - stoppedAt).toBeLessThan(2_000);
  });
});
