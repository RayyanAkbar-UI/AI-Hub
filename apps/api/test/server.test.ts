import {
  AccountExportSchema,
  AccountSchema,
  BetaSpendSchema,
  CreditStatementSchema,
  ErrorSchema,
  EstimateSchema,
  JobSchema,
  ModelListSchema,
  RunEventSchema,
  type CreditStatement,
  type ErrorCode,
  type Estimate,
  type Job,
  type Uuid,
} from '@ai-hub/contracts';
import { canRunPostgres } from '@ai-hub/storage/test-cluster';
import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestServer,
  redeemBody,
  start,
  taskRequest,
  type Browser,
  type Person,
  type Script,
  type TestServer,
} from './support.ts';

const refusalOf = async (response: Response): Promise<[number, ErrorCode]> => {
  const { code } = ErrorSchema.parse(await response.json());
  return [response.status, code];
};
const originOf = async (browser: Browser): Promise<string> =>
  new URL((await browser.send('GET', '/me')).url).origin;

const NOT_SIGNED_IN = [401, 'NOT_SIGNED_IN'];
const WRONG_SIGN_IN = [400, 'INVALID_INPUT'];
const PAUSED = [503, 'RUNS_PAUSED'];
const NOT_FOUND = [404, 'INVALID_INPUT'];

