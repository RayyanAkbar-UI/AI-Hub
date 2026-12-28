import { BETA_LIMITS, simulatedCredits as credits, type Uuid } from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createFirstInvite,
  createPool,
  deleteAccountData,
  finishRun,
  forgetRequestIds,
  findRun,
  listHeld,
  listInvites,
  markDispatched,
  migrate,
  openPeriod,
  pauseRuns,
  readBudget,
  readCredits,
  readMigrations,
  reconcile,
  redeemInvite,
  reserveRequestId,
  reserveRun,
  resumeRuns,
  revokeInvite,
  settleHeld,
  StorageError,
  type NewRun,
} from '../src/index.ts';
import { canRunPostgres, startCluster } from './cluster.ts';
import {
  addPerson,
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
const MANY = 30;
const { openRunsPerPerson, alertPercents } = BETA_LIMITS;

/** What became of each start: `started`, or the name of its refusal. */
const outcomesOf = async (starts: readonly Promise<unknown>[]): Promise<Record<string, number>> => {
  const counts: Record<string, number> = {};
  for (const result of await Promise.allSettled(starts)) {
    let name = 'started';
    if (result.status === 'rejected') {
      if (!(result.reason instanceof StorageError)) throw result.reason;
      name = result.reason.refusal;
    }
    counts[name] = (counts[name] ?? 0) + 1;
  }
  return counts;
};

const finish = (database: TestDatabase, person: TestPerson, run: NewRun, used: number) =>
  finishRun(database.app, person.id, run.id, {
    status: 'completed',
    usage: { kind: 'confirmed', credits: credits(used) },
    events: [],
  });

/** Ends a task without anybody knowing what it used. */
const hold = async (database: TestDatabase, person: TestPerson, amount: number) => {
  const run = await startRun(database, person, amount);
  await finishRun(database.app, person.id, run.id, {
    status: 'failed',
    errorCode: 'UNKNOWN_USAGE',
    usage: { kind: 'unknown' },
    events: [],
  });
  return run;
};

const inviteOf = async (database: TestDatabase, person: TestPerson): Promise<Uuid> => {
  const { rows } = await database.owner.query<{ id: Uuid }>(
    'SELECT id FROM invites WHERE used_by = $1',
    [person.id],
  );
  if (!rows[0]) throw new Error('The person has no invite');
  return rows[0].id;
};

const countRuns = async ({ owner }: TestDatabase, person?: TestPerson): Promise<number> =>
  (
    await owner.query('SELECT FROM runs WHERE $1::uuid IS NULL OR owner_id = $1', [
      person?.id ?? null,
    ])
  ).rowCount ?? 0;

/** Holds the first or the last lock that every start needs, so that all of them wait. */
const holdLock = async ({ owner }: TestDatabase, table: 'budget_periods' | 'service_state') => {
  const client = await owner.connect();
  await client.query('BEGIN');
  await client.query(`SELECT FROM ${table} FOR UPDATE`);
  return async (): Promise<void> => {
    await client.query('ROLLBACK');
    client.release();
  };
};

describe.skipIf(!canRunPostgres)('30 starts at once', { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let admin: TestPerson;
  beforeAll(async () => {
    database = await createTestDatabase();
    admin = await addPerson(database, 0, 'admin');
  }, 60_000);
  afterAll(() => database.stop());

  const prepareMany = async (people: readonly TestPerson[], amount = 10): Promise<NewRun[]> =>
    Promise.all(
      Array.from({ length: MANY }, (_, index) => {
        const person = people[index % people.length];
        if (!person) throw new Error('Nobody to start');
        return prepareRun(database, person, amount);
      }),
    );
  const startAll = (runs: readonly NewRun[]) => runs.map((run) => reserveRun(database.app, run));
  const addPeople = (count: number, amount = 1_000) =>
    Promise.all(Array.from({ length: count }, () => addPerson(database, amount)));

  it('of one person leave three unfinished tasks, and an ended one makes room', async () => {
    const person = await addPerson(database, 1_000);
    const runs = await prepareMany([person]);
    expect(await outcomesOf(startAll(runs))).toEqual({
      started: openRunsPerPerson,
      open_runs: MANY - openRunsPerPerson,
    });
    expect(await countRuns(database, person)).toBe(openRunsPerPerson);
    const { rows } = await database.owner.query<{ id: Uuid }>(
      'SELECT id FROM runs WHERE owner_id = $1 LIMIT 1',
      [person.id],
    );
    const first = runs.find(({ id }) => id === rows[0]?.id);
    if (!first) throw new Error('No task has started');
    await finish(database, person, first, 1);
    expect(await outcomesOf(startAll(await prepareMany([person])))).toEqual({
      started: 1,
      open_runs: MANY - 1,
    });
    expect(await findImbalance(database)).toBeUndefined();
  });

  it('of one person never pass the credits', async () => {
    const person = await addPerson(database, 25);
    expect(await outcomesOf(startAll(await prepareMany([person])))).toEqual({
      started: 2,
      person_limit: MANY - 2,
    });
  });

  it('of many people never pass the limit of the period', async () => {
    const small = await createTestDatabase(105);
    try {
      const people = await Promise.all(Array.from({ length: MANY }, () => addPerson(small, 1_000)));
      const runs = await Promise.all(people.map((person) => prepareRun(small, person, 10)));
      expect(await outcomesOf(runs.map((run) => reserveRun(small.app, run)))).toEqual({
        started: 10,
        period_limit: MANY - 10,
      });
      expect(await findImbalance(small)).toBeUndefined();
    } finally {
      await small.stop();
    }
  });

  it('start nothing more once a pause has returned', async () => {
    for (let round = 0; round < 5; round += 1) {
      const runs = await prepareMany(await addPeople(10));
      const starts = startAll(runs);
      const outcomes = outcomesOf(starts);
      await starts[round * 5]?.catch(() => undefined);
      await pauseRuns(database.app, admin.id);
      const before = await countRuns(database);
      const { started = 0, paused = 0 } = await outcomes;
      expect(started + paused).toBe(MANY);
      expect(await countRuns(database)).toBe(before);
      await resumeRuns(database.app, admin.id);
    }
    expect(await findImbalance(database)).toBeUndefined();
  });

  it('start nothing more of a person whose access was revoked', async () => {
    for (let round = 0; round < 5; round += 1) {
      const people = await addPeople(10);
      const [person] = people;
      if (!person) throw new Error('Nobody to revoke');
      const inviteId = await inviteOf(database, person);
      const starts = startAll(await prepareMany(people));
      const outcomes = outcomesOf(starts);
      await starts[round * 5]?.catch(() => undefined);
      await revokeInvite(database.app, admin.id, inviteId);
      const before = await countRuns(database, person);
      const { started = 0, access_ended: refused = 0 } = await outcomes;
      expect(started + refused).toBe(MANY);
      expect(await countRuns(database, person)).toBe(before);
      expect(await outcomesOf([startRun(database, person, 1)])).toEqual({ access_ended: 1 });
    }
    expect(await findImbalance(database)).toBeUndefined();
  });

  it('do not close a circle with a pause and the end of their access', async () => {
    const person = await addPerson(database, 100);
    const inviteId = await inviteOf(database, person);
    const run = await prepareRun(database, person, 10);
    const waiting = () => countWaiting(database);
    // Holds the pause between its lock and its entry in the audit log.
    const blocker = await database.owner.connect();
    await blocker.query('BEGIN');
    await blocker.query('LOCK TABLE audit_events IN SHARE MODE');
    const pause = pauseRuns(database.app, admin.id);
    await expect.poll(waiting).toBe(1);
    // Holds the person and waits for the pause.
    const start = outcomesOf([reserveRun(database.app, run)]);
    await expect.poll(waiting).toBe(2);
    // Holds the administrators and waits for the person.
    const end = revokeInvite(database.app, admin.id, inviteId);
    await expect.poll(waiting).toBe(3);
    await blocker.query('ROLLBACK');
    blocker.release();

    const [paused, started, ended] = await Promise.allSettled([pause, start, end]);
    expect(paused.status).toBe('fulfilled');
    expect(started).toEqual({ status: 'fulfilled', value: { paused: 1 } });
    expect(ended).toEqual({ status: 'fulfilled', value: undefined });
    const invites = await listInvites(database.app, admin.id);
    expect(invites.find(({ id }) => id === inviteId)?.state).toBe('ended');
    expect(await countRuns(database, person)).toBe(0);
    await resumeRuns(database.app, admin.id);
  });

  it('are all refused if the access ends or is revoked while they wait for their turn', async () => {
    for (const [how, table] of [
      ['expiry', 'budget_periods'],
      ['expiry', 'service_state'],
      ['revocation', 'budget_periods'],
    ] as const) {
      const person = await addPerson(database, 1_000);
      const inviteId = await inviteOf(database, person);
      const runs = await prepareMany([person]);
      const release = await holdLock(database, table);
      if (how === 'expiry') {
        await database.owner.query(
          "UPDATE accounts SET access_ends_at = clock_timestamp() + interval '1 second' WHERE id = $1",
          [person.id],
        );
      }
      const outcomes = outcomesOf(startAll(runs));
      await expect.poll(() => countWaiting(database)).toBe(MANY);
      if (how === 'expiry') await new Promise((resolve) => setTimeout(resolve, 1_100));
      else await revokeInvite(database.app, admin.id, inviteId);
      await release();
      expect(await outcomes).toEqual({ access_ended: MANY });
      expect(await countRuns(database, person)).toBe(0);
    }
  });

  it('do not begin the work of a task that waits when the access ends', async () => {
    const person = await addPerson(database, 100);
    const run = await startRun(database, person, 10);
    await revokeInvite(database.app, admin.id, await inviteOf(database, person));
    expect(await markDispatched(database.app, person.id, run.id)).toBe(false);
    expect((await findRun(database.app, person.id, run.id)).status).toBe('queued');
  });
});

describe.skipIf(!canRunPostgres)('warnings about the period', () => {
  let database: TestDatabase;
  let admin: TestPerson;
  beforeAll(async () => {
    database = await createTestDatabase(200);
    admin = await addPerson(database, 0, 'admin');
  }, 60_000);
  afterAll(() => database.stop());

  it('are given once for each period and level, also if two tasks cross it at once', async () => {
    const people = await Promise.all(Array.from({ length: 2 }, () => addPerson(database, 1_000)));
    const startBoth = async (amount: number): Promise<number[]> => {
      const runs = await Promise.all(people.map((person) => prepareRun(database, person, amount)));
      const answers = await Promise.all(runs.map((run) => reserveRun(database.app, run)));
      await Promise.all(
        runs.map((run, index) => finish(database, people[index] as TestPerson, run, 0)),
      );
      return answers.flatMap(({ alerts }) => alerts).sort((a, b) => a - b);
    };
    expect(await startBoth(49)).toEqual([]);
    // Each alone reaches half of the limit, so whoever is second must stay silent.
    expect(await startBoth(100)).toEqual([...alertPercents]);
    expect(await startBoth(100)).toEqual([]);
    const { rows } = await database.owner.query('SELECT percent FROM budget_alerts ORDER BY 1');
    expect(rows).toEqual(alertPercents.map((percent) => ({ percent })));
    // The status goes by the amounts now. Only the warning is given once.
    expect((await readBudget(database.app, admin.id)).alertPercent).toBe(0);

    await database.owner.query(
      "UPDATE budget_periods SET starts_at = now() - interval '2 days', ends_at = now() - interval '1 day'",
    );
    await openPeriod(database.owner, { id: randomUUID(), limit: credits(200), days: 30 });
    expect(await startBoth(75)).toEqual([50, 75]);
  });
});

describe.skipIf(!canRunPostgres)('what the server roles may not do', () => {
  let database: TestDatabase;
  let admin: TestPerson;
  beforeAll(async () => {
    database = await createTestDatabase();
    admin = await addPerson(database, 0, 'admin');
    await reconcile(database.app);
  }, 60_000);
  afterAll(() => database.stop());

  it.each([
    'UPDATE budget_periods SET limit_credits = limit_credits + 1',
    "UPDATE budget_periods SET ends_at = ends_at + interval '1 day'",
    'DELETE FROM budget_periods',
    "INSERT INTO budget_periods (id, starts_at, ends_at, limit_credits) VALUES (gen_random_uuid(), now(), now() + interval '1 day', 9)",
    'DELETE FROM budget_alerts',
    'UPDATE budget_alerts SET percent = 1',
    'DELETE FROM reconciliations',
    'UPDATE reconciliations SET periods = 0',
    'UPDATE reservations SET amount = amount + 1',
    'DELETE FROM reservations',
    'DELETE FROM ledger_entries',
    'DELETE FROM service_state',
  ])('refuses both of them: %s', async (sql) => {
    for (const pool of [database.app, database.auth]) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.account_id', $1, true)", [admin.id]);
        await expect(client.query(sql)).rejects.toEqual(pgError(NO_PRIVILEGE));
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    }
  });

  it.each([
    'access_ends_at = NULL',
    "access_ends_at = now() + interval '1 year'",
    'access_revoked_at = NULL',
  ])('lets nobody give an account more time: %s', async (change) => {
    for (const pool of [database.app, database.auth]) {
      await expect(pool.query(`UPDATE accounts SET ${change}`)).rejects.toEqual(
        pgError(NO_PRIVILEGE),
      );
    }
  });

  it('gives the functions of an administrator to the server alone, and their answers to an administrator', async () => {
    const person = await addPerson(database, 100);
    await hold(database, person, 10);
    for (const name of ['list_invites()', 'held_reservations()', 'ledger_differences()']) {
      await expect(database.auth.query(`SELECT * FROM public.${name}`)).rejects.toEqual(
        pgError(NO_PRIVILEGE),
      );
    }
    await expect(listInvites(database.app, person.id)).rejects.toEqual(refusal('not_an_admin'));
    await expect(listHeld(database.app, person.id)).rejects.toEqual(refusal('not_an_admin'));
    await expect(readBudget(database.app, person.id)).rejects.toEqual(refusal('not_an_admin'));
    await expect(pauseRuns(database.app, person.id)).rejects.toEqual(refusal('not_an_admin'));
    await expect(resumeRuns(database.app, person.id)).rejects.toEqual(refusal('not_an_admin'));
    const inviteId = await inviteOf(database, person);
    await expect(revokeInvite(database.app, person.id, inviteId)).rejects.toEqual(
      refusal('not_an_admin'),
    );
    // Also without the check in the program.
    for (const name of ['list_invites()', 'held_reservations()']) {
      expect((await database.app.query(`SELECT * FROM ${name}`)).rowCount).toBe(0);
    }
  });
});

