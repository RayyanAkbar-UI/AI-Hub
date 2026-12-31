import {
  AccountExportSchema,
  StatisticsSummarySchema,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createTestServer,
  start,
  taskRequest,
  type Person,
  type TestServer,
} from '../../apps/api/test/support.ts';
import { canRunPostgres } from '../../packages/storage/test/cluster.ts';
import type { Pool } from '../../packages/storage/src/index.ts';
import { openAsOwner } from './ledger-audit.ts';
import { allowing, createRealServer, eventsOf, type RealServer } from './real-server.ts';

/* What the server keeps about a person, for how long, and who can change it (P6-05). */

const consent = { consentVersion: 'privacy-1', displayedLocale: 'id' };
const agree = (person: Pick<Person, 'send' | 'account'>, granted: boolean) =>
  person.send('PUT', '/consents/usage-statistics', {
    ...consent,
    granted,
    epoch: person.account.epoch,
  });

describe.skipIf(!canRunPostgres)('Phase 6, the real server', { timeout: 180_000 }, () => {
  let server: RealServer | undefined;
  afterEach(async () => {
    await server?.stop();
    server = undefined;
  });

  it('stores no question of any kind of task, and nothing of a person after the deletion', async () => {
    server = await createRealServer();
    const { owner } = server;
    const person = await server.addPerson(5_000);
    const mark = 'tanda-soal-7319';
    const B = 'mock-model-b';
    const studio = (capability: 'image_output' | 'video_output' | 'audio_out') =>
      allowing('studio', capability);
    const tasks: Record<string, Partial<TaskRequest>> = {
      ask: allowing('ask', 'text'),
      review: { ...allowing('ask', 'text'), reviewModelId: B },
      compare: { ...allowing('compare', 'text'), additionalModelIds: [B] },
      council: { ...allowing('council', 'text'), additionalModelIds: [B] },
      create: allowing('create', 'tools'),
      research: allowing('research', 'search'),
      agent: allowing('agent', 'computer'),
      code: allowing('code', 'code'),
      image: studio('image_output'),
      temporary: { ...allowing('ask', 'text'), isTemporary: true },
    };
    expect((await agree(person, true)).status).toBe(200);
    const done: string[] = [];
    const refused: Record<string, string> = {};
    for (const [name, changes] of Object.entries(tasks)) {
      const request = taskRequest(`Bantu saya dengan ${mark}`, changes);
      const job = await start(person, request).catch((error: unknown) => {
        refused[name] = String(error);
        return undefined;
      });
      if (!job) continue;
      if (name === 'agent') {
        const id = job.id;
        const from = server;
        const asked = async () =>
          (await eventsOf(from, id)).find(({ kind }) => kind === 'tool.approval_required');
        await expect.poll(asked, { timeout: 30_000 }).toBeDefined();
        const event = await asked();
        if (event?.kind !== 'tool.approval_required') throw new Error('Nobody was asked');
        await person.send('POST', `/runs/${id}/decision`, {
          toolCallId: event.payload.toolCallId,
          decision: 'approve',
        });
      }
      await person.events(job.id);
      done.push(name);
    }
    expect(refused).toEqual({});
    expect(done).toHaveLength(Object.keys(tasks).length);
    const withMark = (await server.dump()).split('\n').filter((line) => line.includes(mark));
    expect(withMark.map((line) => line.slice(0, 200))).toEqual([]);
    expect(server.output.join('')).not.toContain(mark);

    const { statistics = [] } = AccountExportSchema.parse(await person.json('GET', '/me/data'));
    // Every task but the temporary one.
    expect(statistics).toHaveLength(done.length - 1);
    const numbers = new Set(statistics.map(({ participantId }) => participantId));
    expect(numbers.size).toBe(1);

    // What the explanation of the feedback says is in the export, if the page asks for it.
    const words = 'Tulisan masukan 5521';
    const id = randomUUID();
    const sent = { id, rating: 4, text: words, ...consent, epoch: person.account.epoch };
    expect((await person.send('POST', '/feedback', sent)).status).toBe(201);
    const { epoch: _epoch, ...kept } = sent;
    const full = await person.json('GET', '/me/data?include=feedback-explanation');
    expect(AccountExportSchema.parse(full).feedback).toMatchObject([kept]);
    const plain = AccountExportSchema.parse(await person.json('GET', '/me/data')).feedback;
    expect(Object.keys(plain?.[0] ?? {}).toSorted()).toEqual(['createdAt', 'id', 'rating', 'text']);

    // The database itself says which tables lead to an account, so none can be forgotten.
    const { rows: links } = await owner.query<{ name: string; column: string }>(
      `SELECT c.conrelid::regclass::text AS name, a.attname AS column
       FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
       WHERE c.contype = 'f' AND c.confrelid IN ('accounts'::regclass, 'auth."user"'::regclass)`,
    );
    expect(links.length).toBeGreaterThan(15);
    expect((await person.send('DELETE', '/me/data')).status).toBe(204);
    const left: string[] = [];
    for (const { name, column } of links) {
      const { rowCount } = await owner.query(`SELECT FROM ${name} WHERE "${column}" = $1`, [
        person.account.id,
      ]);
      if (rowCount) left.push(name);
    }
    expect([...new Set(left)].toSorted()).toEqual([
      'allowances',
      'audit_events',
      'consents',
      'invites',
      'ledger_entries',
      'reservations',
    ]);
    const after = await server.dump();
    for (const value of [person.email, words, ...numbers]) expect(after).not.toContain(value);
  });
});

