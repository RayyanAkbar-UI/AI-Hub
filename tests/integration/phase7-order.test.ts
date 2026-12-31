import type { Job } from '@ai-hub/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { canRunPostgres } from '../../packages/storage/test/cluster.ts';
import {
  answers,
  auditReal,
  costOf,
  createStage,
  HIGHEST,
  inputsOf,
  neverCloses,
  pause,
  simulatedMoney,
  staysSilent,
  STEP,
  stopsHalfway,
  TOKENS,
  type Behaviour,
  type Moment,
  type Stage,
} from './phase7-support.ts';

/*
 * The order of start, stop and settlement (ADR-027), attacked at every point between two steps
 * (P7-08). The pretended provider counts connections and requests on its side.
 */

const COST = costOf(TOKENS);

describe.skipIf(!canRunPostgres)('the order of a real call', { timeout: 60_000 }, () => {
  let stage: Stage;
  let before: string;

  beforeAll(async () => {
    stage = await createStage();
    await stage.enter(inputsOf());
  }, 60_000);
  afterAll(() => stage.stop());
  beforeEach(async () => {
    stage.provider.behaviour = answers();
    await stage.clearLimits();
    await stage.server.admin.json('POST', '/admin/beta/pause', { isPaused: false });
    await stage.approve();
    before = await simulatedMoney(stage.owner);
  });
  afterEach(async () => {
    expect(await auditReal(stage.owner)).toEqual([]);
    expect(await simulatedMoney(stage.owner)).toBe(before);
  });

  const admin = (path: string, body?: object) => () => stage.server.admin.json('POST', path, body);
  /** Whoever stops, and what is the reason afterwards. */
  const STOPS: readonly (readonly [
    string,
    (job: Job | undefined) => Promise<unknown>,
    string | null,
  ])[] = [
    ['the end of the approval', admin('/real/stop'), 'stopped'],
    ['the pause', admin('/admin/beta/pause', { isPaused: true }), 'paused'],
    ['the stop of all tasks', admin('/admin/beta/stop'), 'paused'],
  ];
  const lastJob = async (): Promise<Job> => {
    const { rows } = await stage.owner.query<{ id: string }>(
      "SELECT id FROM runs WHERE mode = 'live' ORDER BY created_at DESC LIMIT 1",
    );
    return stage.person.json('GET', `/runs/${rows[0]?.id ?? ''}`);
  };
  const connections = () => stage.provider.connections();

  describe.each(STOPS)('%s', (_who, stop, reason) => {
    /** Stops while the answer of the database stands still, and counts from the answer to the stop. */
    const stopWhile = (step: string) => {
      const seen: { atAnswer?: number } = {};
      stage.server.breakNextCommit(step, 'held', async () => {
        const stopped = stop(undefined).then(() => (seen.atAnswer = connections()));
        // One of them waits for the task, which waits for this.
        await Promise.race([stopped, pause(500)]);
      });
      return seen;
    };

    it('after the reservation and before the mark sends nothing and holds nothing', async () => {
      const [count, seen] = [connections(), stopWhile(STEP.reserve)];
      const job = await stage.ask();
      const { status } = await stage.ended(job);
      expect(status).not.toBe('completed');
      await pause(300);
      expect(connections()).toBe(count);
      expect(seen.atAnswer).toBe(count);
      expect(await stage.status()).toMatchObject({
        offReason: reason,
        calls: 0,
        reservedMicroIdr: 0,
        settledMicroIdr: 0,
      });
    });

    it('after the mark and before sending sends nothing and holds everything', async () => {
      const [count, seen] = [connections(), stopWhile(STEP.mark)];
      const { status, error } = await stage.ended(await stage.ask());
      expect([status, error?.code]).toEqual(['failed', 'UNKNOWN_USAGE']);
      await pause(300);
      expect(connections()).toBe(count);
      expect(seen.atAnswer).toBe(count);
      expect(await stage.status()).toMatchObject({
        offReason: reason,
        calls: 1,
        settledMicroIdr: 0,
        held: { count: 1, amountMicroIdr: HIGHEST },
      });
    });

    it.each<[string, Behaviour]>([
      ['a question without an answer', staysSilent],
      ['half of an answer', stopsHalfway],
    ])(
      'during %s closes the connection in about a second and holds everything',
      async (_w, how) => {
        stage.provider.behaviour = how;
        const count = stage.provider.questions.length;
        const job = await stage.ask();
        await expect.poll(() => stage.provider.questions.length).toBe(count + 1);
        await pause(100);
        const since = performance.now();
        await stop(job);
        const { error } = await stage.ended(job);
        expect(performance.now() - since).toBeLessThan(1_600);
        expect(error?.code).toBe('UNKNOWN_USAGE');
        await expect.poll(() => stage.provider.open()).toBe(0);
        expect(stage.provider.questions.length).toBe(count + 1);
        expect(await stage.status()).toMatchObject({
          offReason: reason,
          held: { count: 1, amountMicroIdr: HIGHEST },
        });
      },
    );

    it('while only the connection is still open books the known cost', async () => {
      stage.provider.behaviour = neverCloses;
      const job = await stage.ask();
      await expect
        .poll(async () => {
          const { rowCount } = await stage.owner.query(
            "SELECT FROM run_events WHERE run_id = $1 AND event ->> 'kind' = 'text.delta'",
            [job.id],
          );
          return rowCount;
        })
        .toBe(1);
      await pause(100);
      await stop(job);
      await stage.ended(job);
      expect(await stage.status()).toMatchObject({
        offReason: reason,
        settledMicroIdr: COST,
        reservedMicroIdr: 0,
      });
    });

    it('during the settlement changes nothing about the cost', async () => {
      const seen = stopWhile(STEP.settle);
      const { status } = await stage.ended(await stage.ask());
      expect(status).toBe('completed');
      await expect.poll(() => seen.atAnswer).toBeDefined();
      expect(await stage.status()).toMatchObject({
        offReason: reason,
        calls: 1,
        settledMicroIdr: COST,
        reservedMicroIdr: 0,
      });
    });

    it('refuses the next question until it is allowed again', async () => {
      const prepared = await stage.prepare();
      await stop(undefined);
      const count = connections();
      const refused = await stage.person.send('POST', '/real/runs', prepared);
      expect(refused.ok).toBe(false);
      expect(await refused.json()).toMatchObject({ details: { reason } });
      expect(connections()).toBe(count);
    });
  });

  it.each(Object.entries(STEP))(
    'a new approval is refused while the answer to "%s" is on its way',
    async (step, marker) => {
      let refusal: unknown;
      let written: string | undefined;
      const { approval } = await stage.status();
      stage.server.breakNextCommit(marker, 'held', async () => {
        await stage.approve().then(
          (id) => (written = id),
          (error: unknown) => (refusal = error),
        );
      });
      const job = await stage.ask();
      await stage.ended(job);
      const after = await stage.status();
      if (step === 'settle') {
        // The call has ended in the database, so the new one begins with nothing used.
        expect(after.approval?.id).toBe(written);
        expect(after).toMatchObject({ calls: 0, settledMicroIdr: 0 });
      } else {
        expect(refusal).toMatchObject({ reason: 'busy' });
        expect(after.approval?.id).toBe(approval?.id);
        expect(after).toMatchObject({ calls: 1, settledMicroIdr: COST });
      }
    },
  );

  it('a stop by the person at any of 40 moments never leaves a doubt', async () => {
    const outcomes = new Set<string>();
    for (let index = 0; index < 40; index += 1) {
      await stage.clearLimits();
      // Held money of the calls before would soon fill the approval.
      if (index % 4 === 0 && index > 0) await stage.approve();
      const start = await stage.status();
      const count = stage.provider.questions.length;
      const job = await stage.ask();
      await pause((index % 20) * 2);
      const stopped = await stage.person.json<Job>('POST', `/runs/${job.id}/cancel`);
      const sent = stage.provider.questions.length - count;
      const end = await stage.status();
      const [calls, settled, held] = [
        end.calls - start.calls,
        end.settledMicroIdr - start.settledMicroIdr,
        end.held.count - start.held.count,
      ];
      outcomes.add(`${stopped.status} ${calls} ${settled} ${held}`);
      // Free only without a mark. With it, either the exact cost or everything held.
      if (calls === 0) expect([sent, settled, held]).toEqual([0, 0, 0]);
      else
        expect([
          [COST, 0],
          [0, 1],
        ]).toContainEqual([settled, held]);
      expect(sent).toBeLessThanOrEqual(calls);
      expect(await auditReal(stage.owner)).toEqual([]);
    }
    expect(outcomes.size).toBeGreaterThan(1);
  });

  /** What has to be left after the server was killed there. */
  const KILLS: readonly (readonly [
    string,
    keyof typeof STEP | Behaviour,
    Moment,
    { calls: number; settled: number; held: number; sent: number },
  ])[] = [
    ['before the mark', 'reserve', 'after the commit', { calls: 0, settled: 0, held: 0, sent: 0 }],
    ['in the mark', 'mark', 'before the commit', { calls: 0, settled: 0, held: 0, sent: 0 }],
    ['after the mark', 'mark', 'after the commit', { calls: 1, settled: 0, held: 1, sent: 0 }],
    ['after sending', staysSilent, 'after the commit', { calls: 1, settled: 0, held: 1, sent: 1 }],
    ['in an answer', stopsHalfway, 'after the commit', { calls: 1, settled: 0, held: 1, sent: 1 }],
    [
      'in the settlement',
      'settle',
      'before the commit',
      { calls: 1, settled: 0, held: 1, sent: 1 },
    ],
    [
      'after the settlement',
      'settle',
      'after the commit',
      { calls: 1, settled: COST, held: 0, sent: 1 },
    ],
  ];
  it.each(KILLS)(
    'a server killed %s loses and repeats nothing',
    async (_w, where, moment, left) => {
      const { questions } = stage.provider;
      const count = questions.length;
      if (typeof where !== 'string') stage.provider.behaviour = where;
      await stage.server.crashDuring(async () => {
        const prepared = await stage.prepare();
        const reached =
          typeof where === 'string'
            ? stage.gate.holdAt(STEP[where], moment)
            : expect.poll(() => questions.length).toBe(count + 1);
        const asked = stage.person.send('POST', '/real/runs', prepared).catch(() => undefined);
        await reached;
        await pause(150);
        void asked;
      });
      stage.provider.behaviour = answers();
      // Long enough for the regular work of the new server.
      await pause(400);
      expect(questions.length).toBe(count + left.sent);
      expect(await stage.status()).toMatchObject({
        calls: left.calls,
        settledMicroIdr: left.settled,
        reservedMicroIdr: left.held * HIGHEST,
        held: { count: left.held },
      });
      const { status, error } = await lastJob();
      if (left.settled > 0) expect(status).toBe('completed');
      else if (left.held > 0) expect(error?.code).toBe('UNKNOWN_USAGE');
      else expect(status).not.toBe('completed');
    },
  );
});
