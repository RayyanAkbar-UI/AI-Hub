import {
  AccountExportSchema,
  AccountSchema,
  BETA_LIMITS,
  BudgetStatusSchema,
  CreditStatementSchema,
  ErrorSchema,
  HeldReservationListSchema,
  InviteListSchema,
  type BudgetStatus,
  type Estimate,
  type Job,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { createPool, reserveRun, saveEstimate, type Pool } from '@ai-hub/storage';
import { canRunPostgres } from '@ai-hub/storage/test-cluster';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEngine } from '../src/engine.ts';
import { FAILURE_REASONS } from '../src/errors.ts';
import { createLog } from '../src/log.ts';
import { createRunner } from '../src/runner.ts';
import { setUp } from '../src/setup.ts';
import { ROUTES } from './routes.ts';
import {
  createFakeBrowser,
  createTestServer,
  redeemBody,
  start,
  taskRequest,
  type Browser,
  type Person,
  type TestServer,
} from './support.ts';

const NEVER = 3_600_000;
const DAY_MS = 86_400_000;

const refusalOf = async (response: Response) => {
  const { code, details } = ErrorSchema.parse(await response.json());
  return [response.status, code, details.reason];
};
const ENDED = [403, 'FORBIDDEN', 'access_ended'];
const NOT_SIGNED_IN = [401, 'NOT_SIGNED_IN', undefined];

const agent = (prompt = 'Daftarkan saya'): TaskRequest =>
  taskRequest(prompt, {
    modelId: 'mock-model-a',
    taskType: 'agent',
    toolPolicy: { allowedCapabilities: ['computer'], requireApproval: true },
  });
const jobOf = (person: Person, id: Uuid) => person.json<Job>('GET', `/runs/${id}`);
const untilStatus = (person: Person, id: Uuid, status: Job['status']) =>
  expect.poll(async () => (await jobOf(person, id)).status, { timeout: 10_000 }).toBe(status);
const untilAsked = async (person: Person, id: Uuid): Promise<Uuid> => {
  let toolCallId: Uuid | undefined;
  await expect
    .poll(
      async () => {
        const data = AccountExportSchema.parse(await person.json('GET', '/me/data'));
        const events = data.runs.find(({ job }) => job.id === id)?.events ?? [];
        for (const { kind, payload } of events) {
          if (kind === 'tool.approval_required') ({ toolCallId } = payload);
        }
        return toolCallId;
      },
      { timeout: 10_000 },
    )
    .toBeDefined();
  return toolCallId ?? '';
};
const budgetOf = async (admin: Browser): Promise<BudgetStatus> =>
  BudgetStatusSchema.parse(await admin.json('GET', '/admin/beta/budget'));
const setPause = (admin: Browser, isPaused: boolean) =>
  admin.send('POST', '/admin/beta/pause', { isPaused });

const openServer = async (options: Parameters<typeof createTestServer>[0]) => {
  const server = await createTestServer(options);
  const owner = createPool({ url: server.cluster.ownerUrl, maxConnections: 2 });
  return {
    server,
    owner,
    close: async () => {
      await owner.end();
      await server.stop();
    },
  };
};
const inviteIdOf = async (owner: Pool, { account }: Person): Promise<Uuid> => {
  const { rows } = await owner.query<{ id: Uuid }>('SELECT id FROM invites WHERE used_by = $1', [
    account.id,
  ]);
  return rows[0]?.id ?? '';
};
/** As if the time had passed. */
const endAccess = (owner: Pool, { account }: Person, how: 'expired' | 'revoked') =>
  owner.query(
    `UPDATE accounts SET access_ends_at = now() - interval '1 second',
       access_revoked_at = CASE WHEN $2 THEN now() END WHERE id = $1`,
    [account.id, how === 'revoked'],
  );

it('explains every reason of a refusal in docs/04, and no other', () => {
  const path = new URL('../../../docs/04-API-AND-DATA-CONTRACTS.md', import.meta.url);
  const [, section = ''] = readFileSync(path, 'utf8').split('### Reasons');
  const words = [...section.matchAll(/^\| `(\w+)` \|/gm)].map(([, word]) => word);
  expect(words).toEqual([...FAILURE_REASONS]);
});