describe.skipIf(!canRunPostgres)('the reconciliation', { timeout: 30_000 }, () => {
  let database: TestDatabase;
  let admin: TestPerson;
  let person: TestPerson;
  beforeAll(async () => {
    database = await createTestDatabase(10_000);
    admin = await addPerson(database, 0, 'admin');
    person = await addPerson(database, 1_000);
    await startRun(database, person, 10);
    await finish(database, person, await startRun(database, person, 10), 4);
    await hold(database, person, 10);
  }, 60_000);
  afterAll(() => database.stop());

  /** Every stored amount and state, to prove that nothing was repaired. */
  const counters = async () => {
    const { rows } = await database.owner.query(
      `SELECT (SELECT jsonb_agg(p ORDER BY id) FROM budget_periods p) AS periods,
         (SELECT jsonb_agg(a ORDER BY owner_id) FROM allowances a) AS allowances,
         (SELECT jsonb_agg(r ORDER BY id) FROM reservations r) AS reservations,
         (SELECT jsonb_agg(e ORDER BY position) FROM ledger_entries e) AS entries`,
    );
    return rows[0] as unknown;
  };
  const none = { periods: 0, allowances: 0, reservations: 0 };
  const active = "(SELECT id FROM reservations WHERE status = 'active' LIMIT 1)";
  const settled = "(SELECT id FROM reservations WHERE status = 'settled' LIMIT 1)";
  const held = "(SELECT id FROM reservations WHERE status = 'unresolved' LIMIT 1)";
  const change = (table: string, column: string, where = 'true') =>
    [
      `UPDATE ${table} SET ${column} = ${column} + 1 WHERE ${where}`,
      `UPDATE ${table} SET ${column} = ${column} - 1 WHERE ${where}`,
    ] as const;
  const DAMAGES: readonly (readonly [string, readonly [string, string], Partial<typeof none>])[] = [
    ['the reserved credits of a period', change('budget_periods', 'reserved'), { periods: 1 }],
    ['the used credits of a period', change('budget_periods', 'settled'), { periods: 1 }],
    [
      'a limit below what is used',
      [
        `ALTER TABLE budget_periods DROP CONSTRAINT period_within_limit;
         UPDATE budget_periods SET limit_credits = 20`,
        `UPDATE budget_periods SET limit_credits = 10000;
         ALTER TABLE budget_periods ADD CONSTRAINT period_within_limit
           CHECK (reserved + settled <= limit_credits)`,
      ],
      { periods: 1 },
    ],
    [
      'the granted credits of a person',
      change('allowances', 'granted', 'granted >= 1000'),
      { allowances: 1 },
    ],
    [
      'the reserved credits of a person',
      change('allowances', 'reserved', 'granted = 1000'),
      { allowances: 1 },
    ],
    [
      'the used credits of a person',
      change('allowances', 'settled', 'granted = 1000'),
      { allowances: 1 },
    ],
    [
      'an account share that is gone',
      ['DELETE FROM allowances WHERE granted = 1000', 'restored by the test'],
      { allowances: 1 },
    ],
    [
      'the amount of a reservation',
      change('reservations', 'amount', `id = ${active}`),
      { reservations: 1 },
    ],
    [
      'the used part of a reservation',
      change('reservations', 'settled_amount', `id = ${settled}`),
      { reservations: 1 },
    ],
    [
      'the state of a reservation that is still held',
      [
        `UPDATE reservations SET status = 'released' WHERE id = ${held}`,
        "UPDATE reservations SET status = 'unresolved' WHERE status = 'released'",
      ],
      { reservations: 1 },
    ],
  ];

  it.each(DAMAGES)(
    'finds %s, pauses and repairs nothing',
    async (_name, [damage, repair], found) => {
      const { app, owner } = database;
      expect(await reconcile(app)).toBe(0);
      const intact = await readBudget(app, admin.id);
      expect(intact).toMatchObject({
        integrity: 'consistent',
        pauseReason: null,
        reconciliation: { differences: none },
      });
      const { rows: share } = await owner.query<Record<string, unknown>>(
        'SELECT * FROM allowances WHERE owner_id = $1',
        [person.id],
      );

      await owner.query(damage);
      const damaged = await counters();
      const prepared = await prepareRun(database, admin, 0);
      expect(await reconcile(app)).toBe(1);
      expect(await counters()).toEqual(damaged);
      expect(await readBudget(app, admin.id)).toMatchObject({
        integrity: 'inconsistent',
        pauseReason: 'ledger_mismatch',
        reconciliation: { differences: { ...none, ...found } },
      });
      await expect(reserveRun(app, prepared)).rejects.toEqual(refusal('paused'));
      await expect(resumeRuns(app, admin.id)).rejects.toEqual(refusal('ledger_mismatch'));
      expect(await counters()).toEqual(damaged);

      if (damage.startsWith('DELETE')) {
        await owner.query(
          'INSERT INTO allowances (owner_id, granted, reserved, settled) VALUES ($1, $2, $3, $4)',
          [person.id, share[0]?.granted, share[0]?.reserved, share[0]?.settled],
        );
      } else await owner.query(repair);
      // The pause does not end by itself, and the status keeps the last result until the next check.
      expect((await readBudget(app, admin.id)).pauseReason).toBe('ledger_mismatch');
      await resumeRuns(app, admin.id);
      expect(await readBudget(app, admin.id)).toMatchObject({
        integrity: 'consistent',
        pauseReason: null,
        reserved: intact.reserved,
        settled: intact.settled,
      });
    },
  );

  it.each(['administrator', 'charge_above_reservation', 'ledger_mismatch'] as const)(
    'keeps a pause with the reason "%s" until the amounts fit again',
    async (reason) => {
      const { app, owner } = database;
      const [damage, repair] = change('budget_periods', 'settled');
      if (reason !== 'ledger_mismatch') {
        await owner.query('UPDATE service_state SET pause_reason = $1', [reason]);
      }
      await owner.query(damage);
      expect(await reconcile(app)).toBe(1);
      const paused = { integrity: 'inconsistent', pauseReason: reason };
      expect(await readBudget(app, admin.id)).toMatchObject(paused);
      await expect(resumeRuns(app, admin.id)).rejects.toEqual(refusal('ledger_mismatch'));
      // A later pause by an administrator does not hide the first reason.
      await pauseRuns(app, admin.id);
      expect(await readBudget(app, admin.id)).toMatchObject(paused);
      await owner.query(repair);
      await resumeRuns(app, admin.id);
      expect(await readBudget(app, admin.id)).toMatchObject({
        integrity: 'consistent',
        pauseReason: null,
      });
    },
  );

  it('looks again when a pause ends, also if no check has found the damage yet', async () => {
    const { app, owner } = database;
    const [damage, repair] = change('allowances', 'reserved', 'granted = 1000');
    await pauseRuns(app, admin.id);
    await owner.query(damage);
    await expect(resumeRuns(app, admin.id)).rejects.toEqual(refusal('ledger_mismatch'));
    expect(await readBudget(app, admin.id)).toMatchObject({ pauseReason: 'administrator' });
    await owner.query(repair);
    await resumeRuns(app, admin.id);
  });

  it('pauses at once if the status itself shows amounts that cannot be right', async () => {
    const { app, owner } = database;
    // Less than what is held.
    await owner.query('UPDATE budget_periods SET reserved = reserved - 15');
    expect(await readBudget(app, admin.id)).toMatchObject({
      integrity: 'inconsistent',
      pauseReason: 'ledger_mismatch',
      reconciliation: { differences: { ...none, periods: 1 } },
    });
    await owner.query('UPDATE budget_periods SET reserved = reserved + 15');
    await resumeRuns(app, admin.id);
  });

  it('never reports a difference in 100 checks and reads while tasks start and end', async () => {
    const { app } = database;
    const people = await Promise.all(Array.from({ length: 5 }, () => addPerson(database, 500)));
    let isOver = false;
    let ended = 0;
    const work = people.map(async (one, index) => {
      while (!isOver) {
        const run = await startRun(database, one, 5);
        await finish(database, one, run, (ended + index) % 5);
        ended += 1;
        if (ended % 40 === 0) await hold(database, one, 1);
      }
    });
    for (let read = 0; read < 100; read += 1) {
      const [budget, found] = await Promise.all([readBudget(app, admin.id), reconcile(app)]);
      expect(budget).toMatchObject({ integrity: 'consistent', pauseReason: null });
      expect(found).toBe(0);
    }
    isOver = true;
    await Promise.all(work);
    expect(ended).toBeGreaterThan(20);
    expect(await findImbalance(database)).toBeUndefined();
  });
});