describe.skipIf(!canRunPostgres)('local server', () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await createTestServer();
  }, 60_000);
  afterAll(() => server.stop());

  const credits = async (person: Person): Promise<CreditStatement> =>
    CreditStatementSchema.parse(await person.json('GET', '/credits'));
  const finished = async (person: Person, runId: Uuid): Promise<Job> => {
    await person.events(runId);
    return JobSchema.parse(await person.json('GET', `/runs/${runId}`));
  };
  const runScript = async (person: Person, script: Script): Promise<Job> =>
    finished(person, (await start(person, taskRequest(script))).id);

  describe('requests from elsewhere', () => {
    it('are refused if a change has no origin or a foreign one', async () => {
      const browser = server.browser();
      for (const origin of [
        'https://example.com',
        'http://127.0.0.1:9',
        // The web demo is another page, and so is this server under its other name.
        'http://127.0.0.1:4173',
        browser.origin.replace('127.0.0.1', 'localhost'),
        'null',
      ]) {
        const response = await browser.send('POST', '/auth/sign-in', {}, { origin });
        expect(await refusalOf(response)).toEqual([403, 'FORBIDDEN']);
        expect(response.headers.get('access-control-allow-origin')).toBeNull();
      }
      const response = await fetch(`${await originOf(browser)}/api/v1/auth/sign-out`, {
        method: 'POST',
      });
      expect(response.status).toBe(403);
    });

    it('are refused if a name of another website leads here', async () => {
      const { port } = new URL(await originOf(server.browser()));
      const status = await new Promise((resolve, reject) => {
        httpRequest(
          { host: '127.0.0.1', port, path: '/api/v1/me', headers: { host: 'rebind.example.com' } },
          (response) => {
            response.resume();
            resolve(response.statusCode);
          },
        )
          .on('error', reject)
          .end();
      });
      expect(status).toBe(403);
    });

    it('get no permission from a browser that asks first', async () => {
      const response = await server.browser().send('OPTIONS', '/runs', undefined, {
        origin: 'http://127.0.0.1:4173',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      });
      expect(await refusalOf(response)).toEqual([403, 'FORBIDDEN']);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
    });

    it('are refused if they are too large or not JSON', async () => {
      const browser = server.browser();
      const { hostname, port } = new URL(await originOf(browser));
      const status = await new Promise((resolve, reject) => {
        // Announces the size and sends nothing. The answer must not wait for the body.
        const request = httpRequest({
          hostname,
          port,
          method: 'POST',
          path: '/api/v1/auth/sign-in',
          headers: {
            origin: browser.origin,
            'content-type': 'application/json',
            'content-length': 300_000,
          },
        });
        request.on('error', reject).on('response', (response) => {
          resolve(response.statusCode);
          request.destroy();
        });
        request.flushHeaders();
      });
      expect(status).toBe(400);
      const text = await browser.send('POST', '/auth/sign-in', '{', {
        'content-type': 'text/plain',
      });
      expect(await refusalOf(text)).toEqual([400, 'INVALID_INPUT']);
      expect(await refusalOf(await browser.send('POST', '/auth/sign-in', '{'))).toEqual([
        400,
        'INVALID_INPUT',
      ]);
    });
  });

  describe('sign-in', () => {
    it('creates one account for two people with the same invite', async () => {
      const { invite } = await server.invite(30);
      const responses = await Promise.all(
        [1, 2, 3].map(() =>
          server.browser().send('POST', '/auth/invite/redeem', redeemBody(invite)),
        ),
      );
      expect(responses.map(({ status }) => status).sort()).toEqual([200, 400, 400]);
    });

    it('sets a cookie that scripts and other websites cannot use', async () => {
      const person = await server.addPerson();
      const response = await server.browser().send('POST', '/auth/sign-in', person);
      expect(response.status).toBe(400);
      const { email, password } = person;
      const signedIn = await server.browser().send('POST', '/auth/sign-in', { email, password });
      expect(AccountSchema.parse(await signedIn.json())).toEqual(person.account);
      const [cookie, ...others] = signedIn.headers.getSetCookie();
      expect(others).toEqual([]);
      expect(cookie).toMatch(/; HttpOnly/i);
      expect(cookie).toMatch(/; SameSite=Strict/i);
    });

    it('answers alike for a wrong password and an unknown address', async () => {
      const { email } = await server.addPerson();
      const password = 'wrong password 1';
      const attempt = (address: string) =>
        server.browser().send('POST', '/auth/sign-in', { email: address, password });
      expect(await refusalOf(await attempt(email))).toEqual(WRONG_SIGN_IN);
      expect(await refusalOf(await attempt('nobody@example.test'))).toEqual(WRONG_SIGN_IN);
    });

    it('stores nothing about an address that cannot have an account', async () => {
      const attempt = (email: string) =>
        server.browser().send('POST', '/auth/sign-in', { email, password: 'wrong password 1' });
      const counters = await server.countAttempts();
      expect(await refusalOf(await attempt('person@example.com'))).toEqual(WRONG_SIGN_IN);
      // The one counter for everybody still counts it.
      expect(await server.countAttempts()).toEqual({ ...counters, total: counters.total + 1 });
      expect(await refusalOf(await attempt('Somebody@Example.TEST'))).toEqual(WRONG_SIGN_IN);
      expect(await server.countAttempts()).toEqual({
        subjects: counters.subjects + 1,
        total: counters.total + 3,
      });
    });

    it('ends the session on the server as well', async () => {
      const person = await server.addPerson();
      const { cookie } = person;
      expect((await person.send('POST', '/auth/sign-out')).status).toBe(204);
      person.cookie = cookie;
      expect(await refusalOf(await person.send('GET', '/me'))).toEqual(NOT_SIGNED_IN);
    });

    it('refuses a cookie that was changed', async () => {
      const person = await server.addPerson();
      person.cookie = person.cookie.replace(/=(.)/, (_, first) => `=${first === 'a' ? 'b' : 'a'}`);
      expect(await refusalOf(await person.send('GET', '/me'))).toEqual(NOT_SIGNED_IN);
    });

    it('accepts only addresses that cannot exist', async () => {
      const { invite } = await server.invite();
      const response = await server.browser().send('POST', '/auth/invite/redeem', {
        ...redeemBody(invite),
        email: 'person@example.com',
      });
      expect(await refusalOf(response)).toEqual([400, 'INVALID_INPUT']);
    });

    it.each(['/auth/sign-up/email', '/auth/list-sessions', '/auth/reset-password'])(
      'does not offer %s of the sign-in library',
      async (path) => {
        expect(await refusalOf(await server.browser().send('POST', path, {}))).toEqual(NOT_FOUND);
      },
    );
  });

  describe('runs', () => {
    it('charge what was used and release the rest', async () => {
      const person = await server.addPerson(100);
      const request = taskRequest('answer me');
      const { epoch } = person.account;
      const estimate = EstimateSchema.parse(
        await person.json('POST', '/estimates', { request, epoch }),
      );
      expect(estimate).toMatchObject({ epoch, warnings: ['simulated'] });
      const body = { request, estimateId: estimate.estimateId, epoch };
      const job = JobSchema.parse(await person.json('POST', '/runs', body));
      const events = await person.events(job.id);
      for (const event of events) RunEventSchema.parse(event);
      expect(events.map(({ kind, seq }) => [seq, kind])).toEqual([
        [1, 'run.started'],
        [2, 'text.delta'],
        [3, 'usage.reported'],
        [4, 'run.completed'],
      ]);
      expect((await person.events(job.id, 2)).map(({ seq }) => seq)).toEqual([3, 4]);
      expect(await person.events(job.id, 4)).toEqual([]);

      const done = await finished(person, job.id);
      expect(done.status).toBe('completed');
      expect(done.resultRefs).toHaveLength(1);
      const { balance, entries } = await credits(person);
      expect(balance).toEqual({ granted: 100, reserved: 0, settled: 4, available: 96 });
      expect(entries.map(({ type, amount }) => [type, amount])).toEqual([
        ['release', 6],
        ['settle', 4],
        ['reserve', 10],
        ['grant', 100],
      ]);
    });

    it('start once for 30 equal requests at the same time', async () => {
      const person = await server.addPerson(100);
      const request = taskRequest('answer me');
      const { epoch } = person.account;
      const { estimateId } = await person.json<Estimate>('POST', '/estimates', { request, epoch });
      const jobs = await Promise.all(
        Array.from({ length: 30 }, () =>
          person.json<Job>('POST', '/runs', { request, estimateId, epoch }),
        ),
      );
      expect(new Set(jobs.map(({ id }) => id)).size).toBe(1);
      await finished(person, jobs[0]?.id ?? '');
      expect(server.executor.started.filter((id) => id === jobs[0]?.id)).toHaveLength(1);
      expect((await credits(person)).balance.settled).toBe(4);

      const changed = { ...request, prompt: 'answer something else' };
      const response = await person.send('POST', '/runs', { request: changed, estimateId, epoch });
      expect(await refusalOf(response)).toEqual([409, 'INVALID_INPUT']);
    });

    it('never exceed the credits of a person with 30 different requests', async () => {
      const person = await server.addPerson(45);
      const { epoch } = person.account;
      const bodies = await Promise.all(
        Array.from({ length: 30 }, async () => {
          const request = taskRequest('wait');
          const { estimateId } = await person.json<Estimate>('POST', '/estimates', {
            request,
            epoch,
          });
          return { request, estimateId, epoch };
        }),
      );
      const responses = await Promise.all(bodies.map((body) => person.send('POST', '/runs', body)));
      expect(responses.filter(({ status }) => status === 201)).toHaveLength(4);
      expect(responses.filter(({ status }) => status === 402)).toHaveLength(26);
      expect((await credits(person)).balance).toMatchObject({ reserved: 40, available: 5 });
    });

    it('stop without a charge, and stopping again changes nothing', async () => {
      const person = await server.addPerson(100);
      const { id } = await start(person, taskRequest('wait'));
      const stops = await Promise.all(
        [1, 2].map(() => person.json<Job>('POST', `/runs/${id}/cancel`)),
      );
      expect(stops.map(({ status }) => status)).toEqual(['cancelled', 'cancelled']);
      expect((await person.json<Job>('POST', `/runs/${id}/cancel`)).status).toBe('cancelled');
      expect((await person.events(id)).at(-1)).toMatchObject({
        kind: 'run.cancelled',
        payload: { reason: 'user' },
      });
      expect((await credits(person)).balance).toMatchObject({ reserved: 0, settled: 0 });
    });

    it('that complete while they are stopped are charged once', async () => {
      const person = await server.addPerson(100);
      const { id } = await start(person, taskRequest('late-answer'));
      // Stopped before its work began, it would have nothing to complete.
      await expect.poll(() => server.executor.started).toContain(id);
      const job = await person.json<Job>('POST', `/runs/${id}/cancel`);
      expect(job).toMatchObject({ status: 'completed', cancelRequested: true });
      expect((await credits(person)).balance).toMatchObject({ reserved: 0, settled: 4 });
    });

    it('that ignore the stop end anyway, and their credits stay reserved', async () => {
      const person = await server.addPerson(100);
      const { id } = await start(person, taskRequest('ignore-stop'));
      // Stopped before its work began, it would have used nothing, and nothing would stay reserved.
      await expect.poll(() => server.executor.started).toContain(id);
      expect((await person.json<Job>('POST', `/runs/${id}/cancel`)).status).toBe('cancelled');
      expect((await credits(person)).balance).toMatchObject({ reserved: 10, settled: 0 });
      const before = await person.events(id);
      server.executor.releaseAll();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(await person.events(id)).toEqual(before);
      expect((await credits(person)).balance).toMatchObject({ reserved: 10, settled: 0 });
    });

    const expectOneEnd = async (person: Person, id: Uuid, reserved: number) => {
      const kinds = (await person.events(id)).map(({ kind }) => kind);
      expect(kinds.filter((kind) => /^run\.(completed|failed|cancelled)$/.test(kind))).toEqual([
        kinds.at(-1),
      ]);
      expect((await credits(person)).balance).toMatchObject({ reserved });
    };
    const cleanups = (id: Uuid) => server.executor.cleaned.filter((cleaned) => cleaned === id);

    it.each([
      ['answer', 0],
      ['crash', 10],
      ['refuse', 0],
      ['wait', 0],
      ['bad-event', 10],
    ] as const)('let the executor clean up once after "%s"', async (script, reserved) => {
      const person = await server.addPerson(100);
      const { id } = await runScript(person, script);
      await expect.poll(() => cleanups(id)).toEqual([id]);
      // The others have ended by themselves before that.
      if (script === 'wait' || script === 'bad-event') {
        expect(server.executor.abortedFirst).toContain(id);
      }
      await expectOneEnd(person, id, reserved);
    });

    it('let the executor clean up if an event cannot be stored', async () => {
      const person = await server.addPerson(100);
      server.breakNextCommit('text.delta', 'before');
      const { id, status } = await runScript(person, 'answer');
      expect(status).toBe('failed');
      await expect.poll(() => cleanups(id)).toEqual([id]);
      await expectOneEnd(person, id, 10);
    });

    it.each(['cancel', 'timeout'] as const)(
      'do not wait after a %s for an executor that is stuck, and let it clean up later',
      async (cause) => {
        const person = await server.addPerson(100);
        const { id } = await start(person, taskRequest('ignore-stop'));
        await expect.poll(() => server.executor.started).toContain(id);
        if (cause === 'cancel') await person.json('POST', `/runs/${id}/cancel`);
        await expectOneEnd(person, id, 10);
        expect(cleanups(id)).toEqual([]);
        const before = await person.events(id);
        server.executor.releaseAll();
        await expect.poll(() => cleanups(id)).toEqual([id]);
        expect(await person.events(id)).toEqual(before);
        await expectOneEnd(person, id, 10);
      },
    );

    it('end although the cleanup is stuck', async () => {
      const person = await server.addPerson(100);
      const { id, status } = await runScript(person, 'slow-cleanup');
      expect(status).toBe('failed');
      expect(cleanups(id)).toEqual([]);
      await expectOneEnd(person, id, 10);
      server.executor.releaseAll();
      await expect.poll(() => cleanups(id)).toEqual([id]);
      await expectOneEnd(person, id, 10);
    });

    it('that take too long are stopped', async () => {
      const person = await server.addPerson(100);
      expect(await runScript(person, 'wait')).toMatchObject({
        status: 'failed',
        error: { code: 'PROVIDER_TIMEOUT' },
      });
      expect((await credits(person)).balance).toMatchObject({ reserved: 0 });
    });

    it.each([
      ['refuse', 'PROVIDER_FAILED', 0],
      ['crash', 'UNKNOWN_USAGE', 10],
      ['bad-event', 'UNKNOWN_USAGE', 10],
      ['no-usage', 'UNKNOWN_USAGE', 10],
    ] as const)('that end with "%s" are not charged', async (script, code, reserved) => {
      const person = await server.addPerson(100);
      const job = await runScript(person, script);
      expect(job).toMatchObject({ status: 'failed', error: { code } });
      expect((await credits(person)).balance).toMatchObject({ settled: 0, reserved });
    });

    it.each([
      ['crash', ['PROVIDER_FAILED']],
      ['bad-event', ['PROVIDER_INVALID_RESPONSE']],
      ['ignore-stop', ['PROVIDER_TIMEOUT']],
      ['no-usage', []],
      ['refuse', []],
    ] as const)('that end with "%s" keep the first cause in the log', async (script, causes) => {
      const person = await server.addPerson(100);
      const { id, error } = await runScript(person, script);
      server.executor.releaseAll();
      if (script !== 'refuse') expect(error?.code).toBe('UNKNOWN_USAGE');
      const logged = server.log
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter(({ runId, event }) => runId === id && event === 'run.usage_unknown');
      expect(logged.map(({ code }) => code)).toEqual(causes);
    });

    it.each(['live', 'local'] as const)(
      'are refused in %s mode and leave no trace',
      async (mode) => {
        const person = await server.addPerson(100);
        const { epoch } = person.account;
        const mock = taskRequest('answer');
        const { estimateId } = await person.json<Estimate>('POST', '/estimates', {
          request: mock,
          epoch,
        });
        for (const maxCharge of [
          { kind: 'real', currency: 'IDR', amountMicroIdr: 1 },
          { kind: 'simulated', simulatedCredits: 100 },
        ]) {
          const request = { ...mock, mode, maxCharge };
          for (const [path, body] of [
            ['/estimates', { request, epoch }],
            ['/runs', { request, estimateId, epoch }],
          ] as const) {
            const response = await person.send('POST', path, body);
            expect([path, ...(await refusalOf(response))]).toEqual([path, 403, 'MODE_DISABLED']);
          }
        }
        const real = { ...mock, maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: 1 } };
        const response = await person.send('POST', '/estimates', { request: real, epoch });
        expect(await refusalOf(response)).toEqual([400, 'INVALID_INPUT']);
        expect(await server.count('estimates', person)).toBe(1);
        expect(await server.count('runs', person)).toBe(0);
        expect(await server.count('reservations', person)).toBe(0);
        expect((await credits(person)).entries).toHaveLength(1);
      },
    );

    it('refuse the wrong epoch, ceiling and estimate', async () => {
      const person = await server.addPerson(100);
      const { epoch } = person.account;
      const ask = async (body: unknown) => refusalOf(await person.send('POST', '/estimates', body));
      const request = taskRequest('answer');
      expect(await ask({ request, epoch: randomUUID() })).toEqual([409, 'STATE_RESET']);
      expect(await ask({ request: { ...request, prompt: '' }, epoch })).toEqual([
        400,
        'INVALID_INPUT',
      ]);
      const maxCharge = { kind: 'simulated', simulatedCredits: 9 } as never;
      expect(await ask({ request: { ...request, maxCharge }, epoch })).toEqual([
        402,
        'QUOTA_EXCEEDED',
      ]);
      const response = await person.send('POST', '/runs', {
        request,
        estimateId: randomUUID(),
        epoch,
      });
      expect(await refusalOf(response)).toEqual([400, 'INVALID_INPUT']);
    });
  });

  describe('other people', () => {
    /** Every route under /api/v1. The test below fails if the server gets one that is missing. */
    const routes: readonly [
      method: string,
      path: string,
      kind: 'open' | 'own' | 'run' | 'item' | 'admin',
    ][] = [
      ['POST', '/auth/invite/redeem', 'open'],
      ['POST', '/auth/sign-in', 'open'],
      ['POST', '/auth/sign-out', 'open'],
      ['GET', '/me', 'own'],
      ['GET', '/me/data', 'own'],
      ['DELETE', '/me/data', 'own'],
      ['GET', '/models', 'own'],
      ['POST', '/models/suggestion', 'own'],
      ['GET', '/credits', 'own'],
      ['POST', '/estimates', 'own'],
      ['POST', '/runs', 'own'],
      // `temporary.test.ts` has the test between two people.
      ['GET', '/requests/:id', 'own'],
      ['GET', '/runs/:id', 'run'],
      ['GET', '/runs/:id/events', 'run'],
      ['POST', '/runs/:id/cancel', 'run'],
      ['POST', '/runs/:id/pause', 'run'],
      ['POST', '/runs/:id/resume', 'run'],
      ['POST', '/runs/:id/decision', 'run'],
      ['DELETE', '/runs/:id/content', 'run'],
      // `library.test.ts` has the tests between two people for these.
      ['GET', '/library', 'own'],
      ['POST', '/projects', 'own'],
      ['DELETE', '/projects/:id', 'item'],
      ['PUT', '/projects/:id/notes/:noteId', 'item'],
      ['DELETE', '/projects/:id/notes/:noteId', 'item'],
      ['POST', '/projects/:id/files', 'item'],
      ['DELETE', '/files/:id', 'item'],
      ['GET', '/files/:id/download', 'item'],
      ['DELETE', '/artifacts/:id', 'item'],
      ['PUT', '/instructions/:id', 'item'],
      ['DELETE', '/instructions/:id', 'item'],
      ['GET', '/artifacts/:id/download', 'item'],
      ['GET', '/artifacts/:id/preview', 'item'],
      ['PUT', '/consents/project-memory', 'own'],
      ['GET', '/admin/beta/spend', 'admin'],
      ['POST', '/admin/beta/pause', 'admin'],
      ['POST', '/admin/beta/invites', 'admin'],
    ];
    const send = (browser: Browser, method: string, path: string, id: Uuid = randomUUID()) =>
      browser.send(
        method,
        path.replace(':id', id),
        method === 'POST'
          ? path.endsWith('/decision')
            ? { toolCallId: randomUUID(), decision: 'approve' }
            : {}
          : undefined,
      );

    it('are covered on every route', async () => {
      const { createApp } = await import('../src/app.ts');
      const app = createApp({ hosts: [] } as never);
      const found = app.routes
        .filter(({ method }) => method !== 'ALL')
        .map(({ method, path }) => `${method} ${path}`);
      expect(found.sort()).toEqual(
        routes.map(([method, path]) => `${method} /api/v1${path}`).sort(),
      );
    });

    it('need to sign in', async () => {
      for (const [method, path, kind] of routes) {
        if (kind === 'open') continue;
        const response = await send(server.browser(), method, path);
        expect([path, ...(await refusalOf(response))]).toEqual([path, ...NOT_SIGNED_IN]);
      }
    });

    it('cannot see or stop a run, and learn nothing about it', async () => {
      const [victim, attacker] = [await server.addPerson(), await server.addPerson()];
      const { id } = await start(victim, taskRequest('wait'));
      for (const [method, path, kind] of routes) {
        if (kind !== 'run') continue;
        const foreign = await send(attacker, method, path, id);
        const missing = await send(attacker, method, path);
        expect([path, ...(await refusalOf(foreign))]).toEqual([path, ...NOT_FOUND]);
        expect(await refusalOf(missing)).toEqual(NOT_FOUND);
      }
      expect((await victim.json<Job>('GET', `/runs/${id}`)).cancelRequested).toBe(false);
    });

    it('cannot start a run with an estimate or see credits and data of somebody else', async () => {
      const [victim, attacker] = [await server.addPerson(7), await server.addPerson(100)];
      const request = taskRequest('answer');
      const { epoch } = victim.account;
      const { estimateId } = await victim.json<Estimate>('POST', '/estimates', { request, epoch });
      for (const tried of [epoch, attacker.account.epoch]) {
        const response = await attacker.send('POST', '/runs', {
          request,
          estimateId,
          epoch: tried,
        });
        expect(response.ok).toBe(false);
      }
      expect((await credits(attacker)).balance.granted).toBe(100);
      const data = AccountExportSchema.parse(await attacker.json('GET', '/me/data'));
      expect(JSON.stringify(data)).not.toContain(victim.account.id);
      expect(data.runs).toEqual([]);
    });

    it('cannot use the routes of an administrator', async () => {
      const person = await server.addPerson();
      for (const [method, path, kind] of routes) {
        if (kind !== 'admin') continue;
        expect(await refusalOf(await send(person, method, path))).toEqual([403, 'FORBIDDEN']);
      }
    });
  });

  it('lets an administrator pause and resume runs for everyone', async () => {
    const person = await server.addPerson(100);
    const { epoch } = person.account;
    const request = taskRequest('answer');
    const { estimateId } = await person.json<Estimate>('POST', '/estimates', { request, epoch });
    const spend = await server.admin.json('POST', '/admin/beta/pause', { isPaused: true });
    expect(BetaSpendSchema.parse(spend).isPaused).toBe(true);
    expect((await credits(person)).isPaused).toBe(true);
    const body = { request, estimateId, epoch };
    expect(await refusalOf(await person.send('POST', '/runs', body))).toEqual(PAUSED);
    await server.admin.json('POST', '/admin/beta/pause', { isPaused: false });
    expect((await person.send('POST', '/runs', body)).status).toBe(201);
  });

  it('books no charge above the estimate and pauses new runs', async () => {
    const person = await server.addPerson(100);
    expect(await runScript(person, 'too-expensive')).toMatchObject({
      status: 'failed',
      error: { code: 'UNKNOWN_USAGE' },
    });
    expect((await credits(person)).balance).toMatchObject({ settled: 0, reserved: 10 });
    expect((await credits(person)).isPaused).toBe(true);
    await server.admin.json('POST', '/admin/beta/pause', { isPaused: false });
  });

  it.each(['before', 'after'] as const)(
    'logs a charge above the estimate once, also with a fault %s the commit',
    async (moment) => {
      const person = await server.addPerson(100);
      server.breakNextCommit('charge.above_reservation', moment);
      const { id } = await runScript(person, 'too-expensive');
      const written = () =>
        server.log
          .map((line) => JSON.parse(line) as Record<string, unknown>)
          .filter(({ runId }) => runId === id)
          .map(({ event }) => event);
      // After a fault, the run is stored a moment before the server knows it.
      await expect.poll(written).toContain('run.finished');
      expect(written()).toEqual(['run.charge_above_reservation', 'run.finished']);
      await server.admin.json('POST', '/admin/beta/pause', { isPaused: false });
    },
  );

  it('lists what the executor offers', async () => {
    const person = await server.addPerson();
    expect(ModelListSchema.parse(await person.json('GET', '/models')).models).toEqual([]);
  });

  it('exports and deletes the data of a person', async () => {
    const person = await server.addPerson(100);
    const job = await runScript(person, 'answer');
    const events = await person.events(job.id);
    const refused = await start(person, taskRequest('refuse'));
    await person.events(refused.id);
    const data = AccountExportSchema.parse(await person.json('GET', '/me/data'));
    expect(data).toMatchObject({
      account: { id: person.account.id },
      email: person.email,
      consents: [{ consentVersion: 'test-1', displayedLocale: 'id', revokedAt: null }],
      runs: [{ job: { status: 'completed' } }, { job: { status: 'failed' } }],
    });
    // The answer is in the events. The stand-in answers with the prompt.
    expect(data.runs[0]).toEqual({ job, events });
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: 'text.delta',
        payload: expect.objectContaining({ text: 'answer' }) as unknown,
      }),
    );
    expect(data.runs[1]?.events.map(({ kind }) => kind)).toEqual(['run.started', 'run.failed']);
    expect(data.ledger).toHaveLength(6);

    const { cookie } = person;
    expect((await person.send('DELETE', '/me/data')).status).toBe(204);
    expect(await server.count('runs', person)).toBe(0);
    expect(await server.count('estimates', person)).toBe(0);
    // The totals must stay correct (ADR-013).
    expect(await server.count('reservations', person)).toBe(2);
    person.cookie = cookie;
    expect(await refusalOf(await person.send('GET', '/me'))).toEqual(NOT_SIGNED_IN);
    const { email, password } = person;
    const again = await server.browser().send('POST', '/auth/sign-in', { email, password });
    expect(await refusalOf(again)).toEqual(WRONG_SIGN_IN);
  });
});
