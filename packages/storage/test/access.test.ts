import { simulatedCredits as credits, type RunEvent } from '@ai-hub/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appendEvent,
  assertLimitedRole,
  assertMigrated,
  claimDatabase,
  createFirstInvite,
  createInvite,
  createPool,
  deleteAccountData,
  deleteRunContent,
  findAccount,
  findRun,
  finishRun,
  listConsents,
  listEvents,
  listRuns,
  migrate,
  readCredits,
  readMigrations,
  redeemInvite,
  requestCancel,
  reserveRealRun,
  reserveRun,
  resolveUsage,
  saveEstimate,
  takeAttempt,
  type NewRun,
} from '../src/index.ts';
import { canRunPostgres, startCluster } from './cluster.ts';
import { approveFor, checkWith, prepareRealRun } from './real-support.ts';
import {
  addPerson,
  fillLibrary,
  countWaiting,
  createTestDatabase,
  findImbalance,
  newInvite,
  prepareRun,
  redemption,
  startRun,
  type TestDatabase,
  type TestPerson,
} from './support.ts';

const refusal = (name: string) => expect.objectContaining({ refusal: name }) as Error;
const pgError = (code: string) => expect.objectContaining({ code }) as Error;
const NO_PRIVILEGE = '42501';

/** Every table with an owner. The test below fails if a migration adds one that is missing. */
const OWNED: Readonly<Record<string, string>> = {
  accounts: 'id',
  allowances: 'owner_id',
  artifacts: 'owner_id',
  audit_events: 'actor_id',
  consents: 'owner_id',
  deleted_items: 'owner_id',
  estimates: 'owner_id',
  feedback: 'owner_id',
  files: 'owner_id',
  instructions: 'owner_id',
  ledger_entries: 'owner_id',
  memory_consents: 'owner_id',
  notes: 'owner_id',
  projects: 'owner_id',
  real_approvals: 'owner_id',
  real_entries: 'owner_id',
  real_estimates: 'owner_id',
  real_reservations: 'owner_id',
  request_ids: 'owner_id',
  reservations: 'owner_id',
  run_events: 'owner_id',
  runs: 'owner_id',
  statistics_consents: 'owner_id',
};
const NOT_OWNED = [
  'budget_alerts',
  'budget_periods',
  'invites',
  'real_approval_ends',
  'real_price_inputs',
  'real_totals',
  'reconciliations',
  'schema_migrations',
  'service_state',
];
/** No role of the server may touch them. `privacy.test.ts` has the tests of their functions. */
const CLOSED = ['statistics_participants', 'usage_statistics'];

