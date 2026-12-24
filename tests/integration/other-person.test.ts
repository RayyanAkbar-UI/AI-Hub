import type { Job, Uuid } from '@ai-hub/contracts';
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

  beforeAll(async () => {
    server = await createTestServer();
    owner = openAsOwner(server.cluster.ownerUrl);
    first = await server.addPerson(100);
    second = await server.addPerson(77);
    run = await start(first, taskRequest('answer rahasia-orang-pertama-5150'));
    await first.events(run.id);
    waiting = await start(first, taskRequest('wait rahasia-orang-pertama-5150'));
    const { epoch } = first.account;
    const request = taskRequest('answer');
    ({ estimateId } = await first.json<{ estimateId: Uuid }>('POST', '/estimates', {
      request,
      epoch,
    }));
  }, 60_000);
  afterAll(async () => {
    await owner.end();
    await server.stop();
  });

  /** Every route of the server that needs a person, called for the data of the first one. */
  const attempts = (): readonly (readonly [method: string, path: string, body?: unknown])[] => {
    const request = taskRequest('answer');
    const { epoch } = first.account;
    return [
      ['GET', '/me'],
      ['GET', '/me/data'],
      ['GET', '/models'],
      ['GET', '/credits'],
      ['POST', '/estimates', { request, epoch }],
      ['POST', '/runs', { request, estimateId, epoch }],
      ['POST', '/runs', { request, estimateId, epoch: second.account.epoch }],
      ['GET', `/runs/${run.id}`],
      ['GET', `/runs/${run.id}/events`],
      ['GET', `/runs/${waiting.id}`],
      ['GET', `/runs/${waiting.id}/events`],
      ['POST', `/runs/${waiting.id}/cancel`],
      ['POST', `/runs/${waiting.id}/decision`, { toolCallId: randomUUID(), decision: 'approve' }],
      ['GET', '/admin/beta/spend'],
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
    estimateId,
  ];
  const rowsOfFirst = async (): Promise<string> => {
    const tables = ['accounts', 'allowances', 'estimates', 'runs', 'run_events', 'reservations'];
    const found = await Promise.all(
      [...tables, 'ledger_entries', 'consents'].map((table) => {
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
      const isOwnData = ['/me', '/me/data', '/models', '/credits'].includes(path);
      expect(response.ok, `${method} ${path}: ${response.status}`).toBe(isOwnData);
    }
    expect(await rowsOfFirst()).toBe(before);
  };

  it('is asked for on every route that the server has', () => {
    const source = readFileSync(new URL('../../apps/api/src/app.ts', import.meta.url), 'utf8');
    const routes = [...source.matchAll(/routes\.(\w+)\(\s*'([^']+)'/g)].map(
      ([, method = '', path = '']) => `${method.toUpperCase()} ${path}`,
    );
    const asked = attempts().map(
      ([method, path]) => `${method} ${path.replace(/\/runs\/[0-9a-f-]{36}/, '/runs/:id')}`,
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
      expect(rows).toHaveLength(2);
      changed = 0;
      for (const [method, path, body] of attempts()) {
        const response = await second.send(method, path, body);
        const text = await response.text();
        for (const secret of secrets()) expect(text, `${method} ${path}`).not.toContain(secret);
        if (path.startsWith('/runs')) expect(response.status, `${method} ${path}`).not.toBe(200);
      }
      expect(changed).toBeGreaterThan(5);
      expect((await owner.query(ask)).rows).toEqual(rows);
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
