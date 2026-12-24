import type { CreditStatement, Job, TaskRequest, Uuid } from '@ai-hub/contracts';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createTestServer,
  taskRequest,
  WORST_CASE,
  type Person,
  type TestServer,
} from '../../apps/api/test/support.ts';
import { createEngine } from '../../apps/api/src/engine.ts';
import type { RunExecutor } from '../../apps/api/src/executor.ts';
import type { Pool } from '../../packages/storage/src/index.ts';
import { canRunPostgres } from '../../packages/storage/test/cluster.ts';
import { auditLedger, openAsOwner } from './ledger-audit.ts';

/** G2-4: the ledger under load, through the real server and a real PostgreSQL (P2-04). */
describe.skipIf(!canRunPostgres)('the simulated ledger under load', { timeout: 120_000 }, () => {
  let server: TestServer | undefined;
  let owner: Pool | undefined;

  const open = async (periodCredits: number, engine?: RunExecutor) => {
    server = await createTestServer({ periodCredits, ...(engine && { engine }) });
    owner = openAsOwner(server.cluster.ownerUrl);
    return { server, owner };
  };
  afterEach(async () => {
    await owner?.end();
    await server?.stop();
    server = undefined;
    owner = undefined;
  });

  interface Prepared {
    readonly person: Person;
    readonly body: {
      readonly request: TaskRequest;
      readonly estimateId: Uuid;
      readonly epoch: Uuid;
    };
  }
  const prepare = async (
    person: Person,
    prompt: string,
    modelId = 'test-model',
  ): Promise<Prepared> => {
    const request = taskRequest(prompt, { modelId });
    const { epoch } = person.account;
    const { estimateId } = await person.json<{ estimateId: Uuid }>('POST', '/estimates', {
      request,
      epoch,
    });
    return { person, body: { request, estimateId, epoch } };
  };
  const send = async ({ person, body }: Prepared) => {
    const response = await person.send('POST', '/runs', body);
    return { status: response.status, body: (await response.json()) as Job & { code?: string } };
  };

  const countUnfinished = async (pool: Pool): Promise<number> =>
    (await pool.query('SELECT FROM runs WHERE finished_at IS NULL')).rowCount ?? 0;

  /** The person reads the same numbers as the entries give. */
  const expectSameCredits = async (pool: Pool, people: readonly Person[]): Promise<void> => {
    const audit = await auditLedger(pool);
    expect(audit.problems).toEqual([]);
    for (const person of people) {
      const { balance } = await person.json<CreditStatement>('GET', '/credits');
      const { available, ...credits } = balance;
      expect(credits).toEqual(audit.people.get(person.account.id));
      expect(available).toBe(credits.granted - credits.reserved - credits.settled);
    }
  };

  it('adds up at every moment while eight people start, repeat and stop at once', async () => {
    const PERIOD = 300;
    const { server, owner } = await open(PERIOD);
    const people: Person[] = [];
    // Together they have more than the period allows.
    for (let index = 0; index < 8; index += 1) people.push(await server.addPerson(60));
    const scripts = ['answer', 'refuse', 'wait', 'no-usage', 'late-answer', 'answer'];
    const prepared: Prepared[] = [];
    for (const person of people) {
      for (let index = 0; index < 12; index += 1) {
        prepared.push(await prepare(person, scripts[index % scripts.length] ?? 'answer'));
      }
    }

    const load = { isRunning: true };
    let audits = 0;
    const watching = (async () => {
      const seen: string[] = [];
      while (load.isRunning) {
        // One snapshot for all checks, because the ledger changes between two statements.
        const client = await owner.connect();
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        seen.push(...(await auditLedger(client as unknown as Pool)).problems);
        await client.query('COMMIT');
        client.release();
        audits += 1;
      }
      return seen;
    })();

    // Every request three times at once, and every run that began is stopped twice.
    const outcomes = await Promise.all(
      prepared.map(async (item) => {
        const answers = await Promise.all([send(item), send(item), send(item)]);
        const ids = new Set(
          answers.filter(({ status }) => status < 300).map(({ body }) => body.id),
        );
        const [id] = ids;
        if (id && ['wait', 'late-answer'].includes(item.body.request.prompt)) {
          await Promise.all([
            item.person.json('POST', `/runs/${id}/cancel`),
            item.person.json('POST', `/runs/${id}/cancel`),
          ]);
        }
        return { answers, ids };
      }),
    );
    await expect.poll(() => countUnfinished(owner), { timeout: 20_000 }).toBe(0);
    load.isRunning = false;
    expect(await watching).toEqual([]);
    expect(audits).toBeGreaterThan(5);

    let started = 0;
    for (const { answers, ids } of outcomes) {
      expect(ids.size).toBeLessThanOrEqual(1);
      expect(answers.filter(({ status }) => status === 201)).toHaveLength(ids.size);
      for (const { status, body } of answers) {
        if (status >= 300) expect(body.code).toBe('QUOTA_EXCEEDED');
      }
      started += ids.size;
    }
    // Neither everything nor nothing fitted, so the limits were really reached.
    expect(started).toBeGreaterThanOrEqual(PERIOD / WORST_CASE);
    expect(started).toBeLessThan(prepared.length);
    expect(new Set(server.executor.started).size).toBe(server.executor.started.length);
    await expectSameCredits(owner, people);
  });

  it('adds up after the server was killed at ten different moments', async () => {
    const { server, owner } = await open(100_000);
    const people = [await server.addPerson(2_000), await server.addPerson(2_000)];
    const found = { new: 0, known: 0 };
    for (const heard of [0, 1, 2, 3, 4, 5, 6, 8, 10, 12]) {
      // The limit of starts for each minute is not what this test is about.
      await owner.query('DELETE FROM auth.rate_limits');
      const prepared: Prepared[] = [];
      for (const person of people) {
        for (const script of ['answer', 'wait', 'answer', 'no-usage', 'refuse', 'answer']) {
          prepared.push(await prepare(person, script));
        }
      }
      await server.crashDuring(async () => {
        // A new process is slow at first, and then every moment would be too early.
        for (const person of people) await person.json('GET', '/credits');
        let answers = 0;
        for (const item of prepared) {
          send(item).then(
            () => (answers += 1),
            () => undefined,
          );
        }
        // The others are at some step between their arrival and their end.
        await expect
          .poll(() => answers, { interval: 1, timeout: 20_000 })
          .toBeGreaterThanOrEqual(heard);
      });
      // The new server has ended everything that it found.
      expect(await countUnfinished(owner)).toBe(0);
      expect((await auditLedger(owner)).problems).toEqual([]);

      // The page sends the same request again. It gets its run, or it starts now, but only once.
      for (const item of prepared) {
        const first = await send(item);
        expect([200, 201]).toContain(first.status);
        found[first.status === 200 ? 'known' : 'new'] += 1;
        const second = await send(item);
        expect(second.status).toBe(200);
        expect(second.body.id).toBe(first.body.id);
        await item.person.json('POST', `/runs/${first.body.id}/cancel`);
      }
      await expect.poll(() => countUnfinished(owner), { timeout: 20_000 }).toBe(0);
      await expectSameCredits(owner, people);
    }
    // Otherwise the server was always killed too early or too late to prove anything.
    expect(found.new).toBeGreaterThan(0);
    expect(found.known).toBeGreaterThan(0);
  });

  /** Lets every event wait, as a database does that is too slow. */
  const holdEvents = async (pool: Pool) => {
    const client = await pool.connect();
    await client.query('BEGIN');
    await client.query('LOCK TABLE run_events IN SHARE MODE');
    return async (): Promise<void> => {
      await client.query('COMMIT');
      client.release();
    };
  };
  const isRunning = async (person: Person, { id }: Job): Promise<void> => {
    const read = async () => (await person.json<Job>('GET', `/runs/${id}`)).status;
    await expect.poll(read).toBe('running');
  };
  const entriesOf = async (person: Person, run: Job): Promise<readonly string[]> => {
    const { entries } = await person.json<CreditStatement>('GET', '/credits');
    return entries.filter(({ runId }) => runId === run.id).map(({ type }) => type);
  };

  it('returns the credits of a stop that had to wait for a slow database', async () => {
    const { server, owner } = await open(100_000, createEngine({ pauseMs: 200 }));
    const person = await server.addPerson(100);
    const release = await holdEvents(owner);
    const { body: run } = await send(await prepare(person, 'Halo', 'mock-model-a'));
    await isRunning(person, run);
    const stopping = person.json<Job>('POST', `/runs/${run.id}/cancel`);
    // Longer than the server gives a run that was stopped.
    await sleep(2_500);
    await release();
    expect(await stopping).toMatchObject({ status: 'cancelled', cancelRequested: true });
    expect(await entriesOf(person, run)).toEqual(['release', 'reserve']);
    await expectSameCredits(owner, [person]);
  });

  it('holds the credits and says so if the total time is over before the stop is stored', async () => {
    const { server, owner } = await open(100_000);
    const person = await server.addPerson(100);
    const release = await holdEvents(owner);
    // The stand-in has a total time of one second.
    const { body: run } = await send(await prepare(person, 'wait'));
    await isRunning(person, run);
    const stopping = person.json<Job>('POST', `/runs/${run.id}/cancel`);
    await sleep(2_700);
    await release();
    expect(await stopping).toMatchObject({ status: 'failed', error: { code: 'UNKNOWN_USAGE' } });
    // Never charged, and the page shows this entry as still held, because no other one closes it.
    expect(await entriesOf(person, run)).toEqual(['reserve']);
    const { balance } = await person.json<CreditStatement>('GET', '/credits');
    expect(balance).toMatchObject({ settled: 0, reserved: WORST_CASE, available: 90 });
    await expectSameCredits(owner, [person]);
  });
});
