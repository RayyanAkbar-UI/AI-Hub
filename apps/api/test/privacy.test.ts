import {
  AccountExportSchema,
  AccountSchema,
  BETA_LIMITS,
  ErrorSchema,
  EXPORT_EXPLANATIONS,
  FeedbackListSchema,
  FeedbackSchema,
  OwnFeedbackListSchema,
  StatisticsSummarySchema,
  type AccountExport,
  type Library,
  type Uuid,
  type Job,
} from '@ai-hub/contracts';
import { createPool, writeRealApproval, type Pool } from '@ai-hub/storage';
import { canRunPostgres } from '@ai-hub/storage/test-cluster';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createPretendedProvider, REAL_MODEL, REAL_PER_CALL } from './pretended-adapter.ts';
import { createTestServer, start, taskRequest, type Person, type TestServer } from './support.ts';

const HOURS = BETA_LIMITS.contentDays * 24;
const consent = { consentVersion: 'privacy-1', displayedLocale: 'id' };

const refusalOf = async (response: Response) => {
  const { code, details } = ErrorSchema.parse(await response.json());
  return [response.status, code, details.reason];
};
const exportOf = async (person: Person): Promise<AccountExport> =>
  AccountExportSchema.parse(await person.json('GET', '/me/data'));
const agree = (person: Person, granted: boolean) =>
  person.send('PUT', '/consents/usage-statistics', {
    ...consent,
    granted,
    epoch: person.account.epoch,
  });
const sendFeedback = (person: Person, id: Uuid, change: object = {}) =>
  person.send('POST', '/feedback', {
    ...consent,
    id,
    rating: 3,
    text: 'Cukup jelas',
    epoch: person.account.epoch,
    ...change,
  });
const run = async (person: Person, request = taskRequest('answer')) => {
  const { id } = await start(person, request);
  await person.events(id);
  return id;
};

/**
 * Every table with something about a person: where the export has it, or why it does not, and
 * whether it goes with the account. The test fails if a migration adds one that is missing here.
 */
type InExport = keyof AccountExport | { readonly notExported: string };
const secret = { notExported: 'opens the account, or protects it' };
const PERSONAL: Readonly<Record<string, readonly [InExport, 'goes' | 'stays without a name']>> = {
  'auth.account': [secret, 'goes'],
  'auth.rate_limits': [secret, 'stays without a name'],
  'auth.session': [secret, 'goes'],
  'auth.user': ['email', 'goes'],
  'public.accounts': ['account', 'stays without a name'],
  'public.allowances': ['account', 'stays without a name'],
  'public.artifacts': ['artifacts', 'goes'],
  'public.audit_events': [
    { notExported: 'record of what was done, without content' },
    'stays without a name',
  ],
  'public.consents': ['consents', 'stays without a name'],
  'public.deleted_items': [{ notExported: 'IDs of what the person has deleted' }, 'goes'],
  'public.estimates': [{ notExported: 'a hash and a price for some minutes' }, 'goes'],
  'public.feedback': ['feedback', 'goes'],
  'public.files': ['files', 'goes'],
  'public.instructions': ['instructions', 'goes'],
  'public.invites': [{ notExported: 'who used it, without a name' }, 'stays without a name'],
  'public.ledger_entries': ['ledger', 'stays without a name'],
  'public.memory_consents': ['memoryConsents', 'goes'],
  'public.notes': ['notes', 'goes'],
  'public.projects': ['projects', 'goes'],
  // Real money (ADR-027). The export has the known cost of each call in the events of its run.
  'public.real_approvals': [{ notExported: 'a decision of the founder' }, 'stays without a name'],
  'public.real_entries': [{ notExported: 'amounts by call' }, 'stays without a name'],
  'public.real_estimates': [{ notExported: 'a hash and a price for some minutes' }, 'goes'],
  'public.real_reservations': [{ notExported: 'amounts by call' }, 'stays without a name'],
  'public.request_ids': [{ notExported: 'random IDs, for a day' }, 'goes'],
  'public.reservations': ['ledger', 'stays without a name'],
  'public.run_events': ['runs', 'goes'],
  'public.runs': ['runs', 'goes'],
  'public.statistics_consents': ['statisticsConsents', 'goes'],
  'public.statistics_participants': ['statistics', 'goes'],
  'public.usage_statistics': ['statistics', 'goes'],
};
const NOT_PERSONAL = [
  // Never used: there is no confirmation of an address.
  'auth.verification',
  'public.budget_alerts',
  'public.budget_periods',
  'public.real_approval_ends',
  'public.real_price_inputs',
  'public.real_totals',
  'public.reconciliations',
  'public.schema_migrations',
  'public.service_state',
];