describe.skipIf(!canRunPostgres)('access to the database', () => {
  let database: TestDatabase;
  let victim: TestPerson;
  let attacker: TestPerson;
  let run: NewRun;

  beforeAll(async () => {
    database = await createTestDatabase();
    victim = await addPerson(database, 100);
    attacker = await addPerson(database, 100);
    run = await startRun(database, victim, 10);
    const event: RunEvent = {
      runId: run.id,
      seq: 1,
      timestamp: new Date().toISOString(),
      kind: 'run.started',
      payload: { modelId: 'test', mode: 'mock' },
    };
    await appendEvent(database.app, victim.id, event);
    await fillLibrary(database, victim, run.id);
    await approveFor(database, victim);
    await reserveRealRun(database.app, await prepareRealRun(database, victim), checkWith());
  }, 60_000);
  afterAll(() => database.stop());

  /** Runs SQL with the rights of the server, as the given person. */
  const asServer = async (person: TestPerson | null, sql: string, values: unknown[] = []) => {
    const client = await database.app.connect();
    try {
      await client.query('BEGIN');
      if (person) {
        await client.query("SELECT set_config('app.account_id', $1, true)", [person.id]);
      }
      return await client.query(sql, values);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  };

  it('has row security on every table, and the list of this test is complete', async () => {
    const { rows } = await database.owner.query<{ relname: string; relrowsecurity: boolean }>(
      "SELECT relname, relrowsecurity FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace",
    );
    expect(rows.map(({ relname }) => relname).sort()).toEqual(
      [...Object.keys(OWNED), ...NOT_OWNED, ...CLOSED].sort(),
    );
    const open = rows.filter(({ relrowsecurity }) => !relrowsecurity);
    expect(open.map(({ relname }) => relname)).toEqual(['schema_migrations']);
  });

  it.each(Object.entries(OWNED))('shows %s only to its owner', async (table, owner) => {
    const count = async (person: TestPerson | null) =>
      (await asServer(person, `SELECT FROM ${table} WHERE ${owner} = $1`, [victim.id])).rowCount;
    expect(await count(victim)).toBeGreaterThan(0);
    expect(await count(attacker)).toBe(0);
    expect(await count(null)).toBe(0);
  });

  it.each(Object.entries(OWNED))('does not let others change %s', async (table, owner) => {
    for (const sql of [
      `UPDATE ${table} SET ${owner} = ${owner} WHERE ${owner} = $1`,
      `DELETE FROM ${table} WHERE ${owner} = $1`,
    ]) {
      const changed = await asServer(attacker, sql, [victim.id]).then(
        ({ rowCount }) => rowCount,
        (error: unknown) => {
          expect(error).toEqual(pgError(NO_PRIVILEGE));
          return 0;
        },
      );
      expect(changed).toBe(0);
    }
  });

  it('does not let a person add rows in the name of another one', async () => {
    await expect(
      asServer(
        attacker,
        "INSERT INTO ledger_entries (owner_id, type, amount, idempotency_key) VALUES ($1, 'grant', 5, 'x')",
        [victim.id],
      ),
    ).rejects.toEqual(pgError(NO_PRIVILEGE));
    await expect(
      asServer(
        attacker,
        `INSERT INTO reservations (id, owner_id, period_id, run_id, amount)
         SELECT gen_random_uuid(), $1, id, gen_random_uuid(), 1 FROM budget_periods`,
        [victim.id],
      ),
    ).rejects.toEqual(pgError(NO_PRIVILEGE));
  });

  it('does not let a person add to a project or run of another one', async () => {
    const { rows } = await database.owner.query<{ id: string }>(
      'SELECT id FROM projects WHERE owner_id = $1',
      [victim.id],
    );
    const projectId = rows[0]?.id;
    const noReference = pgError('23503');
    await expect(
      asServer(
        attacker,
        `INSERT INTO notes (owner_id, id, project_id, text) VALUES ($1, gen_random_uuid(), $2, 'x')`,
        [attacker.id, projectId],
      ),
    ).rejects.toEqual(noReference);
    const file = `INSERT INTO files (owner_id, id, project_id, display_name, kind, sha256, size_bytes,
      content) VALUES ($1, gen_random_uuid(), $2, 'a.txt', 'txt', repeat('a', 64), 1, 'x')`;
    await expect(asServer(attacker, file, [attacker.id, projectId])).rejects.toEqual(noReference);
    await expect(asServer(attacker, file, [victim.id, projectId])).rejects.toEqual(
      pgError(NO_PRIVILEGE),
    );
    await expect(
      asServer(
        attacker,
        `INSERT INTO artifacts (owner_id, id, run_id, display_name, mime, extension, sha256,
           size_bytes, content, preview)
         VALUES ($1, gen_random_uuid(), $2, 'a.pdf', 'a/b', 'pdf', repeat('a', 64), 1, 'x', '{}')`,
        [attacker.id, run.id],
      ),
    ).rejects.toEqual(noReference);
  });

  it('refuses the run of another person in every function', async () => {
    const { app } = database;
    const usage = { kind: 'none' } as const;
    await expect(findRun(app, attacker.id, run.id)).rejects.toEqual(refusal('not_found'));
    await expect(requestCancel(app, attacker.id, run.id)).rejects.toEqual(refusal('not_found'));
    await expect(resolveUsage(app, attacker.id, run.id, usage)).rejects.toEqual(
      refusal('not_found'),
    );
    await expect(
      finishRun(app, attacker.id, run.id, { status: 'cancelled', usage, events: [] }),
    ).rejects.toEqual(refusal('not_found'));
    await expect(listEvents(app, attacker.id, run.id)).rejects.toEqual(refusal('not_found'));
    await expect(deleteRunContent(app, attacker.id, run.id)).rejects.toEqual(refusal('not_found'));
    expect(await listRuns(app, attacker.id)).toEqual([]);
    expect(await findRun(app, victim.id, run.id)).toMatchObject({
      status: 'queued',
      cancelRequested: false,
    });
  });

  it('hides invites, passwords and sessions from the role that serves requests', async () => {
    await expect(asServer(victim, 'SELECT * FROM invites')).rejects.toEqual(pgError(NO_PRIVILEGE));
    for (const table of ['"user"', 'account', 'session', 'rate_limits']) {
      await expect(asServer(victim, `SELECT * FROM auth.${table}`)).rejects.toEqual(
        pgError(NO_PRIVILEGE),
      );
    }
  });

  it.each(CLOSED)('keeps %s from both roles of the server', async (table) => {
    for (const pool of [database.app, database.auth]) {
      for (const sql of [`SELECT FROM ${table}`, `DELETE FROM ${table}`]) {
        await expect(pool.query(sql.replace(table, `public.${table}`))).rejects.toEqual(
          pgError(NO_PRIVILEGE),
        );
      }
    }
  });

  it('lets nobody raise a limit, a grant or a role', async () => {
    for (const sql of [
      'UPDATE budget_periods SET limit_credits = 9',
      'UPDATE allowances SET granted = 9',
      "UPDATE accounts SET role = 'admin'",
      'UPDATE reservations SET amount = 9',
    ]) {
      await expect(asServer(victim, sql)).rejects.toEqual(pgError(NO_PRIVILEGE));
    }
  });

  it('lets only an administrator resume, also in the database itself', async () => {
    const admin = await addPerson(database, 0, 'admin');
    const resume = 'UPDATE service_state SET pause_reason = NULL';
    await expect(asServer(victim, resume)).rejects.toEqual(pgError(NO_PRIVILEGE));
    expect((await asServer(admin, resume)).rowCount).toBe(1);
  });

  it.each(['ledger_entries', 'audit_events'])(
    'refuses to change %s, even for the owner of the tables',
    async (table) => {
      const { owner } = database;
      const fixed = pgError('23001');
      await expect(owner.query(`DELETE FROM ${table}`)).rejects.toEqual(fixed);
      await expect(owner.query(`UPDATE ${table} SET created_at = now()`)).rejects.toEqual(fixed);
      await expect(owner.query(`TRUNCATE ${table}`)).rejects.toEqual(fixed);
    },
  );

  it('has no way to record real money', async () => {
    await expect(
      database.owner.query(
        "INSERT INTO ledger_entries (owner_id, type, unit, amount, idempotency_key) VALUES ($1, 'grant', 'IDR', 1, 'y')",
        [victim.id],
      ),
    ).rejects.toEqual(pgError('23514'));
  });

  describe('invites', () => {
    it('give one account for two attempts at once', async () => {
      const { token, invite } = newInvite(50);
      await createFirstInvite(database.owner, invite);
      const attempts = Array.from({ length: 10 }, () => redemption(invite.tokenHash));
      const results = await Promise.allSettled(
        attempts.map((attempt) => redeemInvite(database.auth, attempt)),
      );
      expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
      for (const result of results) {
        if (result.status === 'rejected') expect(result.reason).toEqual(refusal('invite_refused'));
      }
      const { rows } = await database.owner.query<{ people: number; grants: number }>(
        `SELECT (SELECT count(*) FROM accounts WHERE id = ANY ($1)) AS people,
           (SELECT count(*) FROM ledger_entries WHERE owner_id = ANY ($1)) AS grants`,
        [attempts.map(({ accountId }) => accountId)],
      );
      expect(rows).toEqual([{ people: 1, grants: 1 }]);
      const { rows: stored } = await database.owner.query('SELECT * FROM invites WHERE id = $1', [
        invite.id,
      ]);
      expect(JSON.stringify(stored)).not.toContain(token);
    });

    it('are refused alike if unknown, expired or used, or if the address is taken', async () => {
      const expired = newInvite(1, 'tester', 1).invite;
      const [used, fresh] = [newInvite(1).invite, newInvite(1).invite];
      for (const invite of [expired, used, fresh]) await createFirstInvite(database.owner, invite);
      const first = redemption(used.tokenHash);
      await redeemInvite(database.auth, first);
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      for (const attempt of [
        redemption('0'.repeat(64)),
        redemption(expired.tokenHash),
        redemption(used.tokenHash),
        { ...redemption(fresh.tokenHash), email: first.email },
      ]) {
        await expect(redeemInvite(database.auth, attempt)).rejects.toEqual(
          refusal('invite_refused'),
        );
      }
      // The attempt with the taken address did not use up its invite.
      await redeemInvite(database.auth, redemption(fresh.tokenHash));
    });

    it('cannot belong to an address outside .test', async () => {
      const { invite } = newInvite(1);
      await createFirstInvite(database.owner, invite);
      await expect(
        redeemInvite(database.auth, {
          ...redemption(invite.tokenHash),
          email: 'person@example.com',
        }),
      ).rejects.toEqual(pgError('23514'));
    });

    it('are created by administrators only', async () => {
      const admin = await addPerson(database, 0, 'admin');
      const { invite } = newInvite(5);
      await expect(createInvite(database.auth, victim.id, invite)).rejects.toEqual(
        refusal('not_an_admin'),
      );
      await createInvite(database.auth, admin.id, invite);
      await redeemInvite(database.auth, redemption(invite.tokenHash));
    });
  });

  it('counts attempts, also at the same time, and starts again after the window', async () => {
    const limit = { scope: 'test', subject: 'someone', max: 5, windowSeconds: 1 };
    const allowed = await Promise.all(
      Array.from({ length: 20 }, () => takeAttempt(database.auth, limit)),
    );
    expect(allowed.filter(Boolean)).toHaveLength(5);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect(await takeAttempt(database.auth, limit)).toBe(true);
  });

  it('deletes what leads to a person and keeps a ledger that adds up', async () => {
    const person = await addPerson(database, 100);
    const own = await startRun(database, person, 10);
    await expect(deleteAccountData(database.app, person.id)).rejects.toEqual(
      refusal('unfinished_runs'),
    );
    await finishRun(database.app, person.id, own.id, {
      status: 'completed',
      usage: { kind: 'confirmed', credits: credits(4) },
      events: [],
    });
    await deleteAccountData(database.app, person.id);

    expect(await findAccount(database.app, person.id)).toBeUndefined();
    expect(await listRuns(database.app, person.id)).toEqual([]);
    const { rows } = await database.owner.query(
      `SELECT FROM auth."user" WHERE id = $1 UNION ALL SELECT FROM auth.account WHERE "userId" = $1
       UNION ALL SELECT FROM estimates WHERE owner_id = $1
       UNION ALL SELECT FROM instructions WHERE owner_id = $1`,
      [person.id],
    );
    expect(rows).toEqual([]);
    expect((await readCredits(database.app, person.id)).entries).toHaveLength(4);
    expect((await listConsents(database.app, person.id))[0]?.revokedAt).toBeInstanceOf(Date);
    expect(await findImbalance(database)).toBeUndefined();
    // The data of everybody else is still there.
    expect(await findRun(database.app, victim.id, run.id)).toMatchObject({ id: run.id });
  });

  describe('a deletion at the same time as another request', () => {
    const waiting = () => countWaiting(database);
    const expectNothingLeft = async (person: TestPerson) => {
      const { rows } = await database.owner.query(
        `SELECT FROM estimates WHERE owner_id = $1 UNION ALL SELECT FROM runs WHERE owner_id = $1
         UNION ALL SELECT FROM run_events WHERE owner_id = $1
         UNION ALL SELECT FROM auth."user" WHERE id = $1`,
        [person.id],
      );
      expect(rows).toEqual([]);
      expect(await findAccount(database.app, person.id)).toBeUndefined();
      expect(await findImbalance(database)).toBeUndefined();
      await expect(prepareRun(database, person, 10)).rejects.toEqual(refusal('epoch_replaced'));
    };

    it('also deletes an estimate that is being stored', async () => {
      const person = await addPerson(database, 100);
      const id = randomUUID();
      const blocker = await database.owner.connect();
      await blocker.query('BEGIN');
      // The same ID, not yet stored, holds the estimate back just before its last step.
      await blocker.query(
        `INSERT INTO estimates (id, owner_id, epoch, payload_hash, worst_case, price_version,
           timeout_seconds, expires_at)
         VALUES ($1, $2, $3, repeat('a', 64), 1, 'test-1', 60, now() + interval '1 hour')`,
        [id, victim.id, victim.epoch],
      );
      const estimate = saveEstimate(database.app, {
        id,
        ownerId: person.id,
        epoch: person.epoch,
        payloadHash: 'b'.repeat(64),
        worstCase: credits(10),
        priceVersion: 'test-1',
        timeoutSeconds: 60,
        lifetimeSeconds: 300,
      });
      await expect.poll(waiting).toBe(1);
      const deletion = deleteAccountData(database.app, person.id);
      await expect.poll(waiting).toBe(2);
      await blocker.query('ROLLBACK');
      blocker.release();
      await Promise.all([estimate, deletion]);
      await expectNothingLeft(person);
    });

    it('refuses an estimate and a run that come after it', async () => {
      const person = await addPerson(database, 100);
      const prepared = await prepareRun(database, person, 10);
      const blocker = await database.owner.connect();
      await blocker.query('BEGIN');
      // Holds the deletion back in the middle.
      await blocker.query('SELECT FROM estimates WHERE id = $1 FOR UPDATE', [prepared.estimateId]);
      const deletion = deleteAccountData(database.app, person.id);
      await expect.poll(waiting).toBe(1);
      const late = Promise.allSettled([
        prepareRun(database, person, 10),
        reserveRun(database.app, prepared),
        deleteAccountData(database.app, person.id),
      ]);
      await expect.poll(waiting).toBe(4);
      await blocker.query('ROLLBACK');
      blocker.release();
      await deletion;
      expect(await late).toEqual([
        { status: 'rejected', reason: refusal('epoch_replaced') },
        { status: 'rejected', reason: refusal('epoch_replaced') },
        { status: 'fulfilled', value: undefined },
      ]);
      await expectNothingLeft(person);
      const { rowCount } = await database.owner.query(
        "SELECT FROM audit_events WHERE actor_id = $1 AND action = 'account.deleted'",
        [person.id],
      );
      expect(rowCount).toBe(1);
    });
  });

  describe('start of the server', () => {
    it('accepts only the two limited roles', async () => {
      await assertLimitedRole(database.app, 'aihub_app');
      await assertLimitedRole(database.auth, 'aihub_auth');
      await expect(assertLimitedRole(database.auth, 'aihub_app')).rejects.toThrow('aihub_app');
      await expect(assertLimitedRole(database.owner, 'aihub_app')).rejects.toThrow('aihub_app');
      await database.owner.query('ALTER ROLE aihub_app BYPASSRLS');
      await expect(assertLimitedRole(database.app, 'aihub_app')).rejects.toThrow('aihub_app');
      await database.owner.query('ALTER ROLE aihub_app NOBYPASSRLS');
    });

    it('lets one server at a time use the database', async () => {
      const release = await claimDatabase(database.app, () => undefined);
      await expect(claimDatabase(database.app, () => undefined)).rejects.toThrow('Another server');
      await release();
      await (
        await claimDatabase(database.app, () => undefined)
      )();
    });

    it('refuses a database on another computer and settings in the address', () => {
      const password = randomBytes(12).toString('hex');
      for (const url of [
        `postgres://a:${password}@db.example.com/x`,
        `postgres://a:${password}@10.0.0.1/x`,
        `postgres://a:${password}@127.0.0.1/x?host=db.example.com`,
        `https://a:${password}@127.0.0.1/x`,
        '',
      ]) {
        expect(() => createPool({ url })).toThrow(
          /^The database address must be(?!.*[0-9a-f]{24})/,
        );
      }
    });
  });

  it('gives a connection back without the person who used it last', async () => {
    const pool = createPool({ url: database.appUrl, maxConnections: 1 });
    try {
      await readCredits(pool, victim.id);
      expect((await pool.query('SELECT FROM allowances')).rowCount).toBe(0);
    } finally {
      await pool.end();
    }
  });
});

describe.skipIf(!canRunPostgres)('migrations', () => {
  it('run once on an empty database and notice changes', async () => {
    const cluster = await startCluster();
    const owner = createPool({ url: cluster.ownerUrl });
    try {
      const files = readMigrations();
      await expect(assertMigrated(owner)).rejects.toThrow();
      const applied = await Promise.all([migrate(owner), migrate(owner)]);
      expect(applied.sort()).toEqual([0, files.length]);
      await assertMigrated(owner);

      const edited = files.map((file) => ({ ...file, sha256: 'f'.repeat(64) }));
      await expect(migrate(owner, edited)).rejects.toThrow('was changed');
      await expect(migrate(owner, [])).rejects.toThrow('newer than this program');
      const next = { version: files.length + 1, sha256: 'a', sql: 'CREATE TABLE extra (); broken' };
      await expect(migrate(owner, [...files, next])).rejects.toThrow('syntax error');
      expect((await owner.query("SELECT to_regclass('extra') AS name")).rows).toEqual([
        { name: null },
      ]);
      await expect(assertMigrated(owner, [...files, next])).rejects.toThrow('migrate command');
    } finally {
      await owner.end();
      cluster.stop();
    }
  }, 60_000);
});
