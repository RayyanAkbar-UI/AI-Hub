import type { Job, Library, Uuid } from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestServer,
  start,
  taskRequest,
  type Person,
  type TestServer,
} from '../../apps/api/test/support.ts';
import { createPool, type Pool } from '../../packages/storage/src/index.ts';
import { canRunPostgres } from '../../packages/storage/test/cluster.ts';
import { openAsOwner } from './ledger-audit.ts';

/**
 * G2-5: a second person asks for the data of the first one on every route, once with the check of
 * the server and once without it (P2-04). Then only the row security of the database is left.
 */
describe.skipIf(!canRunPostgres)('the data of another person', { timeout: 60_000 }, () => {
  let server: TestServer;
  let owner: Pool;
  let first: Person;
  let second: Person;
  let run: Job;
  let waiting: Job;
  let estimateId: Uuid;
  /** What the first person keeps on the server. */
  let kept: Record<'project' | 'note' | 'file' | 'artifact' | 'instruction' | 'feedback', Uuid>;
  /** A finished run of a temporary chat that still has its text. */
  let temporary: Job;
  const temporaryRequestId = randomUUID();
  /** The one that the first person has used. */
  let inviteId: Uuid;

  beforeAll(async () => {
    server = await createTestServer();
    owner = openAsOwner(server.cluster.ownerUrl);
    first = await server.addPerson(100);
    second = await server.addPerson(77);
    run = await start(first, taskRequest('answer rahasia-orang-pertama-5150'));
    await first.events(run.id);
    waiting = await start(first, taskRequest('wait rahasia-orang-pertama-5150'));
    temporary = await start(
      first,
      taskRequest('answer rahasia-orang-pertama-5150', {
        isTemporary: true,
        clientRequestId: temporaryRequestId,
      }),
    );
    await first.events(temporary.id);
    const { rows } = await owner.query<{ id: Uuid }>('SELECT id FROM invites WHERE used_by = $1', [
      first.account.id,
    ]);
    inviteId = rows[0]?.id ?? '';
    const { epoch } = first.account;
    const request = taskRequest('answer');
    kept = await keepSomething(first);
    ({ estimateId } = await first.json<{ estimateId: Uuid }>('POST', '/estimates', {
      request,
      epoch,
    }));
  }, 60_000);
  afterAll(async () => {
    await owner.end();
    await server.stop();
  });

  /** A project with a note, an uploaded and a created file, and feedback. All hold the planted text. */
  const keepSomething = async (person: Person): Promise<typeof kept> => {
    const { epoch } = person.account;
    const [project, note, file] = [randomUUID(), randomUUID(), randomUUID()] as const;
    const instruction: Uuid = randomUUID();
    const feedback: Uuid = randomUUID();
    const planted = 'rahasia-orang-pertama-5150';
    await person.json('PUT', '/consents/project-memory', {
      granted: true,
      consentVersion: 'test-1',
      displayedLocale: 'id',
      memoryRevision: 0,
      epoch,
    });
    const consent = { consentVersion: 'test-1', displayedLocale: 'id', epoch };
    await person.json('PUT', '/consents/usage-statistics', { ...consent, granted: true });
    await person.json('POST', '/feedback', { ...consent, id: feedback, rating: 1, text: planted });
    await person.json('POST', '/projects', { id: project, title: planted, epoch });
    const memoryRevision = 1;
    await person.json('PUT', `/projects/${project}/notes/${note}`, {
      text: planted,
      memoryRevision,
      epoch,
    });
    await person.json('PUT', `/instructions/${instruction}`, {
      title: planted,
      text: planted,
      isDefault: true,
      memoryRevision,
      epoch,
    });
    await person.json('POST', `/projects/${project}/files`, {
      id: file,
      name: `${planted}.txt`,
      contentBase64: btoa(planted),
      memoryRevision,
      epoch,
    });
    const { id } = await start(person, taskRequest(`file ${planted}`));
    await person.events(id);
    const { artifacts } = await person.json<Library>('GET', '/library');
    return { project, note, file, instruction, feedback, artifact: artifacts[0]?.id ?? '' };
  };

  /** Every route of the server that needs a person, called for the data of the first one. */
  const attempts = (): readonly (readonly [method: string, path: string, body?: unknown])[] => {
    const request = taskRequest('answer');
    const { epoch } = first.account;
    const own = second.account.epoch;
    const { project, note, file, artifact, instruction, feedback } = kept;
    const text = { text: 'x', memoryRevision: 1 };
    const manner = { title: 'x', text: 'x', isDefault: true, memoryRevision: 1 };
    const upload = { id: randomUUID(), name: 'x.txt', contentBase64: 'eA==', memoryRevision: 1 };
    const suggestion = { preference: 'economy', mode: 'mock', taskType: 'ask', maxOutputTokens: 1 };
    const consent = { granted: false, consentVersion: 'test-1', displayedLocale: 'id' };
    const opinion = { consentVersion: 'test-1', displayedLocale: 'id', rating: 5, text: 'x' };
    // Each one with the epoch of the first person, and where it names an item also with the own one.
    const changes = [epoch, own].flatMap((tried) => [
      ['DELETE', `/projects/${project}`, { epoch: tried }] as const,
      ['PUT', `/projects/${project}/notes/${note}`, { ...text, epoch: tried }] as const,
      ['DELETE', `/projects/${project}/notes/${note}`, { epoch: tried }] as const,
      ['POST', `/projects/${project}/files`, { ...upload, epoch: tried }] as const,
      ['DELETE', `/files/${file}`, { epoch: tried }] as const,
      ['DELETE', `/artifacts/${artifact}`, { epoch: tried }] as const,
      ['PUT', `/instructions/${instruction}`, { ...manner, epoch: tried }] as const,
      ['DELETE', `/instructions/${instruction}`, { epoch: tried }] as const,
      ['DELETE', `/feedback/${feedback}`, { epoch: tried }] as const,
    ]);
    return [
      ['GET', '/library'],
      ['GET', `/files/${file}/download`],
      ['GET', `/artifacts/${artifact}/download`],
      ['GET', `/artifacts/${artifact}/preview`],
      ['POST', '/projects', { id: project, title: 'x', epoch }],
      ['PUT', '/consents/project-memory', { ...consent, memoryRevision: 1, epoch }],
      ['PUT', '/consents/usage-statistics', { ...consent, epoch }],
      ['GET', '/feedback'],
      ['POST', '/feedback', { ...opinion, id: feedback, epoch }],
      ...changes,
      ['GET', '/me'],
      ['GET', '/me/data'],
      ['GET', '/models'],
      ['POST', '/models/suggestion', { ...suggestion }],
      ['GET', '/credits'],
      ['POST', '/estimates', { request, epoch }],
      ['POST', '/runs', { request, estimateId, epoch }],
      ['POST', '/runs', { request, estimateId, epoch: second.account.epoch }],
      ...[epoch, own].map((tried) => {
        const body = { clientRequestId: temporaryRequestId, kind: 'normal', epoch: tried };
        return ['POST', '/requests', body] as const;
      }),
      ['GET', `/runs/${run.id}`],
      ['GET', `/runs/${run.id}/events`],
      ['GET', `/runs/${waiting.id}`],
      ['GET', `/runs/${waiting.id}/events`],
      ['POST', `/runs/${waiting.id}/cancel`],
      ['POST', `/runs/${waiting.id}/pause`],
      ['POST', `/runs/${waiting.id}/resume`],
      ['POST', `/runs/${waiting.id}/decision`, { toolCallId: randomUUID(), decision: 'approve' }],
      ['GET', `/runs/${temporary.id}/events`],
      ['DELETE', `/runs/${temporary.id}/content`],
      ['GET', '/admin/beta/statistics'],
      ['GET', '/admin/beta/feedback'],
      ['GET', '/admin/beta/budget'],
      ['POST', '/admin/beta/stop'],
      ['GET', '/admin/beta/held'],
      ['POST', `/admin/beta/held/${run.reservationId}/settle`, { usedCredits: 1 }],
      ['GET', '/admin/beta/invites'],
      ['POST', `/admin/beta/invites/${inviteId}/revoke`],
      ['POST', '/admin/beta/pause', { isPaused: true }],
      ['POST', '/admin/beta/invites', { credits: 1, expiresAt: new Date().toISOString() }],
    ];
  };

  /** What must never reach the second person. */
  const secrets = (): readonly string[] => [
    'rahasia-orang-pertama-5150',
    first.account.id,
    first.account.epoch,
    first.email,
    run.id,
    waiting.id,
    temporary.id,
    estimateId,
    ...Object.values(kept),
    btoa('rahasia-orang-pertama-5150'),
  ];
  const rowsOfFirst = async (): Promise<string> => {
    const tables = [
      'accounts',
      'allowances',
      'estimates',
      'runs',
      'run_events',
      'reservations',
      'request_ids',
    ];
    const library = [
      'projects',
      'notes',
      'instructions',
      'files',
      'artifacts',
      'deleted_items',
      'memory_consents',
      'statistics_consents',
      'feedback',
    ];
    const found = await Promise.all(
      [...tables, ...library, 'ledger_entries', 'consents'].map((table) => {
        const column = table === 'accounts' ? 'id' : 'owner_id';
        return owner.query(`SELECT * FROM ${table} WHERE ${column} = $1 ORDER BY 1, 2`, [
          first.account.id,
        ]);
      }),
    );
    return JSON.stringify(found.map(({ rows }) => rows as unknown));
  };

  const expectNothingLeaks = async (): Promise<void> => {
    const before = await rowsOfFirst();
    for (const [method, path, body] of attempts()) {
      const response = await second.send(method, path, body);
      const text = await response.text();
      for (const secret of secrets()) {
        // An address that the second person already knows is not an answer.
        expect(text, `${method} ${path}`).not.toContain(secret);
      }
      const isOwnData = [
        '/me',
        '/me/data',
        '/models',
        '/models/suggestion',
        '/credits',
        '/library',
      ].includes(path);
      const isOwnList = method === 'GET' && path === '/feedback';
      // As for an ID that nobody uses.
      const isOwnId =
        path === '/requests' &&
        (body as { epoch?: Uuid } | undefined)?.epoch === second.account.epoch;
      expect(response.ok, `${method} ${path}: ${response.status}`).toBe(
        isOwnData || isOwnList || isOwnId,
      );
    }
    expect(await rowsOfFirst()).toBe(before);
  };

  it('is asked for on every route that the server has', () => {
    const source = readFileSync(new URL('../../apps/api/src/app.ts', import.meta.url), 'utf8');
    const routes = [...source.matchAll(/routes\.(\w+)\(\s*'([^']+)'/g)].map(
      ([, method = '', path = '']) => `${method.toUpperCase()} ${path}`,
    );
    const asked = attempts().map(
      ([method, path]) =>
        `${method} ${path.replace(/\/notes\/[0-9a-f-]{36}/, '/notes/:noteId').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, ':id')}`,
    );
    const own = [
      'POST /auth/invite/redeem',
      'POST /auth/sign-in',
      'POST /auth/sign-out',
      // Deletes only the account of the caller, so it comes last, in a test of its own.
      'DELETE /me/data',
    ];
    expect(new Set([...asked, ...own])).toEqual(new Set(routes));
  });

  it('is refused by the server', expectNothingLeaks);

  describe('without the check of the server', () => {
    let restore: () => void;
    let changed = 0;
    beforeAll(async () => {
      const pool = createPool({ url: server.cluster.ownerUrl, maxConnections: 1 });
      const client = await pool.connect();
      const prototype = Object.getPrototypeOf(client) as { query: (...input: never[]) => unknown };
      client.release();
      await pool.end();
      const original = prototype.query;
      prototype.query = function (this: unknown, ...input: never[]) {
        const [sql, ...rest] = input as unknown as [unknown, ...never[]];
        if (typeof sql !== 'string') return original.apply(this, input);
        // Every comparison with the owner is always true now.
        const open = sql.replaceAll(/(?:\w+\.)?owner_id = (\$\d)/g, '$1::uuid IS NOT NULL');
        if (open !== sql) changed += 1;
        return original.apply(this, [open as never, ...rest]);
      };
      restore = () => {
        prototype.query = original;
      };
    }, 60_000);
    afterAll(() => restore());

    it('is refused by the database', async () => {
      // The audit itself asks by owner, so it has to see the same rows with and without the patch.
      const ask = `SELECT id FROM runs WHERE owner_id IN ('${first.account.id}') ORDER BY id`;
      const { rows } = await owner.query(ask);
      expect(rows).toHaveLength(4);
      const before = await rowsOfFirst();
      changed = 0;
      for (const [method, path, body] of attempts()) {
        const response = await second.send(method, path, body);
        const text = await response.text();
        for (const secret of secrets()) expect(text, `${method} ${path}`).not.toContain(secret);
        if (/^\/(runs|projects|files|artifacts|instructions)/.test(path))
          expect(response.status, `${method} ${path}`).not.toBe(200);
      }
      expect(changed).toBeGreaterThan(5);
      expect((await owner.query(ask)).rows).toEqual(rows);
      expect(await rowsOfFirst()).toBe(before);
      expect(await first.json<Job>('GET', `/runs/${waiting.id}`)).toMatchObject({
        status: 'running',
        cancelRequested: false,
      });
    });

    it('would be shown without the row security, so the test above proves something', async () => {
      const tables = ['runs', 'run_events', 'reservations'];
      for (const table of tables)
        await owner.query(`ALTER TABLE ${table} DISABLE ROW LEVEL SECURITY`);
      try {
        const answer = await second.send('GET', `/runs/${run.id}`);
        expect(answer.status).toBe(200);
        expect(await answer.text()).toContain(run.id);
        const events = await second.send('GET', `/runs/${run.id}/events`);
        expect(await events.text()).toContain('rahasia-orang-pertama-5150');
      } finally {
        for (const table of tables) {
          await owner.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
        }
      }
      expect((await second.send('GET', `/runs/${run.id}`)).status).toBe(404);
    });
  });

  it('stays when the second person deletes their own account', async () => {
    const before = await rowsOfFirst();
    expect((await second.send('DELETE', '/me/data')).status).toBe(204);
    expect(await rowsOfFirst()).toBe(before);
    expect((await second.send('GET', '/me')).status).toBe(401);
    expect(await first.json<Job>('GET', `/runs/${run.id}`)).toMatchObject({ status: 'completed' });
  });
});