describe.skipIf(!canRunPostgres)('privacy', { timeout: 60_000 }, () => {
  let server: TestServer;
  let owner: Pool;
  beforeAll(async () => {
    server = await createTestServer({
      maintenanceMs: 50,
      real: createPretendedProvider().connection,
    });
    owner = createPool({ url: server.cluster.ownerUrl, maxConnections: 2 });
  }, 60_000);
  afterAll(async () => {
    await owner.end();
    await server.stop();
  });

  /** One of everything that the server can store about a person. Every text holds `mark`. */
  const fill = async (person: Person, mark: string): Promise<{ readonly feedbackId: Uuid }> => {
    const { epoch } = person.account;
    const [projectId, noteId, gone, feedbackId] = Array.from({ length: 4 }, () => randomUUID()) as [
      Uuid,
      Uuid,
      Uuid,
      Uuid,
    ];
    const memory = { memoryRevision: 1, epoch };
    await person.json('PUT', '/consents/project-memory', {
      ...consent,
      granted: true,
      memoryRevision: 0,
      epoch,
    });
    expect((await agree(person, true)).status).toBe(200);
    for (const id of [projectId, gone]) {
      await person.json('POST', '/projects', { id, title: mark, epoch });
    }
    await person.json('DELETE', `/projects/${gone}`, { epoch });
    await person.json('PUT', `/projects/${projectId}/notes/${noteId}`, { text: mark, ...memory });
    const instruction = { title: mark, text: mark, isDefault: false, ...memory };
    await person.json('PUT', `/instructions/${randomUUID()}`, instruction);
    await person.json('POST', `/projects/${projectId}/files`, {
      id: randomUUID(),
      name: `${mark}.txt`,
      contentBase64: btoa(mark),
      ...memory,
    });
    expect((await sendFeedback(person, feedbackId, { text: mark })).status).toBe(201);
    // Answers with the question, stores a file with it, and fails with it in the message.
    for (const script of ['answer', 'file', 'crash']) {
      await run(person, taskRequest(`${script} ${mark}`));
    }
    return { feedbackId };
  };
  /** One real answer, from a provider that is only pretended. */
  const askReal = async (person: Person, mark: string): Promise<void> => {
    const { id: ownerId, epoch } = person.account;
    await writeRealApproval(
      owner,
      {
        id: randomUUID(),
        ownerId,
        provider: 'openai',
        modelId: REAL_MODEL,
        limitMicroIdr: REAL_PER_CALL,
        maxCalls: 1,
        startsAt: new Date(Date.now() - 1_000).toISOString(),
        endsAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
      REAL_PER_CALL,
    );
    const request = taskRequest(`answer ${mark}`, {
      mode: 'live',
      modelId: REAL_MODEL,
      maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: REAL_PER_CALL },
    });
    const { estimateId } = await person.json<{ estimateId: Uuid }>('POST', '/real/estimates', {
      request,
      epoch,
    });
    const { id } = await person.json<Job>('POST', '/real/runs', { request, estimateId, epoch });
    await person.events(id);
  };
  /** The rows of each table that hold one of the values, with the rights of the owner. */
  const rowsWith = async (values: readonly string[]): Promise<Record<string, string[]>> => {
    const { rows: tables } = await owner.query<{ name: string }>(
      `SELECT schemaname || '.' || tablename AS name FROM pg_tables
       WHERE schemaname IN ('public', 'auth') ORDER BY 1`,
    );
    const found: Record<string, string[]> = {};
    for (const { name } of tables) {
      const { rows } = await owner.query<{ line: string }>(
        `SELECT to_jsonb(t)::text AS line FROM ${name.replace('.', '."')}" t`,
      );
      found[name] = rows
        .map(({ line }) => line)
        .filter((line) => values.some((value) => line.includes(value)));
    }
    return found;
  };
  const participantOf = async (person: Person): Promise<string> => {
    const { rows } = await owner.query<{ id: string }>(
      'SELECT id FROM statistics_participants WHERE owner_id = $1',
      [person.account.id],
    );
    return rows[0]?.id ?? 'nobody';
  };
  const namesOf = (rows: Record<string, string[]>): string[] =>
    Object.keys(rows).filter((name) => rows[name]?.length);
  const personalNames = Object.keys(PERSONAL);
  const mayStay = personalNames.filter((name) => PERSONAL[name]?.[1] !== 'goes');

  it('covers every table in the export and the deletion', async () => {
    const person = await server.addPerson(1_000);
    const mark = 'tanda-ekspor-kopi';
    await fill(person, mark);
    await askReal(person, mark);
    const values = [person.account.id, person.email, await participantOf(person)];
    const before = await rowsWith(values);
    expect(Object.keys(before).toSorted()).toEqual([...personalNames, ...NOT_PERSONAL].toSorted());
    // Otherwise this test would prove nothing about a table. The counters hold hashes only.
    expect(namesOf(before)).toEqual(
      personalNames.filter((name) => name !== 'auth.rate_limits').toSorted(),
    );

    const data = await exportOf(person);
    for (const [name, [field]] of Object.entries(PERSONAL)) {
      if (typeof field === 'object') continue;
      const part = data[field];
      const isThere = Array.isArray(part) ? part.length > 0 : Boolean(part);
      expect([name, field, isThere]).toEqual([name, field, true]);
    }
    const texts = JSON.stringify(data);
    for (const [name, lines] of Object.entries(await rowsWith([mark]))) {
      // Whatever the person wrote is in the export, whichever table holds it.
      if (lines.length > 0) expect(typeof PERSONAL[name]?.[0]).toBe('string');
    }
    expect(texts.split(mark).length).toBeGreaterThan(8);

    expect((await person.send('DELETE', '/me/data')).status).toBe(204);
    const after = await rowsWith([...values, mark, Buffer.from(mark).toString('hex')]);
    for (const name of namesOf(after)) expect(mayStay).toContain(name);
    expect(JSON.stringify(after)).not.toContain(mark);
    expect(JSON.stringify(after)).not.toContain(person.email);
  });

  it('puts no question, answer, file or feedback into the log or the audit records', async () => {
    const mark = 'tanda-log-teh';
    const person = await server.addPerson(1_000);
    server.log.length = 0;
    const { feedbackId } = await fill(person, mark);
    // Also in requests that are refused.
    const refused = { rating: 9, text: mark };
    expect((await sendFeedback(person, randomUUID(), refused)).status).toBe(400);
    expect((await sendFeedback(person, feedbackId, { text: `${mark} lagi` })).status).toBe(409);
    await server.admin.json('GET', '/admin/beta/feedback');
    await exportOf(person);
    await person.send('DELETE', '/me/data');
    expect(server.log.length).toBeGreaterThan(10);
    const { rows } = await owner.query('SELECT * FROM audit_events');
    const written = [...server.log, JSON.stringify(rows)].join('\n');
    for (const text of [mark, btoa(mark), feedbackId, person.email]) {
      expect(written).not.toContain(text);
    }
  });

  it('counts only with a consent, which the account shows and which can be withdrawn', async () => {
    const person = await server.addPerson(1_000);
    expect(person.account.statisticsConsent).toBeNull();
    await run(person);
    expect(await exportOf(person)).toMatchObject({ statistics: [], statisticsConsents: [] });

    const account = AccountSchema.parse(await (await agree(person, true)).json());
    expect(account).toEqual(AccountSchema.parse(await person.json('GET', '/me')));
    expect(account.statisticsConsent).toMatchObject({ ...consent, revokedAt: null });
    await run(person);
    await run(person, taskRequest('answer', { isTemporary: true }));
    const { statistics } = await exportOf(person);
    expect(statistics).toMatchObject([{ taskType: 'ask', outcome: 'completed', credits: 4 }]);
    expect(JSON.stringify(statistics)).not.toContain(person.account.id);

    const left = AccountSchema.parse(await (await agree(person, false)).json());
    expect(left.statisticsConsent).toBeNull();
    const data = await exportOf(person);
    expect(data.statistics).toEqual([]);
    expect(data.statisticsConsents).toMatchObject([consent]);
    expect(data.statisticsConsents?.[0]?.revokedAt).not.toBeNull();
    // Nothing else depends on it.
    await run(person);
    const body = { ...consent, granted: true, epoch: randomUUID() };
    const stale = await person.send('PUT', '/consents/usage-statistics', body);
    expect(await refusalOf(stale)).toEqual([409, 'STATE_RESET', undefined]);
  });

  it('gives an administrator totals of groups, and feedback without the person', async () => {
    const { admin } = server;
    const people = await Promise.all(Array.from({ length: 3 }, () => server.addPerson(1_000)));
    const summary = async () =>
      StatisticsSummarySchema.parse(await admin.json('GET', '/admin/beta/statistics'));
    const nextDay = () => owner.query('UPDATE usage_statistics SET day = day - 1');
    for (const [index, person] of people.entries()) {
      await agree(person, true);
      await run(person);
      await nextDay();
      expect((await summary()).rows).toHaveLength(index === 2 ? 1 : 0);
    }
    expect((await summary()).rows).toMatchObject([
      { taskType: 'ask', outcome: 'completed', people: 3, count: 3, credits: 12 },
    ]);

    const [person] = people as [Person];
    const id = randomUUID();
    const first = await sendFeedback(person, id);
    expect(first.status).toBe(201);
    const feedback = FeedbackSchema.parse(await first.json());
    const again = await sendFeedback(person, id);
    expect([again.status, await again.json()]).toEqual([200, feedback]);
    const other = await sendFeedback(person, id, { rating: 1 });
    expect(await refusalOf(other)).toEqual([409, 'INVALID_INPUT', undefined]);
    expect((await exportOf(person)).feedback).toEqual([feedback]);

    const listed = async () =>
      FeedbackListSchema.parse(await admin.json('GET', '/admin/beta/feedback')).feedback;
    const day = feedback.createdAt.slice(0, 10);
    expect(await listed()).toContainEqual({ id, rating: 3, text: 'Cukup jelas', day });
    const { epoch } = person.account;
    const [, stranger] = people as [Person, Person];
    const foreign = { epoch: stranger.account.epoch };
    expect((await stranger.send('DELETE', `/feedback/${id}`, foreign)).status).toBe(404);
    for (let round = 0; round < 2; round += 1) {
      expect((await person.send('DELETE', `/feedback/${id}`, { epoch })).status).toBe(204);
    }
    expect(await listed()).not.toContainEqual(expect.objectContaining({ id }));
  });

  it('answers a sign-in that meets the deletion of its account like one of an unknown account', async () => {
    const { account, email, password } = await server.addPerson();
    const signIn = (address: string) =>
      server.browser().send('POST', '/auth/sign-in', { email: address, password });
    const client = await owner.connect();
    try {
      // The password is still right, but the session has to wait for the end of the deletion.
      await client.query('BEGIN');
      await client.query('DELETE FROM auth."user" WHERE id = $1', [account.id]);
      const answer = signIn(email);
      await expect
        .poll(
          async () =>
            (await owner.query("SELECT FROM pg_stat_activity WHERE wait_event_type = 'Lock'"))
              .rowCount,
        )
        .toBe(1);
      await client.query('COMMIT');
      const [met, unknown] = [await answer, await signIn('nobody@example.test')];
      expect(met.headers.getSetCookie()).toEqual([]);
      const refusal = await refusalOf(met);
      expect(refusal).toEqual([400, 'INVALID_INPUT', undefined]);
      expect(refusal).toEqual(await refusalOf(unknown));
    } finally {
      client.release();
    }
  });

  it('shows people their own feedback, the newest first, also after the access has ended', async () => {
    const [person, stranger] = [await server.addPerson(), await server.addPerson()];
    const listOf = async (one: Person) =>
      OwnFeedbackListSchema.parse(await one.json('GET', '/feedback')).feedback;
    expect(await listOf(person)).toEqual([]);
    const ids = [randomUUID(), randomUUID()] as const;
    for (const id of ids) expect((await sendFeedback(person, id)).status).toBe(201);
    expect((await listOf(person)).map(({ id }) => id)).toEqual(ids.toReversed());
    expect((await exportOf(person)).feedback?.map(({ id }) => id)).toEqual(ids);
    expect(await listOf(stranger)).toEqual([]);
    expect(await listOf(server.admin)).toEqual([]);

    await owner.query(
      "UPDATE accounts SET access_ends_at = now() - interval '1 hour' WHERE id = $1",
      [person.account.id],
    );
    const { epoch } = person.account;
    expect((await person.send('DELETE', `/feedback/${ids[1]}`, { epoch })).status).toBe(204);
    expect((await listOf(person)).map(({ id }) => id)).toEqual([ids[0]]);
  });

  it('keeps the export readable for a page of contract 2.10.0, also after the access has ended', async () => {
    /** As 2.10.0 had it. It must not follow later changes of the contract. */
    const FeedbackOf210 = z.strictObject({
      id: z.uuid(),
      rating: z.int().min(1).max(5),
      text: z.string().trim().max(2_000),
      createdAt: z.iso.datetime(),
    });
    const KEYS_OF_210 = [
      ...['account', 'artifacts', 'consents', 'email', 'feedback', 'files', 'instructions'],
      ...['ledger', 'memoryConsents', 'notes', 'projects', 'runs', 'statistics'],
      'statisticsConsents',
    ];
    const person = await server.addPerson();
    expect((await sendFeedback(person, randomUUID())).status).toBe(201);
    for (const isOver of [false, true]) {
      if (isOver) {
        await owner.query(
          "UPDATE accounts SET access_ends_at = now() - interval '1 hour' WHERE id = $1",
          [person.account.id],
        );
      }
      const old = await person.json<AccountExport>('GET', '/me/data');
      expect(Object.keys(old).sort()).toEqual(KEYS_OF_210);
      expect(z.array(FeedbackOf210).length(1).safeParse(old.feedback).error).toBeUndefined();
      for (const query of [
        'include=',
        'include=something-else',
        `include=${EXPORT_EXPLANATIONS}&include=${EXPORT_EXPLANATIONS}`,
      ]) {
        const refused = await person.send('GET', `/me/data?${query}`);
        expect(await refusalOf(refused), query).toEqual([400, 'INVALID_INPUT', undefined]);
      }
      // A newer page asks for the explanation that the person read.
      const asked = await person.json('GET', `/me/data?include=${EXPORT_EXPLANATIONS}`);
      expect(AccountExportSchema.parse(asked).feedback).toMatchObject([consent]);
    }
  });

  it('says why no more feedback can be sent', async () => {
    const person = await server.addPerson();
    await owner.query(
      `INSERT INTO feedback (owner_id, id, rating, text, consent_version, displayed_locale)
       SELECT $1, gen_random_uuid(), 3, '', 'x', 'id' FROM generate_series(1, 50)`,
      [person.account.id],
    );
    const refused = await sendFeedback(person, randomUUID());
    expect(await refusalOf(refused)).toEqual([409, 'QUOTA_EXCEEDED', 'feedback_full']);
  });

  describe('retention', () => {
    /** As if the time had passed. */
    const endAccess = (person: Person, hoursAgo: number) =>
      owner.query(
        'UPDATE accounts SET access_ends_at = now() - make_interval(hours => $2) WHERE id = $1',
        [person.account.id, hoursAgo],
      );
    const statusOf = async (person: Person): Promise<string> => {
      const { rows } = await owner.query<{ status: string }>(
        'SELECT status FROM accounts WHERE id = $1',
        [person.account.id],
      );
      return rows[0]?.status ?? '';
    };

    it('deletes the content of an account 30 days after its access, and nothing earlier', async () => {
      const [late, early] = [await server.addPerson(1_000), await server.addPerson(1_000)];
      const mark = 'tanda-simpan-susu';
      await fill(late, mark);
      await fill(early, 'tanda-lain');
      const values = [late.account.id, late.email, await participantOf(late), mark];
      server.log.length = 0;
      await endAccess(early, HOURS - 1);
      await endAccess(late, HOURS);
      await expect.poll(() => statusOf(late)).toBe('deleted');
      for (const name of namesOf(await rowsWith(values))) expect(mayStay).toContain(name);
      expect(await refusalOf(await late.send('GET', '/me'))).toEqual([
        401,
        'NOT_SIGNED_IN',
        undefined,
      ]);
      const deletions = server.log.filter((line) => line.includes('access.content_deleted'));
      expect(deletions).toHaveLength(1);
      expect(deletions[0]).not.toContain(late.account.id);
      // The other one can still read, export and delete.
      expect(await statusOf(early)).toBe('active');
      expect((await exportOf(early)).notes).toHaveLength(1);
      expect((await early.json<Library>('GET', '/library')).files).toHaveLength(1);
    });

    it('takes back all of a deletion that was interrupted, and does it again', async () => {
      const person = await server.addPerson(1_000);
      await fill(person, 'tanda-putus');
      server.log.length = 0;
      server.breakNextCommit('delete_own_sign_in', 'before');
      await endAccess(person, HOURS);
      await expect
        .poll(() => server.log.some((line) => line.includes('maintenance.failed')))
        .toBe(true);
      await expect.poll(() => statusOf(person)).toBe('deleted');
      const { rows } = await owner.query(
        "SELECT action FROM audit_events WHERE actor_id = $1 AND action LIKE 'account.%'",
        [person.account.id],
      );
      expect(rows).toEqual([{ action: 'account.expired' }]);
    });

    it('goes on with the others if one account cannot be deleted', async () => {
      const [stuck, other] = [await server.addPerson(), await server.addPerson()];
      const blocker = await owner.connect();
      await blocker.query('BEGIN');
      await blocker.query(
        `CREATE FUNCTION keep() RETURNS trigger LANGUAGE plpgsql AS
           $$ BEGIN RAISE EXCEPTION 'kept'; END $$`,
      );
      await blocker.query(
        `CREATE TRIGGER keep BEFORE UPDATE ON accounts FOR EACH ROW
         WHEN (OLD.id = '${stuck.account.id}' AND NEW.status = 'deleted') EXECUTE FUNCTION keep()`,
      );
      await blocker.query('COMMIT');
      blocker.release();
      try {
        await endAccess(stuck, HOURS + 1);
        await endAccess(other, HOURS);
        await expect.poll(() => statusOf(other)).toBe('deleted');
        expect(await statusOf(stuck)).toBe('active');
      } finally {
        await owner.query('DROP TRIGGER keep ON accounts');
        await owner.query('DROP FUNCTION keep');
      }
      await expect.poll(() => statusOf(stuck)).toBe('deleted');
    });

    it('does everything that is due before the first request after a start', async () => {
      const quiet = await createTestServer({ maintenanceMs: 3_600_000 });
      const pool = createPool({ url: quiet.cluster.ownerUrl, maxConnections: 1 });
      try {
        const [due, active] = [await quiet.addPerson(1_000), await quiet.addPerson(1_000)];
        for (const person of [due, active]) {
          await agree(person, true);
          await run(person);
          await run(person);
        }
        const today = "(now() AT TIME ZONE 'UTC')::date";
        await pool.query(
          `UPDATE usage_statistics SET day = ${today} - ${BETA_LIMITS.statisticDays + 1}
           WHERE ctid IN (SELECT min(ctid) FROM usage_statistics GROUP BY participant_id)`,
        );
        await pool.query("UPDATE request_ids SET reserved_at = now() - interval '25 hours'");
        await pool.query(
          'UPDATE accounts SET access_ends_at = now() - make_interval(hours => $2) WHERE id = $1',
          [due.account.id, HOURS],
        );
        await quiet.restart();
        const { rows } = await pool.query(
          `SELECT (SELECT status FROM accounts WHERE id = $1) AS status,
             (SELECT count(*)::int FROM usage_statistics) AS statistics,
             (SELECT count(*)::int FROM request_ids) AS ids`,
          [due.account.id],
        );
        expect(rows).toEqual([{ status: 'deleted', statistics: 1, ids: 0 }]);
        expect((await exportOf(active)).statistics).toHaveLength(1);
      } finally {
        await pool.end();
        await quiet.stop();
      }
    });
  });
});
