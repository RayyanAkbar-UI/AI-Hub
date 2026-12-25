import {
  CreateEstimateRequestSchema,
  CreateInviteRequestSchema,
  CreateRunRequestSchema,
  DecideActionRequestSchema,
  idempotencyPayload,
  LocaleSchema,
  PauseRequestSchema,
  RedeemInviteRequestSchema,
  RunModeSchema,
  SignInRequestSchema,
  type Account,
  type AccountExport,
  type BetaSpend,
  type ConsentRecord,
  type CreatedInvite,
  type CreditStatement,
  type Estimate,
  type Job,
  type LedgerEntry,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import {
  createInvite,
  deleteAccountData,
  findAccount,
  findRun,
  hashInvite,
  listConsents,
  listRuns,
  readCredits,
  readSpend,
  redeemInvite,
  reserveRun,
  saveEstimate,
  setPaused,
  takeAttempt,
  type CreditOverview,
  type Pool,
  type StoredAccount,
  type StoredConsent,
  type StoredRun,
} from '@ai-hub/storage';
import { hashPassword } from 'better-auth/crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { routePath } from 'hono/route';
import { secureHeaders } from 'hono/secure-headers';
import { streamSSE } from 'hono/streaming';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Auth, SignedIn } from './auth.ts';
import { errorData, Refusal, toRefusal } from './errors.ts';
import type { RunExecutor } from './executor.ts';
import { describeError, type Log } from './log.ts';
import { PAGE_POLICY, type Page } from './page.ts';
import type { Runner } from './runner.ts';

export interface AppOptions {
  readonly app: Pool;
  readonly authPool: Pool;
  readonly auth: Auth;
  readonly executor: RunExecutor;
  readonly runner: Runner;
  readonly log: Log;
  /** Host names of this server with its port. Only a page from the same one may use it. */
  readonly hosts: readonly string[];
  /** The interface that this server delivers, if there is one. */
  readonly page?: Page | undefined;
  readonly estimateSeconds?: number;
}

interface Variables {
  requestId: Uuid;
  error: string;
}
type Request = Context<{ Variables: Variables }>;

const MAX_BODY_BYTES = 256 * 1024;
const MAX_INVITE_DAYS = 30;
const QUARTER_HOUR = 15 * 60;
/** On this computer every caller has the same address, so there is nothing to tell them apart. */
const ANYONE = 'anyone';

const LIMITS = {
  redeem: { scope: 'redeem', max: 10, windowSeconds: QUARTER_HOUR },
  signIn: { scope: 'sign-in', max: 60, windowSeconds: QUARTER_HOUR },
  signInAddress: { scope: 'sign-in-address', max: 10, windowSeconds: QUARTER_HOUR },
  estimate: { scope: 'estimate', max: 240, windowSeconds: 60 },
  run: { scope: 'run', max: 60, windowSeconds: 60 },
} as const;

/** Decided for this test phase (ADR-013), so it is not part of the contract. */
const isSyntheticAddress = (email: string): boolean => email.endsWith('.test');

const toConsent = (consent: StoredConsent): ConsentRecord => ({
  consentVersion: consent.consentVersion,
  displayedLocale: LocaleSchema.parse(consent.displayedLocale),
  grantedAt: consent.grantedAt.toISOString(),
  revokedAt: consent.revokedAt?.toISOString() ?? null,
});

const toEntry = (entry: CreditOverview['entries'][number]): LedgerEntry => ({
  id: entry.id,
  type: entry.type,
  amount: entry.amount,
  runId: entry.runId,
  createdAt: entry.createdAt.toISOString(),
});

const toBalance = ({ balance }: CreditOverview): Account['credits'] => ({
  granted: balance.limit,
  reserved: balance.reserved,
  settled: balance.settled,
  available: balance.available,
});

const toJob = (ownerId: Uuid, run: StoredRun): Job => ({
  id: run.id,
  ownerId,
  type: run.taskType,
  mode: 'mock',
  status: run.status,
  createdAt: run.createdAt.toISOString(),
  updatedAt: run.updatedAt.toISOString(),
  finishedAt: run.finishedAt?.toISOString() ?? null,
  estimateId: run.estimateId,
  epoch: run.epoch,
  reservationId: run.reservationId,
  resultRefs: run.resultRefs,
  ...(run.errorCode && { error: errorData(run.errorCode, run.id) }),
  cancelRequested: run.cancelRequested,
});

const payloadHash = (request: TaskRequest): string =>
  createHash('sha256').update(idempotencyPayload(request)).digest('hex');

