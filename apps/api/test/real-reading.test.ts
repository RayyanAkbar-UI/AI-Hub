import { type RunEvent } from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { readRealCall, REAL_STOP_MS } from '../src/real.ts';
import { REAL_USED, realUsage } from './pretended-adapter.ts';

/** What the product uses, so the test shows its real time. */
const STOP_MS = 1_000;
const messageId = randomUUID();
const event = (seq: number, body: object) =>
  ({
    runId: messageId,
    seq,
    timestamp: new Date().toISOString(),
    ...body,
  }) as RunEvent;

/** Reports and ends `endMs` after the stop, and closes `closeMs` after that. */
const read = async (endMs: number, closeMs: number) => {
  const stop = new AbortController();
  const adapter = async function* () {
    yield event(1, { kind: 'run.started', payload: { modelId: 'invented', mode: 'live' } });
    yield event(2, { kind: 'text.delta', payload: { messageId, text: 'Jawaban' } });
    stop.abort();
    await sleep(endMs);
    yield event(3, { kind: 'usage.reported', payload: { usage: realUsage(REAL_USED) } });
    yield event(4, { kind: 'run.completed', payload: { messageId } });
    await sleep(closeMs);
  };
  let stoppedAt = 0;
  stop.signal.addEventListener('abort', () => (stoppedAt = performance.now()));
  const outcome = await readRealCall(adapter, stop.signal, async () => undefined);
  return { outcome, waitedMs: performance.now() - stoppedAt };
};

describe('after a stop', () => {
  it('the wait is one second', () => {
    expect(REAL_STOP_MS).toBe(STOP_MS);
  });

  it('a late end does not begin the wait again, and the cost stays unknown', async () => {
    const { outcome, waitedMs } = await read(STOP_MS * 0.75, STOP_MS * 10);
    expect(outcome).toMatchObject({ usage: { kind: 'unknown' }, reported: REAL_USED });
    // With a wait of its own for the closing, this would be 1.75 times as long.
    expect(waitedMs).toBeLessThan(STOP_MS * 1.5);
  });

  it('a result that is complete in time is known', async () => {
    const { outcome } = await read(STOP_MS * 0.25, STOP_MS * 0.25);
    expect(outcome).toMatchObject({
      usage: { kind: 'known', amount: REAL_USED },
      end: { kind: 'completed' },
    });
  });
});