describe.skipIf(!canRunPostgres)('Phase 6, time and rights', { timeout: 180_000 }, () => {
  let server: TestServer;
  let owner: Pool;
  const open = async () => {
    server = await createTestServer({ maintenanceMs: 40 });
    owner = openAsOwner(server.cluster.ownerUrl);
  };
  afterEach(async () => {
    await owner.end();
    await server.stop();
  });

  it('keeps what it promises on each of 65 days', async () => {
    await open();
    const { admin } = server;
    const person = await server.addPerson(100);
    const later = await server.addPerson(100);
    for (const one of [person, admin]) {
      expect((await agree(one, true)).status).toBe(200);
      const { id } = await start(one, taskRequest('answer'));
      await one.events(id);
    }
    const project = { id: randomUUID(), title: 'Kopi', epoch: person.account.epoch };
    await person.json('POST', '/projects', project);
    const read = async () => {
      const { rows } = await owner.query<{ status: string; own: number; admins: number }>(
        `SELECT status,
           (SELECT count(*)::int FROM projects WHERE owner_id = $1) AS own,
           (SELECT count(*)::int FROM usage_statistics s JOIN statistics_participants p
              ON p.id = s.participant_id WHERE p.owner_id = $2) AS admins
         FROM accounts WHERE id = $1`,
        [person.account.id, admin.account.id],
      );
      return rows[0];
    };
    const changes: Record<number, unknown> = {};
    let last = '';
    for (let day = 0; day <= 65; day += 1) {
      if (day > 0) {
        await owner.query("UPDATE accounts SET access_ends_at = access_ends_at - interval '1 day'");
        await owner.query('UPDATE usage_statistics SET day = day - 1');
        // The regular work begins again after 40 ms, and needs a moment itself.
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      const epoch = person.account.epoch;
      const adds = await person.send('POST', '/projects', { ...project, epoch });
      const reads = await person.send('GET', '/me/data');
      const now = { ...(await read()), adds: adds.status, reads: reads.status };
      if (JSON.stringify(now) !== last) changes[day] = now;
      last = JSON.stringify(now);
    }
    expect(changes).toEqual({
      0: { status: 'active', own: 1, admins: 1, adds: 200, reads: 200 },
      30: { status: 'active', own: 1, admins: 1, adds: 403, reads: 200 },
      60: { status: 'deleted', own: 0, admins: 1, adds: 401, reads: 401 },
      61: { status: 'deleted', own: 0, admins: 0, adds: 401, reads: 401 },
    });
    expect((await later.send('GET', '/me')).status).toBe(401);
    expect((await admin.send('GET', '/me')).status).toBe(200);
  });

  it('gives the two roles of the server no right that nobody has thought of', async () => {
    await open();
    const { rows } = await owner.query<{ right: string }>(
      `SELECT DISTINCT grantee || ' ' || privilege_type || ' ' || table_name || '.' || column_name
         AS right
       FROM information_schema.column_privileges
       WHERE grantee IN ('aihub_app', 'aihub_auth', 'PUBLIC') AND privilege_type = 'UPDATE'
         AND table_schema = 'public' ORDER BY 1`,
    );
    const rights = rows.map(({ right }) => right);
    const about = (name: RegExp) => rights.filter((right) => name.test(right));
    expect(about(/budget_periods|service_state|reservations|reconcil|budget_alerts/)).toEqual([
      'aihub_app UPDATE budget_periods.reserved',
      'aihub_app UPDATE budget_periods.settled',
      // Real money (ADR-027). Nobody gets a right to an approval, a price or an entry.
      'aihub_app UPDATE real_reservations.reported_amount',
      'aihub_app UPDATE real_reservations.sent_at',
      'aihub_app UPDATE real_reservations.settled_amount',
      'aihub_app UPDATE real_reservations.status',
      'aihub_app UPDATE real_reservations.updated_at',
      'aihub_app UPDATE reservations.settled_amount',
      'aihub_app UPDATE reservations.status',
      'aihub_app UPDATE reservations.updated_at',
      'aihub_app UPDATE service_state.changed_at',
      'aihub_app UPDATE service_state.pause_reason',
    ]);
    expect(about(/ (real_(?!reservations)|runs)/)).toEqual([
      'aihub_app UPDATE real_totals.calls',
      'aihub_app UPDATE real_totals.reserved',
      'aihub_app UPDATE real_totals.settled',
      'aihub_app UPDATE runs.cancel_requested',
      'aihub_app UPDATE runs.content_deleted_at',
      'aihub_app UPDATE runs.context_revoked',
      'aihub_app UPDATE runs.dispatched_at',
      'aihub_app UPDATE runs.error_code',
      'aihub_app UPDATE runs.finished_at',
      'aihub_app UPDATE runs.pause_expired',
      'aihub_app UPDATE runs.payload_hash',
      'aihub_app UPDATE runs.result_refs',
      'aihub_app UPDATE runs.status',
      'aihub_app UPDATE runs.updated_at',
    ]);
    expect(about(/accounts|invites|allowances/)).toEqual([
      'aihub_app UPDATE accounts.deleted_at',
      'aihub_app UPDATE accounts.epoch',
      'aihub_app UPDATE accounts.memory_revision',
      'aihub_app UPDATE accounts.status',
      'aihub_app UPDATE allowances.reserved',
      'aihub_app UPDATE allowances.settled',
      'aihub_auth UPDATE allowances.granted',
      'aihub_auth UPDATE invites.used_at',
      'aihub_auth UPDATE invites.used_by',
    ]);
    expect(about(/ledger|audit|statistic|feedback|PUBLIC/).toSorted()).toEqual([
      'aihub_app UPDATE statistics_consents.revoked_at',
    ]);
    // Functions with the rights of the owner: fixed search path, and never for everybody.
    const { rows: loose } = await owner.query<{ name: string }>(
      `SELECT proname AS name FROM pg_proc WHERE pronamespace = 'public'::regnamespace
       AND prosecdef AND (proconfig IS NULL OR has_function_privilege('public', oid, 'EXECUTE'))`,
    );
    expect(loose).toEqual([]);
    for (const role of ['aihub_app', 'aihub_auth']) {
      const { rows: facts } = await owner.query<Record<string, boolean>>(
        `SELECT rolsuper, rolcreatedb, rolcreaterole, rolbypassrls,
           has_schema_privilege($1, 'public', 'CREATE') AS creates FROM pg_roles WHERE rolname = $1`,
        [role],
      );
      expect(Object.values(facts[0] ?? {})).toEqual([false, false, false, false, false]);
    }
  });

  it('gives an administrator nothing about a group of two, also over days and new consents', async () => {
    await open();
    const { admin } = server;
    const people = await Promise.all(Array.from({ length: 4 }, () => server.addPerson(100)));
    const runAll = async (some: readonly Person[]) => {
      for (const person of some) {
        const { id } = await start(person, taskRequest('answer'));
        await person.events(id);
      }
      await owner.query('UPDATE usage_statistics SET day = day - 1');
    };
    const rowsNow = async () =>
      StatisticsSummarySchema.parse(await admin.json('GET', '/admin/beta/statistics')).rows;
    for (const person of people) await agree(person, true);
    const [one, two, three] = people as [Person, Person, Person];
    // Many tasks and days of two people never make a third one.
    for (let day = 0; day < 3; day += 1) await runAll([one, two]);
    expect(await rowsNow()).toEqual([]);
    // Neither does the same person under a new number, nor an administrator who joins.
    await agree(two, false);
    await agree(two, true);
    await runAll([two]);
    await agree(admin, true);
    await runAll([admin]);
    expect(await rowsNow()).toEqual([]);
    await runAll([three]);
    expect(await rowsNow()).toMatchObject([{ people: 3, count: 5 }]);
    await agree(three, false);
    expect(await rowsNow()).toEqual([]);
    const ids: Uuid[] = people.map(({ account }) => account.id);
    expect(ids).toHaveLength(4);
  });
});
