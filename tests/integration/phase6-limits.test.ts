import {
  BudgetStatusSchema,
  CreditStatementSchema,
  ErrorSchema,
  InviteListSchema,
  type BudgetStatus,
  type Uuid,
} from '@ai-hub/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createTestServer,
  redeemBody,
  start,
  taskRequest,
  type Person,
  type TestServer,
} from '../../apps/api/test/support.ts';
import { canRunPostgres } from '../../packages/storage/test/cluster.ts';
import type { Pool } from '../../packages/storage/src/index.ts';
import { auditLedger, openAsOwner } from './ledger-audit.ts';
import { allowing, createRealServer } from './real-server.ts';

/*
 * Spending limits and the end of an access, attacked from outside (P6-05). A trigger of the test
 * writes down the highest numbers at the moment they are stored, so nothing between two looks can
 * be missed. The audit shares no code with the product.
 */

const PERIOD = 120;
const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** The same sequence for the same seed, so that a failure can be repeated. */
const createRandom = (seed: number) => {
  let state = seed;
  return (below: number): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fff_ffff;
    return (state >>> 8) % below;
  };
};

describe.skipIf(!canRunPostgres)('Phase 6, limits and access', { timeout: 180_000 }, () => {
  let server: TestServer;
  let owner: Pool;

  const open = async (options: Parameters<typeof createTestServer>[0] = {}) => {
    server = await createTestServer({ periodCredits: PERIOD, maintenanceMs: 100, ...options });
    owner = openAsOwner(server.cluster.ownerUrl);
    await owner.query(`
      CREATE TABLE qa_highest (open_runs int NOT NULL, period bigint NOT NULL);
      CREATE FUNCTION qa_watch() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN
        INSERT INTO qa_highest SELECT
          (SELECT count(*) FROM runs WHERE owner_id = NEW.owner_id AND finished_at IS NULL),
          (SELECT max(reserved + settled) FROM budget_periods);
        IF (SELECT pause_reason IS NOT NULL FROM service_state) THEN
          RAISE EXCEPTION 'A task began during a pause'; END IF;
        IF EXISTS (SELECT FROM accounts WHERE id = NEW.owner_id AND
            (status <> 'active' OR access_ends_at <= clock_timestamp())) THEN
          RAISE EXCEPTION 'A task began without an access'; END IF;
        RETURN NULL; END $$;
      CREATE TRIGGER qa_watch AFTER INSERT ON runs FOR EACH ROW EXECUTE FUNCTION qa_watch()`);
  };
  afterEach(async () => {
    await owner.end();
    await server.stop();
  });

  const highest = async () => {
    const { rows } = await owner.query<{ runs: number; period: number }>(
      'SELECT max(open_runs) AS runs, max(period) AS period FROM qa_highest',
    );
    return rows[0];
  };
  const budgetOf = async (): Promise<BudgetStatus> =>
    BudgetStatusSchema.parse(await server.admin.json('GET', '/admin/beta/budget'));
  const setPause = (isPaused: boolean) =>
    server.admin.send('POST', '/admin/beta/pause', { isPaused });
  const inviteOf = async (person: Person): Promise<Uuid> => {
    const { rows } = await owner.query<{ id: Uuid }>('SELECT id FROM invites WHERE used_by = $1', [
      person.account.id,
    ]);
    return rows[0]?.id ?? '';
  };
  const unfinished = async () =>
    (await owner.query('SELECT FROM runs WHERE finished_at IS NULL')).rowCount;
  /** Settles what is held, so that the next round has the same room. */
  const settleAll = async (random: (below: number) => number) => {
    const { reservations } = await server.admin.json<{
      reservations: { id: Uuid; credits: number }[];
    }>('GET', '/admin/beta/held');
    await Promise.all(
      reservations.map(({ id, credits }) =>
        server.admin.send('POST', `/admin/beta/held/${id}/settle`, {
          usedCredits: random(credits + 1),
        }),
      ),
    );
  };
  const noServerFault = (): void => {
    const faults = server.log.filter((line) => line.includes('SERVER_FAILED'));
    expect(faults).toEqual([]);
  };

  it.each([1, 2, 3])(
    'never pass a limit in a random mixture of everything at once, seed %i',
    async (seed) => {
      await open();
      const random = createRandom(seed);
      const people = await Promise.all(Array.from({ length: 8 }, () => server.addPerson(80)));
      const scripts = ['answer', 'wait', 'no-usage', 'refuse', 'crash', 'file x', 'late-answer'];
      const startMany = (group: readonly Person[]) =>
        Promise.allSettled(
          group.flatMap((person) =>
            Array.from({ length: 5 }, () => start(person, taskRequest('wait'))),
          ),
        );
      // Reaches the limit of a person while the period still has room, whatever the mixture does.
      await startMany([await server.addPerson(80)]);
      expect((await server.admin.send('POST', '/admin/beta/stop')).status).toBe(200);
      await setPause(false);
      for (let round = 0; round < 6; round += 1) {
        const acts: (() => Promise<unknown>)[] = Array.from({ length: 40 }, () => {
          const person = people[random(people.length)] as Person;
          const script = scripts[random(scripts.length)] ?? 'answer';
          return () => start(person, taskRequest(script));
        });
        acts.push(
          () => setPause(true),
          () => setPause(false),
          () => server.admin.send('POST', '/admin/beta/stop'),
          () => setPause(false),
          () => settleAll(random),
          () => server.admin.send('GET', '/admin/beta/budget'),
        );
        if (round % 2 === 1) {
          const victim = people[random(people.length)] as Person;
          const id = await inviteOf(victim);
          acts.push(
            round % 3 === 0
              ? () => server.admin.send('POST', `/admin/beta/invites/${id}/revoke`)
              : () =>
                  owner.query('UPDATE accounts SET access_ends_at = now() WHERE id = $1', [
                    victim.account.id,
                  ]),
          );
        }
        await Promise.allSettled(
          acts.map(async (act) => {
            await pause(random(60));
            return act();
          }),
        );
        await setPause(false);
      }
      // On a slow computer the mixture may stop its tasks before they fill the period. So more
      // people than it has room for start more tasks than they may, at the same time.
      await startMany(await Promise.all(Array.from({ length: 5 }, () => server.addPerson(80))));
      expect((await server.admin.send('POST', '/admin/beta/stop')).status).toBe(200);
      expect(await unfinished()).toBe(0);
      const most = await highest();
      expect(most?.runs).toBeLessThanOrEqual(3);
      expect(most?.period).toBeLessThanOrEqual(PERIOD);
      // Otherwise the limits were never reached, and this would prove nothing.
      expect(most?.runs).toBe(3);
      expect(most?.period).toBeGreaterThan(PERIOD - 20);
      expect((await auditLedger(owner)).problems).toEqual([]);
      expect(await budgetOf()).toMatchObject({ integrity: 'consistent' });
      noServerFault();
    },
  );

  // QA-G6-04. An emergency stop may take a moment, but it has to work the first time.
  it('stops everything at the first try, whatever else happens at the same moment', async () => {
    await open({ periodCredits: 100_000 });
    const random = createRandom(7);
    const answers: Record<string, number> = {};
    const note = (name: string, status: number) => {
      const key = `${name} ${status}`;
      answers[key] = (answers[key] ?? 0) + 1;
    };
    const admin = async (name: string, path: string, body?: object) =>
      note(name, (await server.admin.send('POST', `/admin/beta/${path}`, body)).status);
    for (let round = 0; round < 60; round += 1) {
      const people = await Promise.all(Array.from({ length: 5 }, () => server.addPerson(500)));
      const invites = await Promise.all(people.map(inviteOf));
      const acts = people.flatMap((person, index) => [
        ...['answer', 'wait', 'no-usage'].map((script) => () => start(person, taskRequest(script))),
        ...(index < 2 ? [async () => admin('end', `invites/${invites[index] ?? ''}/revoke`)] : []),
        // A deletion is refused with 409 while a task of the person is running.
        ...(index > 2
          ? [async () => note('delete', (await person.send('DELETE', '/me/data')).status)]
          : []),
      ]);
      acts.push(
        () => admin('stop', 'stop'),
        () => admin('stop', 'stop'),
        () => admin('pause', 'pause', { isPaused: true }),
        () => admin('resume', 'pause', { isPaused: false }),
        () => settleAll(random),
      );
      await Promise.allSettled(
        acts.map(async (act) => {
          await pause(random(30));
          return act();
        }),
      );
      await admin('stop', 'stop');
      expect(await unfinished()).toBe(0);
      await setPause(false);
      await owner.query('DELETE FROM auth.rate_limits');
    }
    const failed = Object.keys(answers).filter((key) => !/ (200|204|409)$/.test(key));
    expect(failed, JSON.stringify(answers)).toEqual([]);
    expect(answers['stop 200']).toBe(180);
    expect((await auditLedger(owner)).problems).toEqual([]);
    noServerFault();
  });

  // QA-G6-04 again, with each step in the order that once made a circle of three.
  it('lets a pause finish while an access ends and that person starts a task', async () => {
    await open({ periodCredits: 1_000 });
    const person = await server.addPerson(100);
    const invite = await inviteOf(person);
    const waiting = async (count: number) =>
      expect
        .poll(
          async () =>
            (await owner.query("SELECT FROM pg_stat_activity WHERE wait_event_type = 'Lock'"))
              .rowCount,
        )
        .toBe(count);
    const client = await owner.connect();
    try {
      // What pauseRuns does, one statement after the other.
      await client.query('BEGIN');
      await client.query('SELECT FROM service_state FOR UPDATE');
      const started = start(person, taskRequest('answer')).then(
        () => 'started',
        (error: unknown) => String(error),
      );
      await waiting(1);
      const ended = server.admin.send('POST', `/admin/beta/invites/${invite}/revoke`);
      await waiting(2);
      await client.query(
        "INSERT INTO audit_events (actor_id, action) VALUES ($1, 'service.paused')",
        [server.admin.account.id],
      );
      await client.query('COMMIT');
      expect((await ended).status).toBe(200);
      expect(await started).not.toContain('SERVER_FAILED');
    } finally {
      client.release();
    }
    expect((await person.send('GET', '/me')).status).toBe(401);
    await expect.poll(unfinished).toBe(0);
    noServerFault();
  });

  it('adds up after the server was killed at 15 different moments', async () => {
    await open({ periodCredits: 10_000 });
    for (let round = 0; round < 15; round += 1) {
      const people = await Promise.all(Array.from({ length: 4 }, () => server.addPerson(80)));
      await server.crashDuring(async () => {
        const scripts = ['answer', 'wait', 'file x', 'no-usage'];
        const starts = people.flatMap((person) =>
          scripts.slice(0, 3).map((script) => start(person, taskRequest(script))),
        );
        const stop = round % 3 === 0 ? server.admin.send('POST', '/admin/beta/stop') : undefined;
        void Promise.allSettled([...starts, stop]);
        await pause(round * 9);
      });
      expect(await unfinished()).toBe(0);
      expect((await auditLedger(owner)).problems).toEqual([]);
      const budget = await budgetOf();
      expect(budget).toMatchObject({ integrity: 'consistent' });
      // A pause that was stored before the kill is still there. Nothing else pauses.
      expect([null, 'administrator']).toContain(budget.pauseReason);
      expect(budget.reserved).toBe(budget.held.credits);
      await setPause(false);
    }
  });

  it('finds damage that cancels itself out in the totals', async () => {
    await open({ periodCredits: 10_000 });
    const [one, two] = [await server.addPerson(80), await server.addPerson(80)];
    for (const person of [one, two]) {
      const { id } = await start(person, taskRequest('answer'));
      await person.events(id);
    }
    const ids = [one.account.id, two.account.id];
    const move = (by: number) =>
      owner.query(
        `UPDATE allowances SET settled = settled + CASE owner_id WHEN $1 THEN $3::int ELSE -$3::int END
         WHERE owner_id IN ($1, $2)`,
        [...ids, by],
      );
    await move(1);
    await server.restart();
    expect(await budgetOf()).toMatchObject({
      integrity: 'inconsistent',
      pauseReason: 'ledger_mismatch',
      reconciliation: { differences: { periods: 0, allowances: 2, reservations: 0 } },
    });
    // Every way around the pause that an administrator has.
    await server.admin.send('POST', '/admin/beta/stop');
    await setPause(true);
    const refused = await setPause(false);
    expect(ErrorSchema.parse(await refused.json()).details.reason).toBe('ledger_mismatch');
    await expect(start(one, taskRequest('answer'))).rejects.toThrow('RUNS_PAUSED');
    await move(-1);
    expect((await setPause(false)).status).toBe(200);
  });

  it('gives no route that raises a limit, whatever an administrator sends', async () => {
    await open();
    const { limit, endsAt } = await budgetOf();
    const extra = { limit: 9_999, limitCredits: 9_999, periodCredits: 9_999, endsAt: '2099-01-01' };
    const soon = new Date(Date.now() + 3_600_000).toISOString();
    const attempts: readonly (readonly [string, string, unknown?])[] = [
      ...['PUT', 'PATCH', 'POST', 'DELETE'].map(
        (method) => [method, '/admin/beta/budget', extra] as const,
      ),
      ['POST', '/admin/beta/pause', { isPaused: false, ...extra }],
      ['POST', '/admin/beta/stop', extra],
      ['POST', '/admin/beta/invites', { credits: limit + 1, expiresAt: soon }],
      ['POST', '/admin/beta/invites', { credits: 1, expiresAt: soon, role: 'admin' }],
      ['POST', '/admin/beta/invites', { credits: -1, expiresAt: soon }],
      ['POST', '/admin/beta/invites', { credits: 1.5, expiresAt: soon }],
      ['GET', '/admin/beta/spend'],
    ];
    for (const [method, path, body] of attempts) {
      const response = await server.admin.send(method, path, body);
      // The stop takes no body, so it works and ignores it.
      expect([path, response.ok]).toEqual([path, path.endsWith('/stop')]);
    }
    expect(await budgetOf()).toMatchObject({ limit, endsAt });
    await setPause(false);
    // More credits for people than the period has: the period still decides.
    const people = await Promise.all(Array.from({ length: 6 }, () => server.addPerson(PERIOD)));
    const results = await Promise.allSettled(
      people.flatMap((person) =>
        Array.from({ length: 3 }, () => start(person, taskRequest('wait'))),
      ),
    );
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(PERIOD / 10);
    expect((await highest())?.period).toBe(PERIOD);
  });

  it('lets one of ten contradicting settlements win, and books it once', async () => {
    await open({ periodCredits: 1_000 });
    const person = await server.addPerson(80);
    const { id } = await start(person, taskRequest('no-usage'));
    await person.events(id);
    const { reservations } = await server.admin.json<{ reservations: { id: Uuid }[] }>(
      'GET',
      '/admin/beta/held',
    );
    const path = `/admin/beta/held/${reservations[0]?.id}/settle`;
    const settle = (usedCredits: unknown) => server.admin.send('POST', path, { usedCredits });
    for (const wrong of [11, -1, 0.5, '3', null, Number.MAX_SAFE_INTEGER]) {
      expect((await settle(wrong)).ok).toBe(false);
    }
    expect((await person.send('POST', path, { usedCredits: 0 })).status).toBe(403);
    const answers = await Promise.all(Array.from({ length: 10 }, (_, used) => settle(used)));
    expect(answers.filter(({ ok }) => ok)).toHaveLength(1);
    const won = answers.findIndex(({ ok }) => ok);
    const { balance } = CreditStatementSchema.parse(await person.json('GET', '/credits'));
    expect(balance).toMatchObject({ reserved: 0, settled: won, available: 80 - won });
    expect((await auditLedger(owner)).problems).toEqual([]);
  });

  it('gives no working access if an invite is used and revoked in the same moment', async () => {
    await open({ periodCredits: 1_000 });
    const seen = { revoked: 0, ended: 0 };
    for (let round = 0; round < 30; round += 1) {
      const { id, invite } = await server.invite(20);
      const person = server.browser();
      const redeem = async () => {
        await pause(round % 3 === 0 ? 0 : round * 2);
        return person.send('POST', '/auth/invite/redeem', redeemBody(invite));
      };
      const redeeming = redeem();
      const revoke = async () => {
        // The password takes most of the time of a redemption, and more on a slow computer. The
        // last round waits for it, so that both orders happen everywhere.
        if (round === 29) await redeeming;
        else await pause(round % 3 === 0 ? 60 + round * 3 : 0);
        return server.admin.send('POST', `/admin/beta/invites/${id}/revoke`);
      };
      const [redeemed, revoked] = await Promise.all([redeeming, revoke()]);
      expect(revoked.status).toBe(200);
      expect([200, 400]).toContain(redeemed.status);
      await owner.query('DELETE FROM auth.rate_limits');
      const { invites } = InviteListSchema.parse(
        await server.admin.json('GET', '/admin/beta/invites'),
      );
      const state = invites.find((found) => found.id === id)?.state;
      if (state !== 'revoked' && state !== 'ended') throw new Error(`The invite is ${state}`);
      seen[state] += 1;
      const { rows } = await owner.query<{ active: boolean }>(
        `SELECT access_ends_at > now() AS active FROM accounts a JOIN invites i ON i.used_by = a.id
         WHERE i.id = $1`,
        [id],
      );
      expect(rows).toEqual(state === 'ended' ? [{ active: false }] : []);
      if (!redeemed.ok) continue;
      const account = (await redeemed.json()) as Person['account'];
      const request = taskRequest('answer');
      const refused = await person.send('POST', '/estimates', { request, epoch: account.epoch });
      expect([401, 403]).toContain(refused.status);
    }
    // Both orders have happened.
    expect(seen.revoked).toBeGreaterThan(0);
    expect(seen.ended).toBeGreaterThan(0);
  });

  it('ends an open stream of events and lets nothing go on when the access ends', async () => {
    await open({ periodCredits: 1_000 });
    for (const kind of ['revoked', 'expired'] as const) {
      const person = await server.addPerson(80);
      const { id } = await start(person, taskRequest('wait kopi'));
      const stream = person.events(id);
      await expect
        .poll(async () => (await person.json<{ status: string }>('GET', `/runs/${id}`)).status)
        .toBe('running');
      if (kind === 'revoked') {
        const invite = await inviteOf(person);
        expect((await server.admin.send('POST', `/admin/beta/invites/${invite}/revoke`)).ok).toBe(
          true,
        );
        expect(await unfinished()).toBe(0);
      } else {
        await owner.query('UPDATE accounts SET access_ends_at = now() WHERE id = $1', [
          person.account.id,
        ]);
      }
      expect((await stream).at(-1)?.kind).toBe('run.cancelled');
      expect((await person.send('GET', `/runs/${id}/events`)).status).toBe(
        kind === 'revoked' ? 401 : 200,
      );
      await expect(start(person, taskRequest('answer'))).rejects.toThrow(
        kind === 'revoked' ? 'NOT_SIGNED_IN' : 'access_ended',
      );
    }
  });

  it('keeps no session when a deletion meets a sign-in', async () => {
    await open({ periodCredits: 1_000 });
    for (let round = 0; round < 15; round += 1) {
      const person = await server.addPerson(20);
      const { email, password } = person;
      const other = server.browser();
      const signIn = other.send('POST', '/auth/sign-in', { email, password });
      await pause(round * 6);
      const deleted = await person.send('DELETE', '/me/data');
      expect(deleted.status).toBe(204);
      // QA-G6-01: it was often 500, because the account goes away under the new session.
      expect([200, 400]).toContain((await signIn).status);
      expect((await other.send('GET', '/me')).status).toBe(401);
      const { rowCount } = await owner.query('SELECT FROM auth.session WHERE "userId" = $1', [
        person.account.id,
      ]);
      expect(rowCount).toBe(0);
      await owner.query('DELETE FROM auth.rate_limits');
    }
  });
});