describe.skipIf(!canRunPostgres)(
  'every route and the end of an access',
  { timeout: 60_000 },
  () => {
    let server: TestServer;
    let owner: Pool;
    let close: () => Promise<void>;
    beforeAll(async () => {
      // Slow enough to be paused before it plans.
      const engine = createEngine({ pauseMs: 100, browser: createFakeBrowser() });
      ({ server, owner, close } = await openServer({ engine, maintenanceMs: NEVER }));
    }, 60_000);
    afterAll(() => close());

    /** A person with one of everything, and a valid request for each route that works while active. */
    const prepare = async () => {
      const person = await server.addPerson(1_000);
      const { epoch } = person.account;
      const [projectId, noteId, fileId, instructionId] = Array.from({ length: 4 }, () =>
        randomUUID(),
      ) as [Uuid, Uuid, Uuid, Uuid];
      const consent = { consentVersion: 'memory-1', displayedLocale: 'id', epoch };
      const memoryRevision = 1;
      const note = { text: 'Harga kopi naik', memoryRevision, epoch };
      const file = { name: 'data.txt', contentBase64: 'aXNp', memoryRevision, epoch };
      const instruction = {
        title: 'Gaya',
        text: 'Singkat',
        isDefault: false,
        memoryRevision,
        epoch,
      };
      await person.json('PUT', '/consents/project-memory', {
        ...consent,
        granted: true,
        memoryRevision: 0,
      });
      await person.json('POST', '/projects', { id: projectId, title: 'Proyek', epoch });
      await person.json('PUT', `/projects/${projectId}/notes/${noteId}`, note);
      await person.json('POST', `/projects/${projectId}/files`, { ...file, id: fileId });
      await person.json('PUT', `/instructions/${instructionId}`, instruction);

      const statistics = { ...consent, consentVersion: 'statistics-1', granted: true };
      await person.json('PUT', '/consents/usage-statistics', statistics);
      const feedback = { ...consent, consentVersion: 'feedback-1', rating: 5, text: 'Bagus' };
      const feedbackId = randomUUID();
      await person.json('POST', '/feedback', { ...feedback, id: feedbackId });

      const temporary = await start(
        person,
        taskRequest('Halo', { modelId: 'mock-model-a', isTemporary: true }),
      );
      await person.events(temporary.id);
      const paused = await start(person, agent());
      await untilStatus(person, paused.id, 'running');
      await person.json('POST', `/runs/${paused.id}/pause`);
      const waiting = await start(person, agent());
      const toolCallId = await untilAsked(person, waiting.id);
      const library = await person.json<{ artifacts: { id: Uuid }[] }>('GET', '/library');
      const artifactId = library.artifacts[0]?.id ?? '';
      const request = taskRequest('Halo lagi', { modelId: 'mock-model-a' });
      const { estimateId } = await person.json<{ estimateId: Uuid }>('POST', '/estimates', {
        request,
        epoch,
      });

      const gone = { epoch };
      const added = randomUUID();
      // In this order, because the last ones delete what the others need.
      const requests: Record<string, readonly [path: string, body?: unknown]> = {
        'POST /models/suggestion': [
          '/models/suggestion',
          { preference: 'economy', mode: 'mock', taskType: 'ask', maxOutputTokens: 100 },
        ],
        'POST /requests': [
          '/requests',
          { clientRequestId: request.clientRequestId, kind: 'normal', epoch },
        ],
        'POST /estimates': [
          '/estimates',
          { request: taskRequest('Baru', { modelId: 'mock-model-a' }), epoch },
        ],
        'POST /runs': ['/runs', { request, estimateId, epoch }],
        'POST /runs/:id/resume': [`/runs/${paused.id}/resume`],
        'POST /runs/:id/decision': [
          `/runs/${waiting.id}/decision`,
          { toolCallId, decision: 'approve' },
        ],
        'POST /runs/:id/pause': [`/runs/${paused.id}/pause`],
        'POST /projects': ['/projects', { id: randomUUID(), title: 'Lain', epoch }],
        'PUT /projects/:id/notes/:noteId': [`/projects/${projectId}/notes/${added}`, note],
        'POST /projects/:id/files': [
          `/projects/${projectId}/files`,
          { ...file, contentBase64: 'bGFpbg==', id: randomUUID() },
        ],
        'PUT /instructions/:id': [`/instructions/${randomUUID()}`, instruction],
        // Again with another text, which is a new consent.
        'PUT /consents/project-memory': [
          '/consents/project-memory',
          { ...consent, consentVersion: 'memory-2', granted: true, memoryRevision },
        ],
        'PUT /consents/usage-statistics': [
          '/consents/usage-statistics',
          { ...statistics, consentVersion: 'statistics-2' },
        ],
        'POST /feedback': ['/feedback', { ...feedback, id: randomUUID() }],
        'GET /me': ['/me'],
        'GET /me/data': ['/me/data'],
        'GET /models': ['/models'],
        'GET /credits': ['/credits'],
        'GET /library': ['/library'],
        'GET /feedback': ['/feedback'],
        'GET /runs/:id': [`/runs/${waiting.id}`],
        'GET /files/:id/download': [`/files/${fileId}/download`],
        'GET /artifacts/:id/download': [`/artifacts/${artifactId}/download`],
        'GET /artifacts/:id/preview': [`/artifacts/${artifactId}/preview`],
        'POST /runs/:id/cancel': [`/runs/${waiting.id}/cancel`],
        'GET /runs/:id/events': [`/runs/${waiting.id}/events`],
        'DELETE /runs/:id/content': [`/runs/${temporary.id}/content`],
        'DELETE /projects/:id/notes/:noteId': [`/projects/${projectId}/notes/${noteId}`, gone],
        'DELETE /files/:id': [`/files/${fileId}`, gone],
        'DELETE /artifacts/:id': [`/artifacts/${artifactId}`, gone],
        'DELETE /instructions/:id': [`/instructions/${instructionId}`, gone],
        'DELETE /feedback/:id': [`/feedback/${feedbackId}`, gone],
        'DELETE /projects/:id': [`/projects/${projectId}`, gone],
        'POST /auth/sign-out': ['/auth/sign-out'],
        'POST /auth/sign-in': ['/auth/sign-in', { email: person.email, password: person.password }],
        'DELETE /me/data': ['/me/data'],
      };
      return { person, requests, pausedId: paused.id };
    };
    const routeOf = (key: string) => {
      const found = ROUTES.find(([method, path]) => `${method} ${path}` === key);
      if (!found) throw new Error(`${key} is not in the list of routes`);
      return found;
    };

    it('has a request here for every route of a person', async () => {
      const { requests } = await prepare();
      const wanted = ROUTES.filter(
        ([, path, kind]) => kind !== 'admin' && path !== '/auth/invite/redeem',
      );
      expect(Object.keys(requests).sort()).toEqual(
        wanted.map(([method, path]) => `${method} ${path}`).sort(),
      );
    });

    it('all work while it is active', async () => {
      const { person, requests } = await prepare();
      expect(person.account.access?.state).toBe('active');
      for (const [key, [path, body]] of Object.entries(requests)) {
        if (key === 'DELETE /me/data') {
          // An account with unfinished tasks cannot be deleted.
          const { runs } = AccountExportSchema.parse(await person.json('GET', '/me/data'));
          for (const { job } of runs) await person.json('POST', `/runs/${job.id}/cancel`);
        }
        const response = await person.send(routeOf(key)[0], path, body);
        // The task may work or wait in this moment, so only the reason of a refusal is certain.
        if (key === 'POST /runs/:id/pause' && !response.ok) {
          expect(await refusalOf(response)).toEqual([409, 'INVALID_INPUT', undefined]);
        } else expect([key, response.ok]).toEqual([key, true]);
        if (!response.bodyUsed) await response.arrayBuffer();
      }
    });

    it.each(['expired', 'revoked'] as const)(
      'start and add nothing once it is %s, but read, export, stop and delete',
      async (state) => {
        const { person, requests, pausedId } = await prepare();
        await endAccess(owner, person, state);
        const stored = async () => {
          const { account, ...rest } = AccountExportSchema.parse(
            await person.json('GET', '/me/data'),
          );
          expect(account.access?.state).toBe(state);
          const { rows } = await owner.query(
            `SELECT (SELECT count(*) FROM estimates WHERE owner_id = $1) AS estimates,
             (SELECT count(*) FROM request_ids WHERE owner_id = $1) AS ids`,
            [account.id],
          );
          return [rest, account.credits, rows];
        };
        const before = await stored();
        for (const [key, [path, body]] of Object.entries(requests)) {
          const [method, , , after] = routeOf(key);
          if (after !== 'refused') continue;
          const response = await person.send(method, path, body);
          expect([key, ...(await refusalOf(response))]).toEqual([key, ...ENDED]);
        }
        expect(await stored()).toEqual(before);
        for (const [key, [path, body]] of Object.entries(requests)) {
          const [method, , , after] = routeOf(key);
          if (after !== 'works') continue;
          if (key === 'POST /auth/sign-out') {
            await person.json('POST', `/runs/${pausedId}/cancel`);
            // Giving the consent adds something, withdrawing it does not.
            const { epoch } = person.account;
            const withdrawn = await person.send('PUT', '/consents/project-memory', {
              granted: false,
              consentVersion: 'memory-1',
              displayedLocale: 'id',
              memoryRevision: 1,
              epoch,
            });
            expect(withdrawn.status).toBe(200);
            const uncounted = await person.send('PUT', '/consents/usage-statistics', {
              granted: false,
              consentVersion: 'statistics-1',
              displayedLocale: 'id',
              epoch,
            });
            expect(uncounted.status).toBe(200);
          }
          const response = await person.send(method, path, body);
          expect([key, response.ok]).toEqual([key, true]);
          await response.arrayBuffer();
        }
      },
    );

    it('tells a tester when it ends and when the content goes. An administrator has no end', async () => {
      const person = await server.addPerson();
      const { access } = AccountSchema.parse(await person.json('GET', '/me'));
      const days = (text?: string | null) => (Date.parse(text ?? '') - Date.now()) / DAY_MS;
      expect(days(access?.endsAt)).toBeCloseTo(BETA_LIMITS.accessDays, 1);
      expect(days(access?.deletesAt)).toBeCloseTo(
        BETA_LIMITS.accessDays + BETA_LIMITS.contentDays,
        1,
      );
      expect(server.admin.account.access).toEqual({
        state: 'active',
        endsAt: null,
        deletesAt: null,
      });
    });
  },
);