describe.skipIf(!canRunPostgres)('credits whose use nobody knows', () => {
  let database: TestDatabase;
  let admin: TestPerson;
  let other: TestPerson;
  beforeAll(async () => {
    database = await createTestDatabase();
    admin = await addPerson(database, 0, 'admin');
    other = await addPerson(database, 0, 'admin');
  }, 60_000);
  afterAll(() => database.stop());

  const settle = (id: Uuid, used: number, by = admin) =>
    settleHeld(database.app, by.id, id, credits(used));
  const listed = async () => (await listHeld(database.app, admin.id)).map(({ id }) => id);

  it('are listed without the person, and settled once', async () => {
    const person = await addPerson(database, 100);
    const { reservationId } = await hold(database, person, 10);
    const list = await listHeld(database.app, admin.id);
    expect(list).toEqual([
      { id: reservationId, credits: 10, heldSince: expect.any(String) as string },
    ]);
    expect(await readBudget(database.app, admin.id)).toMatchObject({
      held: { count: 1, credits: 10 },
    });
    await expect(settle(reservationId, 11)).rejects.toEqual(refusal('above_reservation'));
    expect(await listed()).toEqual([reservationId]);
    await settle(reservationId, 4);
    await settle(reservationId, 4);
    await expect(settle(reservationId, 5)).rejects.toEqual(refusal('result_conflict'));
    await expect(settle(reservationId, 0)).rejects.toEqual(refusal('result_conflict'));
    expect(await listed()).toEqual([]);
    expect((await readCredits(database.app, person.id)).balance).toMatchObject({
      reserved: 0,
      settled: 4,
      available: 96,
    });
    expect(await reconcile(database.app)).toBe(0);
    const { rows } = await database.owner.query(
      "SELECT actor_id FROM audit_events WHERE action = 'reservation.settled' AND resource_id = $1",
      [reservationId],
    );
    expect(rows).toEqual([{ actor_id: admin.id }]);
  });

  it('go back in full if nothing was used', async () => {
    const person = await addPerson(database, 100);
    const { reservationId } = await hold(database, person, 10);
    await settle(reservationId, 0);
    await settle(reservationId, 0);
    await expect(settle(reservationId, 1)).rejects.toEqual(refusal('result_conflict'));
    expect((await readCredits(database.app, person.id)).balance.available).toBe(100);
  });

  it('are settled by one of two administrators who say different amounts', async () => {
    for (let round = 0; round < 10; round += 1) {
      const person = await addPerson(database, 100);
      const { reservationId } = await hold(database, person, 10);
      expect(await outcomesOf([settle(reservationId, 3), settle(reservationId, 7, other)])).toEqual(
        { started: 1, result_conflict: 1 },
      );
      const { settled, reserved } = (await readCredits(database.app, person.id)).balance;
      expect([3, 7]).toContain(settled);
      expect(reserved).toBe(0);
    }
    expect(await reconcile(database.app)).toBe(0);
  });

  it('can be settled after the person has deleted the account', async () => {
    const person = await addPerson(database, 100);
    const { reservationId } = await hold(database, person, 10);
    await deleteAccountData(database.app, person.id);
    expect(await listed()).toEqual([reservationId]);
    await settle(reservationId, 6);
    expect(await listed()).toEqual([]);
    expect(await reconcile(database.app)).toBe(0);
  });

  it('are not found while the task goes on, if they do not exist, or for a tester', async () => {
    const person = await addPerson(database, 100);
    const running = await startRun(database, person, 10);
    await expect(settle(running.reservationId, 1)).rejects.toEqual(refusal('not_found'));
    await expect(settle(randomUUID(), 1)).rejects.toEqual(refusal('not_found'));
    const { reservationId } = await hold(database, person, 10);
    await expect(settle(reservationId, 1, person)).rejects.toEqual(refusal('not_an_admin'));
    await settle(reservationId, 1);
  });
});