export const createApp = (options: AppOptions): Hono<{ Variables: Variables }> => {
  const { app: pool, authPool, auth, executor, runner, log, estimateSeconds = 300 } = options;
  const api = new Hono<{ Variables: Variables }>();

  const limitAttempts = async (
    limit: (typeof LIMITS)[keyof typeof LIMITS],
    subject: string,
  ): Promise<void> => {
    if (!(await takeAttempt(authPool, { ...limit, subject }))) throw new Refusal('RATE_LIMITED');
  };

  const readJson = async (c: Request): Promise<unknown> => {
    const type = c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/json') throw new Refusal('INVALID_INPUT');
    return c.req.json<unknown>().catch((error: unknown) => {
      // Too large, which bodyLimit reports while the body is read.
      if (error instanceof Refusal) throw error;
      return undefined;
    });
  };

  const parse = <T extends z.ZodType>(body: unknown, schema: T): z.output<T> => {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new Refusal('INVALID_INPUT');
    return parsed.data;
  };

  const readBody = async <T extends z.ZodType>(c: Request, schema: T): Promise<z.output<T>> =>
    parse(await readJson(c), schema);

  /** Another mode gets its own answer, whatever else is wrong with the request. */
  const readTask = async <T extends z.ZodType>(c: Request, schema: T): Promise<z.output<T>> => {
    const body = await readJson(c);
    const asked = z.object({ request: z.object({ mode: RunModeSchema }) }).safeParse(body);
    if (asked.success && asked.data.request.mode !== 'mock') throw new Refusal('MODE_DISABLED');
    return parse(body, schema);
  };

  const readId = (c: Request): Uuid => {
    const id = z.uuid().safeParse(c.req.param('id'));
    if (!id.success) throw new Refusal('INVALID_INPUT', 404);
    return id.data;
  };

  const requireAccount = async (c: Request): Promise<StoredAccount & SignedIn> => {
    const person = await auth.find(c.req.raw.headers);
    const account = person && (await findAccount(pool, person.accountId));
    if (!account) throw new Refusal('NOT_SIGNED_IN');
    return { ...account, ...person };
  };

  const requireAdmin = async (c: Request): Promise<StoredAccount & SignedIn> => {
    const account = await requireAccount(c);
    if (account.role !== 'admin') throw new Refusal('FORBIDDEN');
    return account;
  };

  const describeAccount = async (account: StoredAccount & SignedIn): Promise<Account> => {
    const consents = await listConsents(pool, account.id);
    const consent = consents.findLast(({ revokedAt }) => revokedAt === null);
    return {
      id: account.id,
      displayName: account.displayName,
      role: account.role,
      mode: 'mock',
      epoch: account.epoch,
      consent: consent ? toConsent(consent) : null,
      credits: toBalance(await readCredits(pool, account.id, 0)),
    };
  };

  const signIn = async (c: Request, email: string, password: string): Promise<Response> => {
    const cookies = await auth.signIn(email, password);
    // NOT_SIGNED_IN would ask the person to do what they just did.
    if (!cookies) throw new Refusal('INVALID_INPUT');
    const cookie = cookies.map((line) => line.split(';')[0]).join('; ');
    const person = await auth.find(new Headers({ cookie }));
    const account = person && (await findAccount(pool, person.accountId));
    if (!account) throw new Refusal('INVALID_INPUT');
    const body = await describeAccount({ ...account, ...person });
    for (const line of cookies) c.header('Set-Cookie', line, { append: true });
    return c.json(body);
  };

  const clearSession = async (c: Request): Promise<void> => {
    for (const line of await auth.signOut(c.req.raw.headers)) {
      c.header('Set-Cookie', line, { append: true });
    }
  };

  const fail = (c: Request, error: unknown): Response => {
    const { code, status } = toRefusal(error);
    if (code === 'SERVER_FAILED') {
      log('request', { requestId: c.get('requestId'), ...describeError(error), code });
    }
    c.set('error', code);
    return c.json(errorData(code, c.get('requestId')), status);
  };
  api.onError((error, c) => fail(c, error));
  api.notFound((c) => fail(c, new Refusal('INVALID_INPUT', 404)));

  api.use(async (c, next) => {
    const requestId: Uuid = randomUUID();
    const start = performance.now();
    c.set('requestId', requestId);
    c.header('X-Request-Id', requestId);
    c.header('Cache-Control', 'no-store');
    await next();
    const code = c.get('error') as string | undefined;
    log('request', {
      requestId,
      method: c.req.method,
      route: routePath(c, -1),
      status: c.res.status,
      milliseconds: Math.round(performance.now() - start),
      ...(code && { code }),
    });
  });
  api.use(secureHeaders());

  // A website could reach this server under a name of its own that leads to 127.0.0.1.
  api.use(async (c, next) => {
    const host = c.req.header('host') ?? '';
    if (!options.hosts.includes(host)) throw new Refusal('FORBIDDEN');
    const origin = c.req.header('origin');
    const changes = !['GET', 'HEAD'].includes(c.req.method);
    // Browsers send the origin with every change. A program that sends none is refused as well.
    if (origin === undefined ? changes : origin !== `http://${host}`) {
      throw new Refusal('FORBIDDEN');
    }
    if (origin === undefined && c.req.header('sec-fetch-site') === 'cross-site') {
      throw new Refusal('FORBIDDEN');
    }
    await next();
  });
  api.use(
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: () => {
        throw new Refusal('INVALID_INPUT', 400);
      },
    }),
  );

  const routes = api.basePath('/api/v1');

  routes.post('/auth/invite/redeem', async (c) => {
    await limitAttempts(LIMITS.redeem, ANYONE);
    const body = await readBody(c, RedeemInviteRequestSchema);
    const email = body.email.toLowerCase();
    if (!isSyntheticAddress(email)) throw new Refusal('INVALID_INPUT');
    await redeemInvite(authPool, {
      tokenHash: hashInvite(body.invite),
      accountId: randomUUID(),
      epoch: randomUUID(),
      displayName: body.displayName,
      email,
      passwordHash: await hashPassword(body.password),
      consentVersion: body.consentVersion,
      displayedLocale: body.displayedLocale,
    });
    return signIn(c, email, body.password);
  });

  routes.post('/auth/sign-in', async (c) => {
    const { email, password } = await readBody(c, SignInRequestSchema);
    await limitAttempts(LIMITS.signIn, ANYONE);
    // No account can have another address, so nothing about it is stored, not even its hash.
    if (!isSyntheticAddress(email.toLowerCase())) throw new Refusal('INVALID_INPUT');
    await limitAttempts(LIMITS.signInAddress, email.toLowerCase());
    return signIn(c, email, password);
  });

  routes.post('/auth/sign-out', async (c) => {
    await clearSession(c);
    return c.body(null, 204);
  });

  routes.get('/me', async (c) => c.json(await describeAccount(await requireAccount(c))));

  routes.get('/me/data', async (c) => {
    const account = await requireAccount(c);
    const { entries } = await readCredits(pool, account.id);
    const data: AccountExport = {
      account: await describeAccount(account),
      email: account.email,
      consents: (await listConsents(pool, account.id)).map(toConsent),
      runs: (await listRuns(pool, account.id)).map(({ run, events }) => ({
        job: toJob(account.id, run),
        events: [...events],
      })),
      ledger: entries.map(toEntry),
      // The server stores none of these yet (P3-02).
      projects: [],
      notes: [],
      memoryConsents: [],
      files: [],
      artifacts: [],
    };
    return c.json(data);
  });

  routes.delete('/me/data', async (c) => {
    const account = await requireAccount(c);
    await deleteAccountData(pool, account.id);
    await clearSession(c);
    return c.body(null, 204);
  });

  routes.get('/models', async (c) => {
    await requireAccount(c);
    return c.json(await executor.listModels());
  });

  routes.get('/credits', async (c) => {
    const account = await requireAccount(c);
    const overview = await readCredits(pool, account.id, 100);
    const statement: CreditStatement = {
      balance: toBalance(overview),
      entries: overview.entries.map(toEntry),
      isPaused: overview.isPaused,
    };
    return c.json(statement);
  });

  routes.post('/estimates', async (c) => {
    const account = await requireAccount(c);
    await limitAttempts(LIMITS.estimate, account.id);
    const { request, epoch } = await readTask(c, CreateEstimateRequestSchema);
    const { worstCase, totalSeconds, warnings, ...quote } = await executor.quote(request);
    const { maxCharge } = request;
    if (maxCharge.kind !== 'simulated' || maxCharge.simulatedCredits < worstCase) {
      throw new Refusal('QUOTA_EXCEEDED');
    }
    const estimateId: Uuid = randomUUID();
    const expiresAt = await saveEstimate(pool, {
      id: estimateId,
      ownerId: account.id,
      epoch,
      payloadHash: payloadHash(request),
      worstCase,
      priceVersion: quote.priceVersion,
      // Not `limits.timeoutSeconds`, which is the longest silence of one answer.
      timeoutSeconds: totalSeconds,
      lifetimeSeconds: estimateSeconds,
    });
    const { balance } = await readCredits(pool, account.id, 0);
    const estimate: Estimate = {
      ...quote,
      estimateId,
      epoch,
      mode: 'mock',
      worstCaseCharge: { kind: 'simulated', simulatedCredits: worstCase },
      expiresAt: expiresAt.toISOString(),
      warnings: [
        ...new Set([
          ...warnings,
          ...(balance.available < worstCase ? ['low_balance' as const] : []),
        ]),
      ],
    };
    return c.json(estimate, 201);
  });

  routes.post('/runs', async (c) => {
    const account = await requireAccount(c);
    await limitAttempts(LIMITS.run, account.id);
    const { request, estimateId, epoch } = await readTask(c, CreateRunRequestSchema);
    const { run, isNew } = await reserveRun(pool, {
      id: randomUUID(),
      reservationId: randomUUID(),
      ownerId: account.id,
      epoch,
      clientRequestId: request.clientRequestId,
      payloadHash: payloadHash(request),
      estimateId,
      taskType: request.taskType,
    });
    // The reservation is stored. Only now may the work begin. A repeated request also starts a run
    // that was stored although the first answer was a fault. The runner starts each run once.
    if (run.status === 'queued') runner.start(account.id, run, request);
    return c.json(toJob(account.id, run), isNew ? 201 : 200);
  });

  routes.get('/runs/:id', async (c) => {
    const { id } = await requireAccount(c);
    return c.json(toJob(id, await findRun(pool, id, readId(c))));
  });

  routes.get('/runs/:id/events', async (c) => {
    const { id } = await requireAccount(c);
    const runId = readId(c);
    const afterSeq = z.coerce
      .number()
      .int()
      .nonnegative()
      .safeParse(c.req.header('last-event-id') ?? 0);
    if (!afterSeq.success) throw new Refusal('INVALID_INPUT');
    // Before the stream starts, because later its status can no longer change.
    await findRun(pool, id, runId);
    return streamSSE(
      c,
      async (stream) => {
        const closed = new AbortController();
        stream.onAbort(() => closed.abort());
        for await (const event of runner.follow(id, runId, afterSeq.data, closed.signal)) {
          if (event) await stream.writeSSE({ id: String(event.seq), data: JSON.stringify(event) });
          else await stream.write(': still here\n\n');
        }
      },
      // The client connects again and continues after the last event it has.
      async (error) => log('request', { requestId: c.get('requestId'), ...describeError(error) }),
    );
  });

  routes.post('/runs/:id/cancel', async (c) => {
    const { id } = await requireAccount(c);
    return c.json(toJob(id, await runner.cancel(id, readId(c))));
  });

  routes.post('/runs/:id/decision', async (c) => {
    const { id } = await requireAccount(c);
    const runId = readId(c);
    const decision = await readBody(c, DecideActionRequestSchema);
    return c.json(toJob(id, await runner.decide(id, runId, decision)));
  });

  routes.get('/admin/beta/spend', async (c) => {
    const spend: BetaSpend = await readSpend(pool, (await requireAdmin(c)).id);
    return c.json(spend);
  });

  routes.post('/admin/beta/pause', async (c) => {
    const { id } = await requireAdmin(c);
    const { isPaused } = await readBody(c, PauseRequestSchema);
    await setPaused(pool, id, isPaused);
    const spend: BetaSpend = await readSpend(pool, id);
    return c.json(spend);
  });

  routes.post('/admin/beta/invites', async (c) => {
    const { id: adminId } = await requireAdmin(c);
    const { credits, expiresAt } = await readBody(c, CreateInviteRequestSchema);
    const lifetime = Date.parse(expiresAt) - Date.now();
    const { limit } = await readSpend(pool, adminId);
    if (lifetime <= 0 || lifetime > MAX_INVITE_DAYS * 86_400_000 || credits > limit) {
      throw new Refusal('INVALID_INPUT');
    }
    const id: Uuid = randomUUID();
    const invite = randomBytes(32).toString('base64url');
    await createInvite(authPool, adminId, {
      id,
      tokenHash: hashInvite(invite),
      role: 'tester',
      credits,
      expiresAt: new Date(expiresAt),
    });
    const created: CreatedInvite = { id, invite, expiresAt };
    return c.json(created, 201);
  });

  const { page } = options;
  if (page) {
    api.get('*', (c) => {
      const file = page.get(c.req.path);
      if (!file) throw new Refusal('INVALID_INPUT', 404);
      c.header('Content-Security-Policy', PAGE_POLICY);
      c.header('Content-Type', file.type);
      return c.body(file.content);
    });
  }

  return api;
};