describe.skipIf(!canRunPostgres)('an administrator', { timeout: 60_000 }, () => {
  const browser = createFakeBrowser();
  let server: TestServer;
  let owner: Pool;
  let close: () => Promise<void>;
  beforeAll(async () => {
    const engine = createEngine({ pauseMs: 100, browser });
    ({ server, owner, close } = await openServer({ engine, maintenanceMs: NEVER }));
  }, 60_000);
  afterAll(() => close());

  it('stops every task, whether it is queued, works, waits or is paused', async () => {
    const people = [await server.addPerson(1_000), await server.addPerson(1_000)] as const;
    const [first, second] = people;
    const waiting = await start(first, agent());
    await untilAsked(first, waiting.id);
    const paused = await start(first, agent());
    await untilStatus(first, paused.id, 'running');
    await first.json('POST', `/runs/${paused.id}/pause`);
    const running = await start(second, agent());
    await untilStatus(second, running.id, 'running');
    // Stored, but its server never came to begin it.
    const app = createPool({ url: server.env.AI_HUB_APP_DATABASE_URL ?? '' });
    const own = { ownerId: second.account.id, epoch: second.account.epoch };
    const task = { payloadHash: 'a'.repeat(64), estimateId: randomUUID() };
    await saveEstimate(app, {
      ...own,
      id: task.estimateId,
      payloadHash: task.payloadHash,
      worstCase: 1 as never,
      priceVersion: 'test-1',
      timeoutSeconds: 60,
      lifetimeSeconds: 60,
    });
    const { run: queued } = await reserveRun(app, {
      ...own,
      ...task,
      id: randomUUID(),
      reservationId: randomUUID(),
      clientRequestId: randomUUID(),
      taskType: 'ask',
    });
    await app.end();

    const answer = await server.admin.send('POST', '/admin/beta/stop');
    const calls = browser.calls.length;
    const budget = BudgetStatusSchema.parse(await answer.json());
    expect(budget).toMatchObject({ pauseReason: 'administrator', integrity: 'consistent' });
    for (const [person, id] of [
      [first, waiting.id],
      [first, paused.id],
      [second, running.id],
      [second, queued.id],
    ] as const) {
      expect(await jobOf(person, id)).toMatchObject({ status: 'cancelled', cancelRequested: true });
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(browser.calls.slice(calls).filter((call) => call !== 'close')).toEqual([]);
    expect((await budgetOf(server.admin)).reserved).toBe(0);
    expect((await server.admin.send('POST', '/admin/beta/stop')).status).toBe(200);
    await setPause(server.admin, false);
  });

  it('ends an unused invite, which then opens no account', async () => {
    const { id, invite } = await server.invite();
    const revoke = () => server.admin.send('POST', `/admin/beta/invites/${id}/revoke`);
    for (let round = 0; round < 2; round += 1) {
      const { invites } = InviteListSchema.parse(await (await revoke()).json());
      expect(invites.find((found) => found.id === id)).toMatchObject({
        state: 'revoked',
        accessEndsAt: null,
      });
    }
    const response = await server.browser().send('POST', '/auth/invite/redeem', redeemBody(invite));
    expect(await refusalOf(response)).toEqual([400, 'INVALID_INPUT', undefined]);
    const missing = await server.admin.send('POST', `/admin/beta/invites/${randomUUID()}/revoke`);
    expect(await refusalOf(missing)).toEqual([404, 'INVALID_INPUT', undefined]);
  });

  it('ends an access: sessions and tasks end, and the person can still export and delete', async () => {
    const person = await server.addPerson(100);
    const { id } = await start(person, agent());
    await untilAsked(person, id);
    const inviteId = await inviteIdOf(owner, person);
    const revoked = await server.admin.send('POST', `/admin/beta/invites/${inviteId}/revoke`);
    const { invites } = InviteListSchema.parse(await revoked.json());
    expect(invites.find((found) => found.id === inviteId)?.state).toBe('ended');
    expect(await refusalOf(await person.send('GET', '/me'))).toEqual(NOT_SIGNED_IN);

    const { email, password } = person;
    const account = AccountSchema.parse(
      await person.json('POST', '/auth/sign-in', { email, password }),
    );
    expect(account.access?.state).toBe('revoked');
    expect(await jobOf(person, id)).toMatchObject({ status: 'cancelled' });
    const again = { request: agent(), epoch: account.epoch };
    expect(await refusalOf(await person.send('POST', '/estimates', again))).toEqual(ENDED);
    expect((await person.send('GET', '/me/data')).status).toBe(200);
    expect((await person.send('DELETE', '/me/data')).status).toBe(204);
  });

  it('cannot end the access of the last administrator', async () => {
    const inviteId = await inviteIdOf(owner, server.admin);
    const response = await server.admin.send('POST', `/admin/beta/invites/${inviteId}/revoke`);
    expect(await refusalOf(response)).toEqual([409, 'INVALID_INPUT', 'last_administrator']);
    expect((await server.admin.send('GET', '/admin/beta/budget')).status).toBe(200);
  });

  it('learns no name, address, account, task or content from any answer', async () => {
    const mark = 'tanda-rahasia-kopi';
    const person = await server.addPerson(100);
    const { id } = await start(person, agent(`Daftarkan ${mark}`));
    await untilAsked(person, id);
    // As after a crash: nobody knows what the task used.
    await owner.query("UPDATE runs SET status = 'failed', finished_at = now() WHERE id = $1", [id]);
    await owner.query("UPDATE reservations SET status = 'unresolved' WHERE run_id = $1", [id]);
    const { rows } = await owner.query<{ id: Uuid }>(
      'SELECT id FROM reservations WHERE run_id = $1',
      [id],
    );
    const inviteId = await inviteIdOf(owner, person);
    const { admin } = server;
    const bodies: Record<string, readonly [path: string, body?: unknown]> = {
      'GET /admin/beta/statistics': ['/admin/beta/statistics'],
      'GET /admin/beta/feedback': ['/admin/beta/feedback'],
      'GET /admin/beta/budget': ['/admin/beta/budget'],
      'GET /admin/beta/held': ['/admin/beta/held'],
      'GET /admin/beta/invites': ['/admin/beta/invites'],
      'POST /admin/beta/pause': ['/admin/beta/pause', { isPaused: true }],
      'POST /admin/beta/stop': ['/admin/beta/stop'],
      'POST /admin/beta/held/:id/settle': [
        `/admin/beta/held/${rows[0]?.id}/settle`,
        { usedCredits: 1 },
      ],
      'POST /admin/beta/invites': [
        '/admin/beta/invites',
        { credits: 1, expiresAt: new Date(Date.now() + DAY_MS).toISOString() },
      ],
      'POST /admin/beta/invites/:id/revoke': [`/admin/beta/invites/${inviteId}/revoke`],
    };
    expect(Object.keys(bodies).sort()).toEqual(
      ROUTES.filter(([, , kind]) => kind === 'admin')
        .map(([method, path]) => `${method} ${path}`)
        .sort(),
    );
    const held = HeldReservationListSchema.parse(await admin.json('GET', '/admin/beta/held'));
    expect(held.reservations).toMatchObject([{ id: rows[0]?.id }]);
    const { account, email } = person;
    for (const [key, [path, body]] of Object.entries(bodies)) {
      const response = await admin.send(key.split(' ')[0] ?? '', path, body);
      const text = await response.text();
      expect([key, response.ok]).toEqual([key, true]);
      for (const secretive of [mark, account.id, account.epoch, account.displayName, email, id]) {
        expect(text).not.toContain(secretive);
      }
    }
    await setPause(admin, false);
  });

  it('who was the last one leaves a pause behind, which only a new one from the setup ends', async () => {
    const { admin, env } = server;
    expect((await setPause(admin, true)).status).toBe(200);
    expect((await admin.send('DELETE', '/me/data')).status).toBe(204);
    const person = server.browser();
    const invite = await setUp({
      ownerDatabaseUrl: env.AI_HUB_OWNER_DATABASE_URL ?? '',
      appDatabaseUrl: env.AI_HUB_APP_DATABASE_URL ?? '',
      authDatabaseUrl: env.AI_HUB_AUTH_DATABASE_URL ?? '',
      periodCredits: 1,
      periodDays: 1,
    });
    await person.json('POST', '/auth/invite/redeem', redeemBody(invite ?? ''));
    const kept = await budgetOf(person);
    // The setup neither ends the pause nor changes the limit of the running period.
    expect(kept).toMatchObject({ pauseReason: 'administrator', limit: 100_000 });
    expect(BudgetStatusSchema.parse(await (await setPause(person, false)).json())).toMatchObject({
      pauseReason: null,
    });
  });
});

describe.skipIf(!canRunPostgres)('the regular work of the server', { timeout: 60_000 }, () => {
  let server: TestServer;
  let owner: Pool;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ server, owner, close } = await openServer({ maintenanceMs: 100 }));
  }, 60_000);
  afterAll(() => close());

  const logged = (event: string) =>
    server.log
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((entry) => entry.event === event);

  it('stops the task of a person whose access has ended, and of nobody else', async () => {
    const [person, other] = [await server.addPerson(100), await server.addPerson(100)];
    const ended = await start(person, taskRequest('wait kopi'));
    const stays = await start(other, taskRequest('wait kopi'));
    await untilStatus(person, ended.id, 'running');
    await endAccess(owner, person, 'expired');
    await untilStatus(person, ended.id, 'cancelled');
    expect((await jobOf(other, stays.id)).status).toBe('running');
    await other.json('POST', `/runs/${stays.id}/cancel`);
    // Expiry alone ends no session.
    expect((await person.send('GET', '/me')).status).toBe(200);
  });

  it('starts nothing after the answer to a stop, however many starts come at once', async () => {
    const { admin, executor } = server;
    for (let round = 0; round < 5; round += 1) {
      const people = await Promise.all(Array.from({ length: 4 }, () => server.addPerson(100)));
      const starts = Promise.allSettled(
        people.flatMap((person) =>
          Array.from({ length: 3 }, () => start(person, taskRequest('wait kopi'))),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 10 * round));
      await admin.json('POST', '/admin/beta/stop');
      const before = executor.started.length;
      const { rowCount } = await owner.query('SELECT FROM runs WHERE finished_at IS NULL');
      expect(rowCount).toBe(0);
      await starts;
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(executor.started).toHaveLength(before);
      expect((await budgetOf(admin)).reserved).toBe(0);
      await setPause(admin, false);
    }
  });

  /** From now on the database refuses to store the end of any task, however often it is tried. */
  const breakEnds = async () => {
    await owner.query(`
      CREATE FUNCTION refuse_end() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'The test refuses this'; END $$;
      CREATE TRIGGER refuse_end BEFORE UPDATE ON runs FOR EACH ROW
        WHEN (OLD.finished_at IS NULL AND NEW.finished_at IS NOT NULL)
        EXECUTE FUNCTION refuse_end()`);
    return () => owner.query('DROP FUNCTION IF EXISTS refuse_end() CASCADE');
  };
  const FAILED = [500, 'SERVER_FAILED', undefined];
  const balanceOf = async (person: Person) =>
    CreditStatementSchema.parse(await person.json('GET', '/credits')).balance;

  it('stores the end of a task that the database refused at first, with its charge', async () => {
    const person = await server.addPerson(100);
    const repair = await breakEnds();
    let id = '';
    try {
      ({ id } = await start(person, taskRequest('answer')));
      // All tries in a row have failed, and the regular work has begun to repeat them.
      await expect
        .poll(() => logged('run.not_stored').filter(({ runId }) => runId === id).length, {
          timeout: 10_000,
        })
        .toBeGreaterThan(2);
      expect((await jobOf(person, id)).status).toBe('running');
      expect(await balanceOf(person)).toMatchObject({ reserved: 10, settled: 0 });
    } finally {
      await repair();
    }
    await untilStatus(person, id, 'completed');
    expect(await balanceOf(person)).toMatchObject({ reserved: 0, settled: 4, available: 96 });
    expect((await person.events(id)).at(-1)?.kind).toBe('run.completed');
  });

  it('ends a task that was stored but never began, without a charge', async () => {
    const person = await server.addPerson(100);
    server.breakNextCommit('reserve:', 'after');
    await expect(start(person, taskRequest('answer'))).rejects.toThrow('SERVER_FAILED');
    await expect
      .poll(async () => {
        const { rows } = await owner.query<{ status: string }>(
          'SELECT status FROM runs WHERE owner_id = $1',
          [person.account.id],
        );
        return rows;
      })
      .toEqual([{ status: 'failed' }]);
    expect(await balanceOf(person)).toMatchObject({ reserved: 0, settled: 0, available: 100 });
  });

  // The same request again starts such a task. The lock on the task holds both back, in this order.
  it.each(['the task', 'the clean-up'] as const)(
    'lets only one of them have a task that is started again during the clean-up: first %s',
    async (first) => {
      const quiet = await openServer({ maintenanceMs: NEVER });
      const app = createPool({ url: quiet.server.env.AI_HUB_APP_DATABASE_URL ?? '' });
      try {
        const person = await quiet.server.addPerson(100);
        const { epoch } = person.account;
        const request = taskRequest('answer');
        const { estimateId } = await person.json<Estimate>('POST', '/estimates', {
          request,
          epoch,
        });
        const send = () => person.send('POST', '/runs', { request, estimateId, epoch });
        quiet.server.breakNextCommit('reserve:', 'after');
        expect((await send()).status).toBe(500);
        const { rows } = await quiet.owner.query<{ id: Uuid }>(
          'SELECT id FROM runs WHERE owner_id = $1',
          [person.account.id],
        );
        const id = rows[0]?.id ?? '';
        // Another runner, so that only the database can tell it about the start.
        const cleaner = createRunner({
          app,
          executor: quiet.server.executor,
          log: createLog(() => undefined),
        });
        await cleaner.endAbandoned();
        const held = await quiet.server.holdRun(id);
        const steps = [() => send(), () => cleaner.endAbandoned()];
        if (first === 'the clean-up') steps.reverse();
        const done: Promise<unknown>[] = [];
        for (const step of steps) {
          done.push(step());
          await expect.poll(() => held.countWaiting()).toBe(done.length);
        }
        await held.release();
        await Promise.all(done);
        await expect
          .poll(async () => (await jobOf(person, id)).status)
          .toBe(first === 'the task' ? 'completed' : 'failed');
        const events = await person.events(id);
        const last = first === 'the task' ? 'run.completed' : 'run.failed';
        expect(
          events.filter(({ kind }) => /^run\.(completed|failed|cancelled)$/.test(kind)),
        ).toEqual([expect.objectContaining({ kind: last, seq: events.length })]);
        const started = quiet.server.executor.started.filter((one) => one === id);
        expect(started).toHaveLength(first === 'the task' ? 1 : 0);
        expect(await balanceOf(person)).toMatchObject(
          first === 'the task'
            ? { reserved: 0, settled: 4, available: 96 }
            : { reserved: 0, settled: 0, available: 100 },
        );
      } finally {
        await app.end();
        await quiet.close();
      }
    },
    60_000,
  );

  it.each(['stop', 'revocation'] as const)(
    'reports a failed %s while the end of a task is not stored, and ends it when repeated',
    async (kind) => {
      const { admin } = server;
      const [person, other] = [await server.addPerson(100), await server.addPerson(100)];
      const { id } = await start(person, taskRequest('wait kopi'));
      await untilStatus(person, id, 'running');
      const path =
        kind === 'stop'
          ? '/admin/beta/stop'
          : `/admin/beta/invites/${await inviteIdOf(owner, person)}/revoke`;
      const unfinished = async () =>
        (await owner.query('SELECT FROM runs WHERE id = $1 AND finished_at IS NULL', [id]))
          .rowCount;
      const before = (await budgetOf(admin)).held.count;
      const repair = await breakEnds();
      try {
        const failed = await admin.send('POST', path);
        expect(await refusalOf(failed)).toEqual(FAILED);
        expect(await unfinished()).toBe(1);
        // What was wanted is in force all the same.
        if (kind === 'stop') {
          expect((await budgetOf(admin)).pauseReason).toBe('administrator');
          await expect(start(other, taskRequest('answer'))).rejects.toThrow('RUNS_PAUSED');
        } else expect(await refusalOf(await person.send('GET', '/me'))).toEqual(NOT_SIGNED_IN);
        // Repeating it helps only once the end can be stored.
        expect(await refusalOf(await admin.send('POST', path))).toEqual(FAILED);
      } finally {
        await repair();
      }
      for (let round = 0; round < 2; round += 1) {
        expect((await admin.send('POST', path)).status).toBe(200);
        expect(await unfinished()).toBe(0);
      }
      // The server still knew what the task had used, so no credits stay held.
      const budget = await budgetOf(admin);
      expect(budget).toMatchObject({ integrity: 'consistent' });
      expect(budget.held.count).toBe(before);
      if (kind === 'stop') await setPause(admin, false);
    },
  );

  it.each(['works', 'fails'] as const)(
    'ends a pause only after a stop that is still going on, if the stop %s',
    async (outcome) => {
      const { admin } = server;
      const [person, other] = [await server.addPerson(100), await server.addPerson(100)];
      const { id } = await start(person, taskRequest('wait kopi'));
      await untilStatus(person, id, 'running');
      // The first reason of a pause has to survive the stop.
      await owner.query("UPDATE service_state SET pause_reason = 'charge_above_reservation'");
      const repair = outcome === 'fails' ? await breakEnds() : () => undefined;
      // The stop cannot end this task until the test lets it.
      const held = await server.holdRun(id);
      const order: string[] = [];
      try {
        const stopping = admin.send('POST', '/admin/beta/stop').then((response) => {
          order.push('stop');
          return response;
        });
        await expect.poll(held.countWaiting).toBeGreaterThan(0);
        const resuming = setPause(admin, false).then((response) => {
          order.push('resume');
          return response;
        });
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(order).toEqual([]);
        expect((await budgetOf(admin)).pauseReason).toBe('charge_above_reservation');
        await expect(start(other, taskRequest('answer'))).rejects.toThrow('RUNS_PAUSED');

        await held.release();
        const stopped = await stopping;
        if (outcome === 'fails') expect(await refusalOf(stopped)).toEqual(FAILED);
        else {
          expect(BudgetStatusSchema.parse(await stopped.json())).toMatchObject({
            pauseReason: 'charge_above_reservation',
            reserved: 0,
          });
          expect((await jobOf(person, id)).status).toBe('cancelled');
        }
        const resumed = BudgetStatusSchema.parse(await (await resuming).json());
        expect(resumed.pauseReason).toBeNull();
        expect(order).toEqual(['stop', 'resume']);
        // The end of the pause came after the stop, so this is a task of the time after it.
        await repair();
        const { id: next } = await start(other, taskRequest('answer'));
        await untilStatus(other, next, 'completed');
      } finally {
        await held.release();
        await repair();
      }
      await admin.json('POST', '/admin/beta/stop');
      const { rowCount } = await owner.query('SELECT FROM runs WHERE finished_at IS NULL');
      expect(rowCount).toBe(0);
      await setPause(admin, false);
    },
  );

  it('forgets reserved request IDs after a day', async () => {
    const person = await server.addPerson();
    const body = { clientRequestId: randomUUID(), kind: 'temporary', epoch: person.account.epoch };
    expect((await person.send('POST', '/requests', body)).status).toBe(204);
    const other = { ...body, kind: 'normal' };
    expect(await refusalOf(await person.send('POST', '/requests', other))).toEqual([
      409,
      'INVALID_INPUT',
      'request_changed',
    ]);
    await owner.query("UPDATE request_ids SET reserved_at = now() - interval '25 hours'");
    await expect.poll(async () => (await person.send('POST', '/requests', other)).status).toBe(204);
  });

  it('writes a warning about the period into the log once, without a person', async () => {
    const { rows } = await owner.query<{ limit: number }>(
      'SELECT limit_credits AS limit FROM budget_periods',
    );
    await owner.query('UPDATE budget_periods SET limit_credits = settled + reserved + 20');
    await owner.query('DELETE FROM budget_alerts');
    server.log.length = 0;
    const person = await server.addPerson(20);
    for (let round = 0; round < 2; round += 1) {
      const { id } = await start(person, taskRequest('refuse'));
      await person.events(id);
    }
    const alerts = logged('budget.alert');
    expect(alerts.length).toBeGreaterThan(0);
    expect(new Set(alerts.map(({ count }) => count)).size).toBe(alerts.length);
    expect(JSON.stringify(alerts)).not.toContain(person.account.id);
    await owner.query('UPDATE budget_periods SET limit_credits = $1', [rows[0]?.limit]);
  });

  it('compares the ledger before the first request and once a day', async () => {
    const { admin } = server;
    const damage = (by: number) =>
      owner.query('UPDATE budget_periods SET settled = settled + $1', [by]);
    const expectPause = async () => {
      expect(await budgetOf(admin)).toMatchObject({
        integrity: 'inconsistent',
        pauseReason: 'ledger_mismatch',
        reconciliation: { differences: { periods: 1, allowances: 0, reservations: 0 } },
      });
      expect(logged('ledger.mismatch')).toMatchObject([{ count: 1 }]);
      expect(await refusalOf(await setPause(admin, false))).toEqual([
        503,
        'RUNS_PAUSED',
        'ledger_mismatch',
      ]);
    };
    server.log.length = 0;
    await damage(1);
    await server.restart();
    await expectPause();
    await damage(-1);
    expect((await setPause(admin, false)).status).toBe(200);

    server.log.length = 0;
    await damage(1);
    // Nobody has asked, and the last check is younger than a day.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(logged('ledger.mismatch')).toEqual([]);
    await owner.query("UPDATE reconciliations SET checked_at = checked_at - interval '25 hours'");
    await expect.poll(() => logged('ledger.mismatch').length).toBe(1);
    await expectPause();
    await damage(-1);
    expect((await setPause(admin, false)).status).toBe(200);
  });
});