describe.skipIf(!canRunPostgres)('the end of an access', () => {
  let database: TestDatabase;
  let admin: TestPerson;
  beforeAll(async () => {
    database = await createTestDatabase();
    admin = await addPerson(database, 0, 'admin');
  }, 60_000);
  afterAll(() => database.stop());

  it('is 30 days after the invite was used, by the clock of the server', async () => {
    await addPerson(database, 0);
    const { rows } = await database.owner.query<{ role: string; hours: number | null }>(
      `SELECT role, round(extract(epoch FROM access_ends_at - created_at) / 3600)::int AS hours
       FROM accounts ORDER BY role`,
    );
    expect(rows).toEqual([
      { role: 'admin', hours: null },
      { role: 'tester', hours: BETA_LIMITS.accessDays * 24 },
    ]);
    const { owner } = database;
    // The database itself knows no tester without an end and no administrator with one.
    await expect(
      owner.query("UPDATE accounts SET access_ends_at = NULL WHERE role = 'tester'"),
    ).rejects.toEqual(pgError('23514'));
    await expect(
      owner.query("UPDATE accounts SET access_ends_at = now() WHERE role = 'admin'"),
    ).rejects.toEqual(pgError('23514'));
  });

  it('comes before or after an invite is used, never both', async () => {
    for (let round = 0; round < 10; round += 1) {
      const { invite } = newInvite(10);
      await createFirstInvite(database.owner, invite);
      const attempt = redemption(invite.tokenHash);
      const [redeemed] = await Promise.allSettled([
        redeemInvite(database.auth, attempt),
        revokeInvite(database.app, admin.id, invite.id),
      ]);
      const summary = (await listInvites(database.app, admin.id)).find(
        ({ id }) => id === invite.id,
      );
      if (redeemed.status === 'rejected') {
        expect(redeemed.reason).toEqual(refusal('invite_refused'));
        expect(summary).toMatchObject({ state: 'revoked', accessEndsAt: null });
      } else expect(summary?.state).toBe('ended');
    }
  });

  it('leaves one of two administrators who revoke each other', async () => {
    const own = await createTestDatabase();
    try {
      for (let round = 0; round < 10; round += 1) {
        const [first, second] = [
          await addPerson(own, 0, 'admin'),
          await addPerson(own, 0, 'admin'),
        ];
        const ids = [await inviteOf(own, first), await inviteOf(own, second)] as const;
        const { started = 0 } = await outcomesOf([
          revokeInvite(own.app, first.id, ids[1]),
          revokeInvite(own.app, second.id, ids[0]),
        ]);
        expect(started).toBe(1);
        const { rows } = await own.owner.query<{ id: Uuid }>(
          "SELECT id FROM accounts WHERE status = 'active' AND role = 'admin' AND access_ends_at IS NULL",
        );
        expect(rows).toHaveLength(1);
        const last = rows[0]?.id === first.id ? first : second;
        await expect(
          revokeInvite(own.app, last.id, last === first ? ids[0] : ids[1]),
        ).rejects.toEqual(refusal('last_administrator'));
        await deleteAccountData(own.app, last.id);
      }
    } finally {
      await own.stop();
    }
  });
});

