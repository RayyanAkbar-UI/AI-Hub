import { simulatedCredits as credits, type RunEvent, type Uuid } from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  appendEvent,
  createPool,
  decideAction,
  finishRun,
  findRun,
  grantCredits,
  listEvents,
  listUnfinishedRuns,
  markDispatched,
  readCredits,
  pauseRuns,
  readBudget,
  requestCancel,
  reserveRun,
  resumeRuns,
  resolveUsage,
  type NewRun,
  type RunResult,
} from '../src/index.ts';
import { canRunPostgres } from './cluster.ts';
import {
  addPerson,
  countWaiting,
  createTestDatabase,
  findImbalance,
  prepareRun,
  startRun,
  type TestDatabase,
  type TestPerson,
} from './support.ts';

const refusal = (name: string) => expect.objectContaining({ refusal: name }) as Error;

const completed = (amount: number): RunResult => ({
  status: 'completed',
  usage: { kind: 'confirmed', credits: credits(amount) },
  events: [],
});
const cancelled: RunResult = { status: 'cancelled', usage: { kind: 'none' }, events: [] };
const unknown: RunResult = {
  status: 'failed',
  usage: { kind: 'unknown' },
  errorCode: 'UNKNOWN_USAGE',
  events: [],
};

const outcomes = async (attempts: readonly Promise<unknown>[]) => {
  const results = await Promise.allSettled(attempts);
  return {
    fulfilled: results.filter(({ status }) => status === 'fulfilled').length,
    refusals: results.flatMap((result) =>
      result.status === 'rejected' ? [(result.reason as { refusal?: string }).refusal] : [],
    ),
  };
};