/* The server ends itself when it loses its database, so this needs one in a process of its own. */
describe.skipIf(!canRunPostgres)('a database that is killed', { timeout: 120_000 }, () => {
  it('ends the server, and everything adds up after the next start', async () => {
    const server = await createRealServer();
    try {
      for (let round = 0; round < 6; round += 1) {
        const people = await Promise.all(Array.from({ length: 4 }, () => server.addPerson()));
        const ask = allowing('ask', 'text');
        const starts = Promise.allSettled(
          people.flatMap((person) =>
            Array.from({ length: 3 }, () => start(person, taskRequest('Halo', ask))),
          ),
        );
        await pause(20 + round * 25);
        server.cluster.crash();
        await starts;
        expect(await server.ended()).toEqual([1, null]);
        // QA-G6-02: it ended with an unhandled error, without saying why.
        expect(server.output.join('')).not.toContain('stderr');
        await server.begin();
        const { rowCount } = await server.owner.query('SELECT FROM runs WHERE finished_at IS NULL');
        expect(rowCount).toBe(0);
        expect((await auditLedger(server.owner)).problems).toEqual([]);
        const budget = BudgetStatusSchema.parse(
          await server.admin.json('GET', '/admin/beta/budget'),
        );
        expect(budget).toMatchObject({ integrity: 'consistent', pauseReason: null });
        expect(budget.reserved).toBe(budget.held.credits);
      }
    } finally {
      await server.stop();
    }
  });

  // QA-G6-02, harder: all connections break in the same moment, with tasks and open streams.
  it('goes on when every connection but its own place breaks at once, again and again', async () => {
    const server = await createRealServer();
    try {
      let hasEnded = false;
      void server.ended().then(() => (hasEnded = true));
      const people = await Promise.all(Array.from({ length: 4 }, () => server.addPerson(5_000)));
      const ask = allowing('ask', 'text');
      let isBusy = true;
      let failed = 0;
      const work = people.flatMap((person) =>
        Array.from({ length: 2 }, async () => {
          while (isBusy && !hasEnded) {
            await start(person, taskRequest('Halo', ask))
              .then(({ id }) => person.events(id))
              .catch(() => (failed += 1));
            await person.send('GET', '/me').catch(() => undefined);
          }
        }),
      );
      for (let round = 0; round < 25; round += 1) {
        await pause(40 + round * 7);
        await server.owner.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
           WHERE usename IN ('aihub_app', 'aihub_auth')
             AND pid NOT IN (SELECT pid FROM pg_locks WHERE locktype = 'advisory')`,
        );
        await server.owner.query('DELETE FROM auth.rate_limits');
      }
      isBusy = false;
      await Promise.all(work);
      expect(hasEnded, server.output.join('').slice(-2_000)).toBe(false);
      expect(failed).toBeGreaterThan(0);
      // The server tries three times within about 0.6 seconds to store the end of a task. If the
      // database is away for all of them, the task stays open (QA-G6-06), and only such a task may.
      const notStored = () =>
        new Set(
          server.output
            .join('')
            .split('\n')
            .filter((line) => line.includes('"run.not_stored"'))
            .map((line) => (JSON.parse(line.slice(line.indexOf('{'))) as { runId: string }).runId),
        );
      const open = async () =>
        (
          await server.owner.query<{ id: string; owner_id: string }>(
            'SELECT id, owner_id FROM runs WHERE finished_at IS NULL',
          )
        ).rows;
      await expect
        .poll(async () => (await open()).filter(({ id }) => !notStored().has(id)), {
          timeout: 40_000,
        })
        .toEqual([]);
      // Its owner can still end it, and everything adds up afterwards.
      for (const { id, owner_id: ownerId } of await open()) {
        const person = people.find(({ account }) => account.id === ownerId);
        expect((await person?.send('POST', `/runs/${id}/cancel`))?.status).toBe(200);
      }
      expect(await open()).toEqual([]);
      expect((await auditLedger(server.owner)).problems).toEqual([]);
      expect(server.output.join('')).not.toContain('stderr');
    } finally {
      await server.stop();
    }
  });

  it('lets a person end a task whose end could not be stored', async () => {
    const server = await createRealServer();
    try {
      const person = await server.addPerson(5_000);
      const { id } = await start(person, taskRequest('Halo', allowing('ask', 'text')));
      // The database accepts no new connection for longer than all three attempts take together.
      await server.owner.query('ALTER ROLE aihub_app NOLOGIN');
      await server.owner.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'aihub_app'
           AND pid NOT IN (SELECT pid FROM pg_locks WHERE locktype = 'advisory')`,
      );
      await expect
        .poll(() => server.output.join(''), { timeout: 20_000 })
        .toContain('"run.not_stored"');
      await server.owner.query('ALTER ROLE aihub_app LOGIN');
      const read = async () =>
        (
          await server.owner.query<{ status: string }>('SELECT status FROM runs WHERE id = $1', [
            id,
          ])
        ).rows[0];
      expect((await person.send('POST', `/runs/${id}/cancel`)).status).toBe(200);
      // The server may also have ended it by itself before the stop, with its real result.
      expect((await read())?.status).toMatch(/^(cancelled|completed|failed)$/);
      const { rows } = await server.owner.query<{ status: string }>(
        'SELECT status FROM reservations WHERE run_id = $1',
        [id],
      );
      // Booked if the server still knows what it used, otherwise held for the administrator.
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toMatch(/^(settled|released|unresolved)$/);
      expect((await auditLedger(server.owner)).problems).toEqual([]);
    } finally {
      await server.stop();
    }
  });
});