describe.skipIf(!canRunPostgres)('a reserved request ID', { timeout: 30_000 }, () => {
  let database: TestDatabase;
  beforeAll(async () => {
    database = await createTestDatabase();
  }, 60_000);
  afterAll(() => database.stop());

  const reserve = (
    { id: ownerId, epoch }: TestPerson,
    clientRequestId: Uuid,
    isTemporary: boolean,
  ) => reserveRequestId(database.app, { ownerId, epoch, clientRequestId, isTemporary });

  it('belongs to one kind if both ask in the same moment', async () => {
    const person = await addPerson(database, 0);
    for (let round = 0; round < MANY; round += 1) {
      const id = randomUUID();
      const kinds = Array.from({ length: 10 }, (_, index) => index % 2 === 0);
      expect(await outcomesOf(kinds.map((kind) => reserve(person, id, kind)))).toEqual({
        started: 5,
        request_changed: 5,
      });
    }
  });

  it('belongs to one kind if one page reserves it while another one starts its task', async () => {
    const person = await addPerson(database, 1_000);
    for (let round = 0; round < MANY; round += 1) {
      const run = { ...(await prepareRun(database, person, 1)), isTemporary: round % 2 === 0 };
      const outcomes = await outcomesOf([
        reserveRun(database.app, run),
        reserve(person, run.clientRequestId, !run.isTemporary),
      ]);
      expect(outcomes).toEqual({ started: 1, request_changed: 1 });
      if ((await countRuns(database, person)) > 0) {
        await finish(database, person, run, 0).catch((error: unknown) =>
          expect(error).toEqual(refusal('not_found')),
        );
      }
    }
  });

  it('is forgotten after its time, but never the kind of a task that has used it', async () => {
    const person = await addPerson(database, 100);
    const [unused, recent] = [randomUUID(), randomUUID()];
    const run = await startRun(database, person, 1);
    await reserve(person, unused, true);
    await reserve(person, recent, true);
    await database.owner.query(
      "UPDATE request_ids SET reserved_at = now() - interval '25 hours' WHERE client_request_id = ANY ($1)",
      [[unused, run.clientRequestId]],
    );
    await forgetRequestIds(database.app, 24 * 60 * 60);
    const { rows } = await database.owner.query(
      'SELECT client_request_id AS id FROM request_ids WHERE owner_id = $1',
      [person.id],
    );
    expect(rows).toEqual([{ id: recent }]);
    await reserve(person, unused, false);
    await expect(reserve(person, recent, false)).rejects.toEqual(refusal('request_changed'));
    await expect(reserve(person, run.clientRequestId, true)).rejects.toEqual(
      refusal('request_changed'),
    );
  });

  it('of one person means nothing to another one', async () => {
    const [first, second] = [await addPerson(database, 0), await addPerson(database, 0)];
    const id = randomUUID();
    await reserve(first, id, true);
    await reserve(second, id, false);
  });
});

