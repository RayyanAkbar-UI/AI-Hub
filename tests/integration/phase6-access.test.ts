import { ErrorSchema, type Uuid } from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, start, taskRequest } from '../../apps/api/test/support.ts';
import { canRunPostgres } from '../../packages/storage/test/cluster.ts';
import {
  allowing,
  createRealServer,
  eventsOf,
  type RealPerson,
  type RealServer,
} from './real-server.ts';

/* Every address of the server, tried by everybody who should not get through (P6-05). */

/** Read from the server itself, so a new address without an attack fails the first test. */
const ADDRESSES = [
  ...readFileSync(join(import.meta.dirname, '../../apps/api/src/app.ts'), 'utf8').matchAll(
    /routes\.(get|post|put|patch|delete)\(\s*'([^']+)'/g,
  ),
].map(([, method = '', path = '']) => `${method.toUpperCase()} ${path}`);

const ask = allowing('ask', 'text');
const MARK = 'rahasia-ibu-4482';
interface Belongings {
  readonly run: Uuid;
  readonly project: Uuid;
  readonly note: Uuid;
  readonly file: Uuid;
  /** A file that a task has created. */
  readonly artifact: Uuid;
  readonly instruction: Uuid;
  readonly feedback: Uuid;
}

describe.skipIf(!canRunPostgres)('every address of the server', { timeout: 120_000 }, () => {
  let server: RealServer;
  let victim: RealPerson;
  let own: Belongings;
  let heldId: Uuid;

  const send = async (
    person: Pick<RealPerson, 'send'>,
    method: string,
    path: string,
    body = {},
  ) => {
    await server.owner.query('DELETE FROM auth.rate_limits');
    return person.send(method, path, method === 'GET' ? undefined : body);
  };
  const consent = { consentVersion: 'v-1', displayedLocale: 'id' };

  const fill = async (person: RealPerson): Promise<Belongings> => {
    const { epoch } = person.account;
    const ids = {
      project: randomUUID(),
      note: randomUUID(),
      file: randomUUID(),
      instruction: randomUUID(),
      feedback: randomUUID(),
    };
    const change = async (method: string, path: string, body: object) => {
      const answer = await send(person, method, path, { ...body, epoch });
      if (!answer.ok) throw new Error(`${method} ${path} ${await answer.text()}`);
      return (await answer.json()) as { memoryRevision: number };
    };
    let { memoryRevision } = await person.json<{ memoryRevision: number }>('GET', '/library');
    const next = async (method: string, path: string, body: object) => {
      ({ memoryRevision } = await change(method, path, { ...body, memoryRevision }));
    };
    await next('PUT', '/consents/project-memory', { ...consent, granted: true });
    await change('POST', '/projects', { id: ids.project, title: MARK });
    await next('PUT', `/projects/${ids.project}/notes/${ids.note}`, { text: MARK });
    await next('POST', `/projects/${ids.project}/files`, {
      id: ids.file,
      name: 'catatan.txt',
      contentBase64: Buffer.from(MARK).toString('base64'),
    });
    await next('PUT', `/instructions/${ids.instruction}`, {
      title: MARK,
      text: MARK,
      isDefault: false,
    });
    await change('POST', '/feedback', { id: ids.feedback, rating: 1, text: MARK, ...consent });
    const run = await start(person, taskRequest('Halo', ask));
    await person.events(run.id);
    const created = await start(person, taskRequest('Buat dokumen', allowing('create', 'tools')));
    await person.events(created.id);
    const { rows } = await server.owner.query<{ id: Uuid }>(
      'SELECT id FROM artifacts WHERE owner_id = $1 AND run_id = $2',
      [person.account.id, created.id],
    );
    const artifact = rows[0]?.id;
    if (!artifact) throw new Error('The task has created no file');
    return { ...ids, run: run.id, artifact };
  };

  /** The address with the things of the victim in it, and a body that would be correct. */
  const attack = async (person: RealPerson, address: string) => {
    const [method = '', pattern = ''] = address.split(' ');
    const [, kind = ''] = pattern.split('/');
    const target = {
      projects: own.project,
      files: own.file,
      artifacts: own.artifact,
      instructions: own.instruction,
      feedback: own.feedback,
      runs: own.run,
      admin: heldId,
    }[kind];
    const path = pattern.replace(':id', target ?? '').replace(':noteId', own.note);
    const { epoch } = person.account;
    const { rows } = await server.owner.query<{ memory_revision: number }>(
      'SELECT memory_revision::int FROM accounts WHERE id = $1',
      [person.account.id],
    );
    const memoryRevision = rows[0]?.memory_revision ?? 0;
    const request = taskRequest('Halo', ask);
    const bodies: Record<string, object> = {
      'POST /models/suggestion': {
        preference: 'auto',
        mode: 'mock',
        taskType: 'ask',
        maxOutputTokens: 100,
      },
      'POST /estimates': { request, epoch },
      'POST /runs': { request, estimateId: randomUUID(), epoch },
      'POST /requests': { clientRequestId: randomUUID(), kind: 'normal', epoch },
      'POST /runs/:id/decision': { toolCallId: randomUUID(), decision: 'approve' },
      'POST /projects': { id: randomUUID(), title: 'x', epoch },
      'PUT /projects/:id/notes/:noteId': { text: 'x', memoryRevision, epoch },
      'POST /projects/:id/files': {
        id: randomUUID(),
        name: 'x.txt',
        contentBase64: 'eA==',
        memoryRevision,
        epoch,
      },
      'PUT /instructions/:id': { title: 'x', text: 'x', isDefault: true, memoryRevision, epoch },
      'PUT /consents/project-memory': { ...consent, granted: true, memoryRevision, epoch },
      'PUT /consents/usage-statistics': { ...consent, granted: true, epoch },
      'POST /feedback': { id: randomUUID(), rating: 5, text: 'x', ...consent, epoch },
      'POST /admin/beta/pause': { isPaused: true },
      'POST /admin/beta/held/:id/settle': { usedCredits: 0 },
      'POST /admin/beta/invites': {
        credits: 1,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    };
    const body = bodies[address] ?? (method === 'DELETE' ? { epoch } : {});
    const answer = await send(person, method, path, body);
    return { status: answer.status, text: await answer.text() };
  };
  /** Everything stored but the sessions, whose time of use changes, and the counted attempts. */
  const stored = async (only?: readonly string[]): Promise<string[]> =>
    (await server.dump())
      .split('\n')
      .filter((line) => !/^auth\.(sessions?|rate_limits) /.test(line))
      .filter((line) => !only || only.some((id) => line.includes(id)))
      .toSorted();

  beforeAll(async () => {
    server = await createRealServer();
    victim = await server.addPerson();
    own = await fill(victim);
    heldId = randomUUID();
  }, 60_000);
  afterAll(() => server.stop());

  const signedOutToo = ['POST /auth/invite/redeem', 'POST /auth/sign-in', 'POST /auth/sign-out'];
  const others = ADDRESSES.filter((address) => !signedOutToo.includes(address));

  it('are all known here', () => {
    expect(ADDRESSES).toHaveLength(47);
    expect(new Set(ADDRESSES).size).toBe(ADDRESSES.length);
  });

  // Without this, a refusal below could also mean that the thing does not exist.
  it('open every thing of a person to that person', async () => {
    const wrong: string[] = [];
    for (const address of others.filter((one) => /^GET .*:id/.test(one))) {
      const { status } = await attack(victim, address);
      if (status !== 200) wrong.push(`${address}: ${status}`);
    }
    expect(wrong).toEqual([]);
  });

  it.each(['nobody', 'a revoked person', 'a deleted person', 'an invented session'])(
    'answer %s with NOT_SIGNED_IN and change nothing',
    async (who) => {
      const person = await server.addPerson();
      const { cookie } = person;
      if (who === 'nobody') person.cookie = '';
      if (who === 'an invented session') {
        const from = cookie.indexOf('=') + 1;
        const without = (at: number) =>
          cookie.slice(0, at) + (cookie[at] === 'Z' ? 'Y' : 'Z') + cookie.slice(at + 1);
        // One wrong character anywhere is enough, but in the end, which may hold unused bits.
        const wrong = Array.from({ length: 70 }, (_, index) => without(from + index));
        for (const changed of [...wrong, cookie.split('.')[0] ?? '', `${cookie}x`]) {
          const { status } = await fetch(`${server.origin}/api/v1/me`, {
            headers: { cookie: changed },
          });
          expect(status, `${changed} for ${cookie}`).toBe(401);
        }
        person.cookie = without(from);
      }
      if (who === 'a deleted person') await send(person, 'DELETE', '/me/data');
      if (who === 'a revoked person') {
        const { rows } = await server.owner.query<{ id: Uuid }>(
          'SELECT id FROM invites WHERE used_by = $1',
          [person.account.id],
        );
        const path = `/admin/beta/invites/${rows[0]?.id ?? ''}/revoke`;
        expect((await send(server.admin, 'POST', path)).status).toBe(200);
      }
      if (who.startsWith('a ')) person.cookie = cookie;
      const before = await stored();
      const wrong: string[] = [];
      for (const address of others) {
        const { status, text } = await attack(person, address);
        if (status !== 401 || !text.includes('NOT_SIGNED_IN')) {
          wrong.push(`${address}: ${status} ${text.slice(0, 100)}`);
        }
      }
      expect(wrong).toEqual([]);
      expect(await stored()).toEqual(before);
    },
  );

  it('give nothing of a person to another tester or to the administrator', async () => {
    // Each of these rows names its owner.
    const ids = [victim.account.id];
    const before = await stored(ids);
    expect(before.length).toBeGreaterThan(10);
    const tester = await server.addPerson();
    const wrong: string[] = [];
    for (const person of [tester, server.admin]) {
      for (const address of others) {
        if (address === 'DELETE /me/data') continue;
        const { status, text } = await attack(person, address);
        const isAdmin = person === server.admin;
        // The administrator reads feedback, without its author.
        const mayRead = isAdmin && address === 'GET /admin/beta/feedback';
        if (text.includes(MARK) && !mayRead) wrong.push(`${address}: shows the text`);
        if (mayRead && text.includes(victim.account.id)) wrong.push(`${address}: shows the author`);
        // An ID of instructions belongs to one person only, so the same one can exist twice.
        if (/ \/(runs|files|artifacts|projects|instructions|feedback)\/:id/.test(address)) {
          const isAdded = status === 200 && address.endsWith('/instructions/:id');
          if (status < 400 && !isAdded) wrong.push(`${address}: ${status}`);
        }
        if (!isAdmin && address.includes('/admin/') && status !== 403) {
          wrong.push(`${address}: ${status}`);
        }
        if (status >= 500) wrong.push(`${address}: ${status} ${text}`);
      }
      if (person === server.admin)
        await send(person, 'POST', '/admin/beta/pause', { isPaused: false });
    }
    expect(wrong).toEqual([]);
    expect(await stored(ids)).toEqual(before);
  });

  it('let an ended access read, export, stop and delete, and nothing else', async () => {
    const person = await server.addPerson();
    const theirs = await fill(person);
    const kept = own;
    own = theirs;
    try {
      await server.owner.query('UPDATE accounts SET access_ends_at = now() WHERE id = $1', [
        person.account.id,
      ]);
      const before = await stored();
      const allowed: string[] = [];
      for (const address of others.filter((one) => !one.startsWith('DELETE'))) {
        const { status, text } = await attack(person, address);
        if (status < 400) allowed.push(address);
        else if (address.includes('/admin/')) expect(status, address).toBe(403);
        else if (/resume|decision/.test(address)) expect(status, address).toBe(409);
        else {
          const error = ErrorSchema.parse(JSON.parse(text));
          expect([address, error.details], address).toEqual([address, { reason: 'access_ended' }]);
        }
      }
      expect(allowed.toSorted()).toEqual([
        'GET /artifacts/:id/download',
        'GET /artifacts/:id/preview',
        'GET /credits',
        'GET /feedback',
        'GET /files/:id/download',
        'GET /library',
        'GET /me',
        'GET /me/data',
        'GET /models',
        'GET /runs/:id',
        'GET /runs/:id/events',
        'POST /runs/:id/cancel',
      ]);
      expect(await stored()).toEqual(before);
      for (const address of ['DELETE /feedback/:id', 'DELETE /projects/:id/notes/:noteId']) {
        expect((await attack(person, address)).status, address).toBeLessThan(300);
      }
      for (const address of [
        'DELETE /files/:id',
        'DELETE /artifacts/:id',
        'DELETE /instructions/:id',
      ]) {
        expect((await attack(person, address)).status, address).toBeLessThan(300);
      }
      expect((await attack(person, 'DELETE /projects/:id')).status).toBeLessThan(300);
      expect((await attack(person, 'DELETE /me/data')).status).toBe(204);
    } finally {
      own = kept;
    }
  });

  it('send nothing for an approval that arrives after the access has ended', async () => {
    const person = await server.addPerson();
    const job = await start(person, taskRequest('Isi formulir', allowing('agent', 'computer')));
    const asked = async () =>
      (await eventsOf(server, job.id)).find(({ kind }) => kind === 'tool.approval_required');
    await expect.poll(asked, { timeout: 30_000 }).toBeDefined();
    const event = await asked();
    if (event?.kind !== 'tool.approval_required') throw new Error('Nobody was asked');
    await server.owner.query('UPDATE accounts SET access_ends_at = now() WHERE id = $1', [
      person.account.id,
    ]);
    const decision = { toolCallId: event.payload.toolCallId, decision: 'approve' };
    const answer = await person.send('POST', `/runs/${job.id}/decision`, decision);
    expect(ErrorSchema.parse(await answer.json()).details).toEqual({ reason: 'access_ended' });
    // The next look of the maintenance ends the task.
    await expect
      .poll(async () => (await eventsOf(server, job.id)).at(-1)?.kind, { timeout: 40_000 })
      .toBe('run.cancelled');
    const kinds = (await eventsOf(server, job.id)).filter(({ seq }) => seq > event.seq);
    expect(kinds.filter(({ kind }) => /tool|artifact/.test(kind))).toEqual([]);
  });

  it('cannot be reached around the check with another spelling or method', async () => {
    const paths = ['/me', '/me/data', '/library', '/admin/beta/budget', '/admin/beta/invites'];
    const wrong: string[] = [];
    for (const path of paths) {
      const spellings = [
        `${path}/`,
        `/${path}`,
        `${path}?x=1`,
        `/x/%2e%2e${path}`,
        path.toUpperCase(),
      ];
      for (const spelling of [path, ...spellings]) {
        for (const method of ['GET', 'HEAD', 'OPTIONS', 'PATCH', 'PUT']) {
          const answer = await fetch(`${server.origin}/api/v1${spelling}`, {
            method,
            headers: { origin: server.origin, 'x-http-method-override': 'GET' },
          });
          const type = answer.headers.get('content-type') ?? '';
          if (answer.ok) wrong.push(`${method} ${spelling} ${answer.status} ${type}`);
          if (answer.headers.has('access-control-allow-origin')) wrong.push(`${path} opened`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('refuse a page of another website, also with the session of the person', async () => {
    const before = await stored();
    for (const headers of [
      { origin: 'https://example.com' },
      { origin: 'null' },
      { 'sec-fetch-site': 'cross-site', origin: 'http://localhost:1' },
    ] as Record<string, string>[]) {
      for (const [method, path] of [
        ['GET', '/me/data'],
        ['DELETE', '/me/data'],
        ['POST', '/admin/beta/stop'],
      ] as const) {
        const person = path.startsWith('/admin') ? server.admin : victim;
        expect((await person.send(method, path, undefined, headers)).status).toBe(403);
      }
    }
    expect(await stored()).toEqual(before);
  });

  // The limit that P4-01 left open: two browsers, one ID, two kinds.
  it('give one request ID to one kind, when two browsers send both at once', async () => {
    const person = await server.addPerson(2_000);
    const second = new Browser(() => ({ origin: server.origin, stop: async () => undefined }));
    const { email, password } = person;
    expect((await send(second, 'POST', '/auth/sign-in', { email, password })).status).toBe(200);
    expect(second.cookie).not.toBe(person.cookie);
    const { epoch } = person.account;
    const winners: Record<string, number> = { normal: 0, temporary: 0 };
    for (let round = 0; round < 40; round += 1) {
      const clientRequestId = randomUUID();
      const reserve = (one: Browser, kind: string) =>
        one.send('POST', '/requests', { clientRequestId, kind, epoch });
      const calls = [reserve(person, 'normal'), reserve(second, 'temporary')];
      const answers = await Promise.all(round % 2 ? calls : calls.toReversed());
      const [one, other] = round % 2 ? answers : answers.toReversed();
      expect([one?.status, other?.status].toSorted()).toEqual([204, 409]);
      const winner = one?.status === 204 ? 'normal' : 'temporary';
      winners[winner] = (winners[winner] ?? 0) + 1;
      const lost = one?.status === 204 ? other : one;
      expect(ErrorSchema.parse(await lost?.json()).details).toEqual({ reason: 'request_changed' });
      if (round < 5) {
        // The browser that lost cannot start its question with the ID either.
        const question = (kind: string) =>
          taskRequest('Halo', {
            ...ask,
            clientRequestId,
            ...(kind === 'temporary' && { isTemporary: true }),
          });
        const both = Object.assign(second, { account: person.account, email, password });
        const loser = winner === 'normal' ? 'temporary' : 'normal';
        await expect(start(both, question(loser))).rejects.toThrow('request_changed');
        const job = await start(person, question(winner));
        expect((await person.events(job.id)).at(-1)?.kind).toBe('run.completed');
      }
      await server.owner.query('DELETE FROM auth.rate_limits');
    }
    expect((winners.normal ?? 0) + (winners.temporary ?? 0)).toBe(40);
  });
});