describe.skipIf(!canRunPostgres)('simulated ledger on PostgreSQL', () => {
  let database: TestDatabase;
  let admin: TestPerson;

  beforeAll(async () => {
    database = await createTestDatabase(10_000);
    admin = await addPerson(database, 0, 'admin');
  }, 60_000);
  afterAll(() => database.stop());
  // Whatever a test did, the entries, reservations and counters have to agree.
  afterEach(async () => expect(await findImbalance(database)).toBeUndefined());

  const balance = async (person: TestPerson) =>
    (await readCredits(database.app, person.id)).balance;
  const finish = (run: NewRun, result: RunResult) =>
    finishRun(database.app, run.ownerId, run.id, result);

  describe('30 attempts at once', () => {
    it('never exceed the credits of one person', async () => {
      const person = await addPerson(database, 100);
      const runs = await Promise.all(
        Array.from({ length: 30 }, () => prepareRun(database, person, 40)),
      );
      const { fulfilled, refusals } = await outcomes(
        runs.map((run) => reserveRun(database.app, run)),
      );
      expect(fulfilled).toBe(2);
      expect(refusals).toEqual(Array.from({ length: 28 }, () => 'person_limit'));
      expect(await balance(person)).toMatchObject({ reserved: 80, available: 20 });
    });

    it('never exceed the limit of the period, whoever they come from', async () => {
      const small = await createTestDatabase(50);
      try {
        const people = await Promise.all(Array.from({ length: 30 }, () => addPerson(small, 100)));
        const runs = await Promise.all(people.map((person) => prepareRun(small, person, 7)));
        const { fulfilled, refusals } = await outcomes(
          runs.map((run) => reserveRun(small.app, run)),
        );
        expect(fulfilled).toBe(7);
        expect(refusals).toEqual(Array.from({ length: 23 }, () => 'period_limit'));
        expect(await findImbalance(small)).toBeUndefined();
      } finally {
        await small.stop();
      }
    }, 60_000);

    it('with the same key create one run and one reservation', async () => {
      const person = await addPerson(database, 100);
      const run = await prepareRun(database, person, 10);
      const results = await Promise.all(
        Array.from({ length: 30 }, () =>
          reserveRun(database.app, { ...run, id: randomUUID(), reservationId: randomUUID() }),
        ),
      );
      expect(results.filter(({ isNew }) => isNew)).toHaveLength(1);
      expect(new Set(results.map((result) => result.run.id)).size).toBe(1);
      expect(await balance(person)).toMatchObject({ reserved: 10, available: 90 });
    });

    it('reserve, finish and cancel for several people without a deadlock', async () => {
      const people = await Promise.all(Array.from({ length: 10 }, () => addPerson(database, 60)));
      const runs = await Promise.all(
        Array.from({ length: 30 }, (_, index) =>
          prepareRun(database, people[index % 10] ?? admin, 5),
        ),
      );
      const { refusals } = await outcomes(
        runs.map(async (run, index) => {
          await reserveRun(database.app, run);
          await finish(run, Math.floor(index / 10) % 2 === 0 ? completed(3) : cancelled);
        }),
      );
      expect(refusals).toEqual([]);
      for (const person of people) {
        expect(await balance(person)).toMatchObject({ reserved: 0, settled: 6 });
      }
    });
  });

  describe('keys', () => {
    it('refuse the same request ID with other content', async () => {
      const person = await addPerson(database, 100);
      const run = await startRun(database, person, 10);
      const other = await prepareRun(database, person, 10);
      await expect(
        reserveRun(database.app, { ...other, clientRequestId: run.clientRequestId }),
      ).rejects.toEqual(refusal('request_changed'));
      expect(await balance(person)).toMatchObject({ reserved: 10 });
    });

    it('let two people use the same request ID', async () => {
      const [first, second] = [await addPerson(database, 10), await addPerson(database, 10)];
      const run = await startRun(database, first, 10);
      const other = await prepareRun(database, second, 10);
      const result = await reserveRun(database.app, {
        ...other,
        clientRequestId: run.clientRequestId,
      });
      expect(result.isNew).toBe(true);
    });

    it('grant once, also at the same time, and refuse another amount', async () => {
      const person = await addPerson(database, 5);
      const grant = { grantId: randomUUID() as Uuid, credits: credits(20) };
      await Promise.all(
        Array.from({ length: 10 }, () => grantCredits(database.auth, person.id, grant)),
      );
      expect(await balance(person)).toMatchObject({ limit: 25 });
      await expect(
        grantCredits(database.auth, person.id, { ...grant, credits: credits(21) }),
      ).rejects.toEqual(refusal('same_key_other_content'));
      const other = await addPerson(database, 5);
      await expect(grantCredits(database.auth, other.id, grant)).rejects.toEqual(
        refusal('same_key_other_content'),
      );
    });

    it('settle and release once', async () => {
      const person = await addPerson(database, 100);
      const run = await startRun(database, person, 10);
      const results = await Promise.all(
        Array.from({ length: 10 }, () => finish(run, completed(4))),
      );
      expect(results.filter(({ isFirst }) => isFirst)).toHaveLength(1);
      expect(await balance(person)).toMatchObject({ settled: 4, reserved: 0, available: 96 });
      const { entries } = await readCredits(database.app, person.id);
      expect(entries.map(({ type, amount }) => [type, amount])).toEqual([
        ['release', 6],
        ['settle', 4],
        ['reserve', 10],
        ['grant', 100],
      ]);
      const used = (amount: number) => ({ kind: 'confirmed', credits: credits(amount) }) as const;
      expect(await resolveUsage(database.app, person.id, run.id, used(4))).toBe('repeated');
      await expect(resolveUsage(database.app, person.id, run.id, used(5))).rejects.toEqual(
        refusal('result_conflict'),
      );
    });
  });

  describe('before the reservation', () => {
    it('refuses an expired estimate', async () => {
      const person = await addPerson(database, 100);
      const run = await prepareRun(database, person, 10, 0);
      await expect(reserveRun(database.app, run)).rejects.toEqual(refusal('estimate_expired'));
    });

    it('refuses an estimate that expires while the request waits for its turn', async () => {
      const person = await addPerson(database, 100);
      const run = await prepareRun(database, person, 10, 1);
      const blocker = await database.owner.connect();
      await blocker.query('BEGIN');
      await blocker.query('SELECT FROM budget_periods FOR UPDATE');
      const attempt = expect(reserveRun(database.app, run)).rejects.toEqual(
        refusal('estimate_expired'),
      );
      await blocker.query('SELECT pg_sleep(1.2)');
      await blocker.query('COMMIT');
      blocker.release();
      await attempt;
    });

    it('refuses the estimate of another request, person or epoch', async () => {
      const [person, other] = [await addPerson(database, 100), await addPerson(database, 100)];
      const run = await prepareRun(database, person, 10);
      await expect(
        reserveRun(database.app, { ...run, payloadHash: 'a'.repeat(64) }),
      ).rejects.toEqual(refusal('estimate_mismatch'));
      await expect(
        reserveRun(database.app, { ...run, ownerId: other.id, epoch: other.epoch }),
      ).rejects.toEqual(refusal('estimate_mismatch'));
      await expect(reserveRun(database.app, { ...run, epoch: other.epoch })).rejects.toEqual(
        refusal('epoch_replaced'),
      );
    });

    it('still returns the first run after its estimate has expired', async () => {
      const person = await addPerson(database, 100);
      const run = await prepareRun(database, person, 10, 1);
      await reserveRun(database.app, run);
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      expect(await reserveRun(database.app, run)).toMatchObject({ isNew: false });
    });
  });

  describe('usage and endings', () => {
    it('keeps the reservation while the usage is unknown, until it is resolved', async () => {
      const person = await addPerson(database, 100);
      const run = await startRun(database, person, 10);
      await finish(run, unknown);
      expect(await balance(person)).toMatchObject({ reserved: 10, settled: 0, available: 90 });
      const usage = { kind: 'confirmed', credits: credits(6) } as const;
      expect(await resolveUsage(database.app, person.id, run.id, usage)).toBe('close');
      expect(await balance(person)).toMatchObject({ reserved: 0, settled: 6, available: 94 });
    });

    it('lets either the stop or the completion win, never both', async () => {
      const person = await addPerson(database, 1_000);
      for (let round = 0; round < 10; round += 1) {
        const run = await startRun(database, person, 10);
        const before = await balance(person);
        const results = await Promise.all([finish(run, completed(10)), finish(run, cancelled)]);
        expect(results.filter(({ isFirst }) => isFirst)).toHaveLength(1);
        expect(results[0].run.status).toBe(results[1].run.status);
        const charged = (await balance(person)).settled - before.settled;
        expect(charged).toBe(results[0].run.status === 'completed' ? 10 : 0);
      }
    });

    it('books nothing above the reservation, and pauses new runs', async () => {
      const person = await addPerson(database, 100);
      const run = await startRun(database, person, 10);
      const result = await finishRun(database.app, person.id, run.id, completed(11), {
        status: 'failed',
        errorCode: 'PROVIDER_INVALID_RESPONSE',
        events: [],
      });
      expect(result.run).toMatchObject({
        status: 'failed',
        errorCode: 'PROVIDER_INVALID_RESPONSE',
      });
      expect(await balance(person)).toMatchObject({ reserved: 10, settled: 0 });
      const next = await prepareRun(database, person, 1);
      await expect(reserveRun(database.app, next)).rejects.toEqual(refusal('paused'));
      await resumeRuns(database.app, admin.id);
      expect(await reserveRun(database.app, next)).toMatchObject({ isNew: true });
    });

    it('stores no event after the end', async () => {
      const person = await addPerson(database, 100);
      const run = await startRun(database, person, 10);
      const timestamp = new Date().toISOString();
      const event = (seq: number): RunEvent => ({
        runId: run.id,
        seq,
        timestamp,
        kind: 'run.cancelled',
        payload: { reason: 'user' },
      });
      await finish(run, { ...cancelled, events: [event(1)] });
      expect(await appendEvent(database.app, person.id, event(2))).toBe(false);
      expect(await listEvents(database.app, person.id, run.id)).toEqual([event(1)]);
    });

    it('starts work once, and not after a stop', async () => {
      const person = await addPerson(database, 100);
      const run = await startRun(database, person, 10);
      const starts = await Promise.all(
        Array.from({ length: 5 }, () => markDispatched(database.app, person.id, run.id)),
      );
      expect(starts.filter(Boolean)).toHaveLength(1);
      const stopped = await startRun(database, person, 10);
      await requestCancel(database.app, person.id, stopped.id);
      expect(await markDispatched(database.app, person.id, stopped.id)).toBe(false);
    });

    it('ends a run that never began, or lets it begin, and never both', async () => {
      const failed: RunResult = { status: 'failed', usage: { kind: 'none' }, events: [] };
      const endUnstarted = (run: NewRun) =>
        finishRun(database.app, run.ownerId, run.id, failed, failed, { onlyUnstarted: true });
      const person = await addPerson(database, 1_000);
      const began = await startRun(database, person, 10);
      expect(await markDispatched(database.app, person.id, began.id)).toBe(true);
      expect(await endUnstarted(began)).toMatchObject({
        isFirst: false,
        run: { status: 'running' },
      });
      expect(await balance(person)).toMatchObject({ reserved: 10 });
      await finish(began, cancelled);
      const ended = await startRun(database, person, 10);
      expect(await endUnstarted(ended)).toMatchObject({ isFirst: true, run: { status: 'failed' } });
      expect(await markDispatched(database.app, person.id, ended.id)).toBe(false);
      // What the refused start stores afterwards changes nothing.
      await finish(ended, cancelled);
      expect((await findRun(database.app, person.id, ended.id)).status).toBe('failed');
      // Both at once, each time with one of the two results.
      for (let round = 0; round < 25; round += 1) {
        const run = await startRun(database, person, 10);
        const [hasBegun, { isFirst }] = await Promise.all([
          markDispatched(database.app, person.id, run.id),
          endUnstarted(run),
        ]);
        expect(hasBegun).toBe(!isFirst);
        await finish(run, cancelled);
      }
      expect(await balance(person)).toMatchObject({ reserved: 0, settled: 0 });
    });
  });

  describe('a decision about an action', () => {
    const asking = async (expiresInMs = 60_000) => {
      const person = await addPerson(database, 100);
      const run = await startRun(database, person, 10);
      await markDispatched(database.app, person.id, run.id);
      const toolCallId: Uuid = randomUUID();
      const event: RunEvent = {
        runId: run.id,
        seq: 1,
        timestamp: new Date().toISOString(),
        kind: 'tool.approval_required',
        payload: {
          toolCallId,
          action: 'Test',
          destination: null,
          worstCaseCharge: null,
          expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
        },
      };
      await appendEvent(database.app, person.id, event);
      const decide = (outcome: 'approved' | 'denied' | 'expired', call = toolCallId) =>
        decideAction(database.app, person.id, run.id, call, outcome);
      const count = async () => (await listEvents(database.app, person.id, run.id)).length;
      return { person, run, toolCallId, decide, count };
    };

    it('is stored before it is returned, and the first one stays', async () => {
      const { person, run, decide } = await asking();
      const first = await decide('approved');
      expect(first).toMatchObject({ seq: 2, payload: { outcome: 'approved' } });
      expect(await listEvents(database.app, person.id, run.id, 1)).toEqual([first]);
      expect(await decide('denied')).toEqual(first);
      expect(await decide('expired')).toEqual(first);
    });

    it('is one for 30 different ones at the same time', async () => {
      const { decide, count } = await asking();
      const decisions = await Promise.all(
        Array.from({ length: 30 }, (_, index) => decide(index % 2 ? 'approved' : 'denied')),
      );
      expect(new Set(decisions.map((event) => event?.payload.outcome)).size).toBe(1);
      expect(await count()).toBe(2);
    });

    it('is refused after a stop was stored, but an earlier one stays known', async () => {
      const stopped = await asking();
      await requestCancel(database.app, stopped.person.id, stopped.run.id);
      expect(await stopped.decide('approved')).toBeUndefined();
      expect(await stopped.count()).toBe(1);

      const decided = await asking();
      const first = await decided.decide('approved');
      await requestCancel(database.app, decided.person.id, decided.run.id);
      expect(await decided.decide('approved')).toEqual(first);
    });

    it('is refused after the end of the run and for an action nobody asked about', async () => {
      const { run, decide, count } = await asking();
      expect(await decide('approved', randomUUID())).toBeUndefined();
      await finish(run, cancelled);
      expect(await decide('approved')).toBeUndefined();
      expect(await count()).toBe(1);
    });

    it('is "expired" once the time is over, whatever was wanted', async () => {
      const { decide } = await asking(0);
      expect((await decide('approved'))?.payload.outcome).toBe('expired');
    });

    it('is refused to another person', async () => {
      const { run, toolCallId } = await asking();
      const other = await addPerson(database, 100);
      await expect(
        decideAction(database.app, other.id, run.id, toolCallId, 'approved'),
      ).rejects.toEqual(refusal('not_found'));
    });
  });

  describe('pause', () => {
    it('refuses new runs for everyone and lets reserved ones finish', async () => {
      const [person, other] = [await addPerson(database, 100), await addPerson(database, 100)];
      const reserved = await startRun(database, person, 10);
      const repeated = await reserveRun(database.app, reserved);
      const waiting = await prepareRun(database, other, 1);
      await pauseRuns(database.app, admin.id);
      await expect(reserveRun(database.app, waiting)).rejects.toEqual(refusal('paused'));
      expect(await reserveRun(database.app, reserved)).toEqual(repeated);
      expect((await finish(reserved, completed(10))).run.status).toBe('completed');
      expect(await readBudget(database.app, admin.id)).toMatchObject({
        pauseReason: 'administrator',
      });
      await resumeRuns(database.app, admin.id);
    });

    it('lets nothing through once it is stored', async () => {
      const person = await addPerson(database, 1_000);
      const runs = await Promise.all(
        Array.from({ length: 20 }, () => prepareRun(database, person, 1)),
      );
      const attempts = outcomes(runs.map((run) => reserveRun(database.app, run)));
      await pauseRuns(database.app, admin.id);
      const { reserved } = await balance(person);
      await attempts;
      const last = await prepareRun(database, person, 1);
      await expect(reserveRun(database.app, last)).rejects.toEqual(refusal('paused'));
      expect((await balance(person)).reserved).toBe(reserved);
      await resumeRuns(database.app, admin.id);
    });

    it('waits for a reservation that has already passed the check', async () => {
      const person = await addPerson(database, 100);
      const run = await prepareRun(database, person, 1);
      const blocker = await database.owner.connect();
      await blocker.query('BEGIN');
      // The same ID, not yet stored, holds the reservation back after its check.
      await blocker.query(
        `INSERT INTO runs (id, owner_id, client_request_id, payload_hash, estimate_id, epoch,
           task_type, timeout_seconds)
         VALUES ($1, $2, $1, repeat('a', 64), $1, $3, 'ask', 60)`,
        [run.id, admin.id, admin.epoch],
      );
      const reservation = reserveRun(database.app, run);
      await expect.poll(() => countWaiting(database)).toBe(1);
      const pause = pauseRuns(database.app, admin.id);
      await expect.poll(() => countWaiting(database)).toBe(2);
      await blocker.query('ROLLBACK');
      blocker.release();
      expect((await reservation).isNew).toBe(true);
      await pause;
      await resumeRuns(database.app, admin.id);
    });

    it('is refused to a person who is not an administrator', async () => {
      const person = await addPerson(database, 1);
      await expect(pauseRuns(database.app, person.id)).rejects.toEqual(refusal('not_an_admin'));
      await expect(readBudget(database.app, person.id)).rejects.toEqual(refusal('not_an_admin'));
    });
  });

  // Last, because it ends every connection.
  it('keeps every stored reservation when the database crashes', async () => {
    const person = await addPerson(database, 100);
    const waiting = await startRun(database, person, 10);
    const working = await startRun(database, person, 10);
    await markDispatched(database.app, person.id, working.id);

    database.cluster.crash();
    const app = createPool({ url: database.appUrl });
    try {
      const found = await listUnfinishedRuns(app);
      expect(found.find(({ runId }) => runId === waiting.id)?.wasDispatched).toBe(false);
      expect(found.find(({ runId }) => runId === working.id)?.wasDispatched).toBe(true);
      expect((await readCredits(app, person.id)).balance).toMatchObject({ reserved: 20 });
      expect((await findRun(app, person.id, working.id)).status).toBe('running');
      expect(await reserveRun(app, working)).toMatchObject({ isNew: false });
    } finally {
      await app.end();
    }
  });
});