describe.skipIf(!canRunPostgres)('a database from before the limits', () => {
  it('keeps its accounts, tasks and reservations, and gives testers 30 days', async () => {
    const cluster = await startCluster();
    const owner = createPool({ url: cluster.ownerUrl });
    try {
      const files = readMigrations();
      await migrate(
        owner,
        files.filter(({ version }) => version < 6),
      );
      const ids = {
        admin: randomUUID(),
        tester: randomUUID(),
        deleted: randomUUID(),
        period: randomUUID(),
        run: randomUUID(),
        reservation: randomUUID(),
      };
      await openPeriod(owner, { id: ids.period, limit: credits(100), days: 30 });
      await owner.query(
        `INSERT INTO accounts (id, role, epoch, status, deleted_at) VALUES
           ($1, 'admin', gen_random_uuid(), 'active', NULL),
           ($2, 'tester', gen_random_uuid(), 'active', NULL),
           ($3, 'tester', gen_random_uuid(), 'deleted', now() - interval '5 days')`,
        [ids.admin, ids.tester, ids.deleted],
      );
      await owner.query(
        'INSERT INTO allowances (owner_id, granted, reserved) VALUES ($1, 50, 10)',
        [ids.tester],
      );
      await owner.query('INSERT INTO allowances (owner_id) VALUES ($1), ($2)', [
        ids.admin,
        ids.deleted,
      ]);
      await owner.query('UPDATE budget_periods SET reserved = 10');
      await owner.query(
        `INSERT INTO runs (id, owner_id, client_request_id, payload_hash, estimate_id, epoch,
           task_type, timeout_seconds, status, finished_at)
         SELECT $1, id, gen_random_uuid(), repeat('a', 64), gen_random_uuid(), epoch, 'ask', 60,
           'failed', now() FROM accounts WHERE id = $2`,
        [ids.run, ids.tester],
      );
      await owner.query(
        `INSERT INTO reservations (id, owner_id, period_id, run_id, amount, status)
         VALUES ($1, $2, $3, $4, 10, 'unresolved')`,
        [ids.reservation, ids.tester, ids.period, ids.run],
      );
      await owner.query(
        `INSERT INTO ledger_entries (owner_id, type, amount, reservation_id, idempotency_key)
         VALUES ($1, 'grant', 50, NULL, 'g'), ($1, 'reserve', 10, $2, 'r')`,
        [ids.tester, ids.reservation],
      );
      await owner.query(
        "INSERT INTO audit_events (action) VALUES ('service.paused'), ('service.resumed'), ('charge.above_reservation'), ('service.paused')",
      );
      await owner.query('UPDATE service_state SET is_paused = true');

      await migrate(owner);
      const { rows } = await owner.query(
        `SELECT id, access_ends_at = deleted_at AS "endedWithDeletion",
           round(extract(epoch FROM access_ends_at - now()) / 86400)::int AS days
         FROM accounts ORDER BY role, status`,
      );
      expect(rows).toEqual([
        { id: ids.admin, endedWithDeletion: null, days: null },
        { id: ids.tester, endedWithDeletion: null, days: BETA_LIMITS.accessDays },
        { id: ids.deleted, endedWithDeletion: true, days: -5 },
      ]);
      expect(await readBudget(owner, ids.admin)).toMatchObject({
        limit: 100,
        reserved: 10,
        held: { count: 1, credits: 10 },
        // What came first after the last end of a pause.
        pauseReason: 'charge_above_reservation',
        integrity: 'consistent',
        reconciliation: null,
      });
      expect(await reconcile(owner)).toBe(0);
      expect(await listHeld(owner, ids.admin)).toMatchObject([{ id: ids.reservation }]);
      expect(await findRun(owner, ids.tester, ids.run)).toMatchObject({ status: 'failed' });
    } finally {
      await owner.end();
      cluster.stop();
    }
  }, 60_000);
});
