import {
  EXPORT_EXPLANATIONS,
  EXPORT_REAL_RUNS,
  AiHubError,
  CreateEstimateRequestSchema,
  CreateInviteRequestSchema,
  CreateProjectRequestSchema,
  CreateRunRequestSchema,
  DecideActionRequestSchema,
  DeleteItemRequestSchema,
  idempotencyPayload,
  LocaleSchema,
  MAX_STORED_BYTES,
  MAX_UPLOAD_BYTES,
  PauseRequestSchema,
  RedeemInviteRequestSchema,
  ReserveRequestSchema,
  RunModeSchema,
  SaveInstructionRequestSchema,
  SaveNoteRequestSchema,
  SendFeedbackRequestSchema,
  SetMemoryConsentRequestSchema,
  SetStatisticsConsentRequestSchema,
  SettleHeldRequestSchema,
  SignInRequestSchema,
  SuggestModelRequestSchema,
  UploadFileRequestSchema,
  type Account,
  type AccountExport,
  type ArtifactPreview,
  type BudgetStatus,
  type ConsentRecord,
  type CreatedInvite,
  type CreditStatement,
  type Estimate,
  type FeedbackList,
  type HeldReservationList,
  type InviteList,
  type Job,
  type LedgerEntry,
  type Library,
  type OwnFeedbackList,
  type StatisticsSummary,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import {
  createInvite,
  createProject,
  deleteAccountData,
  deleteFeedback,
  exportOwnFeedback,
  deleteItem,
  deleteRunContent,
  findAccount,
  findRun,
  hashInvite,
  listConsents,
  listFeedback,
  listHeld,
  listInvites,
  listOwnFeedback,
  listOwnStatistics,
  listRuns,
  listStatisticsConsents,
  pauseRuns,
  readBudget,
  readCredits,
  readDownload,
  readLibrary,
  readLibraryContents,
  readPreview,
  readStatistics,
  redeemInvite,
  reserveRequestId,
  reserveRun,
  revokeInvite,
  saveEstimate,
  saveFeedback,
  saveInstruction,
  saveNote,
  saveUpload,
  setMemoryConsent,
  setStatisticsConsent,
  settleHeld,
  StorageError,
  takeAttempt,
  type CreditOverview,
  type LibraryChange,
  type Pool,
  type StoredAccount,
  type StoredConsent,
  type StoredLibrary,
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
import { contextNeedOf } from './context.ts';
import { errorData, Refusal, refusalData, toRefusal } from './errors.ts';
import type { RunExecutor } from './executor.ts';
import { checkUpload, downloadHeaders, requireStorable } from './files.ts';
import { describeError, type Log } from './log.ts';
import type { Maintenance } from './maintenance.ts';
import { PAGE_POLICY, type Page } from './page.ts';
import { addRealRoutes } from './real-routes.ts';
import type { RealConnection } from './real.ts';
import { toArtifact, type Runner } from './runner.ts';

export interface AppOptions {
  readonly app: Pool;
  readonly authPool: Pool;
  readonly auth: Auth;
  readonly executor: RunExecutor;
  readonly runner: Runner;
  readonly maintenance: Pick<Maintenance, 'stopWithoutAccess' | 'stopAll' | 'resumeAll'>;
  readonly log: Log;
  /** Host names of this server with its port. Only a page from the same one may use it. */
  readonly hosts: readonly string[];
  /** The interface that this server delivers, if there is one. */
  readonly page?: Page | undefined;
  readonly estimateSeconds?: number;
  /** Without it, there is no route for real calls. */
  readonly real?: RealConnection | undefined;
}

export interface Variables {
  requestId: Uuid;
  error: string;
}
export type Request = Context<{ Variables: Variables }>;

const MAX_BODY_BYTES = 256 * 1024;
/** Only for uploads: the largest file in Base64, and room for its name and the other fields. */
const MAX_UPLOAD_BODY_BYTES = 4 * Math.ceil(MAX_UPLOAD_BYTES / 3) + 4 * 1024;
const UPLOAD_PATH = /^\/api\/v1\/projects\/[^/]+\/files$/;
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
  library: { scope: 'library', max: 240, windowSeconds: 60 },
  requestId: { scope: 'request-id', max: 240, windowSeconds: 60 },
} as const;

/** Decided for this test phase (ADR-013), so it is not part of the contract. */
const isSyntheticAddress = (email: string): boolean => email.endsWith('.test');

const toConsent = (consent: StoredConsent): ConsentRecord => ({
  consentVersion: consent.consentVersion,
  displayedLocale: LocaleSchema.parse(consent.displayedLocale),
  grantedAt: consent.grantedAt.toISOString(),
  revokedAt: consent.revokedAt?.toISOString() ?? null,
});

const toLibrary = (ownerId: Uuid, stored: StoredLibrary): Library => {
  const { memoryRevision, storedBytes } = stored;
  return {
    projects: stored.projects.map(({ createdAt, updatedAt, ...project }) => ({
      ...project,
      createdAt: createdAt.toISOString(),
      updatedAt: updatedAt.toISOString(),
    })),
    notes: stored.notes.map(({ createdAt, updatedAt, ...note }) => ({
      ...note,
      createdAt: createdAt.toISOString(),
      updatedAt: updatedAt.toISOString(),
    })),
    instructions: stored.instructions.map(({ createdAt, updatedAt, ...instruction }) => ({
      ...instruction,
      createdAt: createdAt.toISOString(),
      updatedAt: updatedAt.toISOString(),
    })),
    files: stored.files.map(({ createdAt, ...file }) => ({
      ...file,
      createdAt: createdAt.toISOString(),
    })),
    artifacts: stored.artifacts.map((artifact) => toArtifact(ownerId, artifact)),
    memoryConsents: stored.memoryConsents.map((consent) => ({
      purpose: 'project_memory',
      ...toConsent(consent),
    })),
    memoryRevision,
    storedBytes,
    maxStoredBytes: MAX_STORED_BYTES,
  };
};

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
  mode: run.mode,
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
  const { app: pool, authPool, auth, executor, runner, maintenance, log } = options;
  const { estimateSeconds = 300 } = options;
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

  const readId = (c: Request, name = 'id'): Uuid => {
    const id = z.uuid().safeParse(c.req.param(name));
    if (!id.success) throw new Refusal('INVALID_INPUT', 404);
    return id.data;
  };

  const requireAccount = async (c: Request): Promise<StoredAccount & SignedIn> => {
    const person = await auth.find(c.req.raw.headers);
    const account = person && (await findAccount(pool, person.accountId));
    if (!account) throw new Refusal('NOT_SIGNED_IN');
    return { ...account, ...person };
  };

  /** For what belongs to a new task but stores nothing that would refuse it in its transaction. */
  const requireActive = async (c: Request): Promise<StoredAccount & SignedIn> => {
    const account = await requireAccount(c);
    if (account.access.state !== 'active') throw new StorageError('access_ended');
    return account;
  };

  /** For every change below /projects, /files, /artifacts, /instructions, /consents and /feedback. */
  const requireOwner = async (c: Request): Promise<Uuid> => {
    const { id } = await requireAccount(c);
    await limitAttempts(LIMITS.library, id);
    return id;
  };

  /** The deletion is stored. Runs that were given what is deleted now end. */
  const answerChange = async (
    c: Request,
    ownerId: Uuid,
    change: Promise<LibraryChange>,
  ): Promise<Response> => {
    const { library, revokedRunIds } = await change;
    runner.halt(revokedRunIds);
    return c.json(toLibrary(ownerId, library));
  };

  const requireAdmin = async (c: Request): Promise<StoredAccount & SignedIn> => {
    const account = await requireAccount(c);
    if (account.role !== 'admin' || account.access.state !== 'active') {
      throw new Refusal('FORBIDDEN');
    }
    return account;
  };

  const describeAccount = async (account: StoredAccount & SignedIn): Promise<Account> => {
    const consents = await listConsents(pool, account.id);
    const isActive = ({ revokedAt }: StoredConsent): boolean => revokedAt === null;
    const consent = consents.findLast(isActive);
    const statistics = (await listStatisticsConsents(pool, account.id)).findLast(isActive);
    return {
      id: account.id,
      displayName: account.displayName,
      role: account.role,
      mode: 'mock',
      epoch: account.epoch,
      consent: consent ? toConsent(consent) : null,
      credits: toBalance(await readCredits(pool, account.id, 0)),
      access: account.access,
      statisticsConsent: statistics ? toConsent(statistics) : null,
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
    const refusal = toRefusal(error);
    const { code, status } = refusal;
    if (code === 'SERVER_FAILED') {
      log('request', { requestId: c.get('requestId'), ...describeError(error), code });
    }
    c.set('error', code);
    return c.json(refusalData(refusal, c.get('requestId')), status);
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
  const limitBody = (maxSize: number) =>
    bodyLimit({
      maxSize,
      onError: () => {
        throw new Refusal('INVALID_INPUT', 400);
      },
    });
  const limitNormal = limitBody(MAX_BODY_BYTES);
  const limitUpload = limitBody(MAX_UPLOAD_BODY_BYTES);
  api.use((c, next) =>
    (c.req.method === 'POST' && UPLOAD_PATH.test(c.req.path) ? limitUpload : limitNormal)(c, next),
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
    const include = c.req.queries('include') ?? [];
    const withExplanations = include.includes(EXPORT_EXPLANATIONS);
    const withReal = include.includes(EXPORT_REAL_RUNS);
    // Anything else, and also the same one twice.
    if (include.length !== Number(withExplanations) + Number(withReal)) {
      throw new Refusal('INVALID_INPUT');
    }
    const { entries } = await readCredits(pool, account.id);
    const { library, contentOf } = await readLibraryContents(pool, account.id);
    const { projects, notes, instructions, memoryConsents, files, artifacts } = toLibrary(
      account.id,
      library,
    );
    const contentBase64 = ({ id }: { readonly id: Uuid }): string =>
      contentOf.get(id)?.toString('base64') ?? '';
    const data: AccountExport = {
      account: await describeAccount(account),
      email: account.email,
      consents: (await listConsents(pool, account.id)).map(toConsent),
      runs: (await listRuns(pool, account.id, { withReal })).map(({ run, events }) => ({
        job: toJob(account.id, run),
        events: [...events],
      })),
      ledger: entries.map(toEntry),
      projects,
      notes,
      memoryConsents,
      instructions,
      files: files.map((file) => ({ file, contentBase64: contentBase64(file) })),
      artifacts: artifacts.map((artifact) => ({
        artifact,
        contentBase64: contentBase64(artifact),
      })),
      statisticsConsents: (await listStatisticsConsents(pool, account.id)).map(toConsent),
      statistics: await listOwnStatistics(pool, account.id),
      feedback: withExplanations
        ? await exportOwnFeedback(pool, account.id)
        : await listOwnFeedback(pool, account.id),
    };
    return c.json(data);
  });

  routes.delete('/me/data', async (c) => {
    const account = await requireAccount(c);
    await deleteAccountData(pool, account.id);
    await clearSession(c);
    return c.body(null, 204);
  });

  routes.get('/library', async (c) => {
    const { id } = await requireAccount(c);
    return c.json(toLibrary(id, await readLibrary(pool, id)));
  });

  routes.post('/projects', async (c) => {
    const ownerId = await requireOwner(c);
    const project = await readBody(c, CreateProjectRequestSchema);
    requireStorable(project.title);
    return answerChange(c, ownerId, createProject(pool, { ownerId, ...project }));
  });

  routes.delete('/projects/:id', async (c) => {
    const ownerId = await requireOwner(c);
    const id = readId(c);
    const { epoch } = await readBody(c, DeleteItemRequestSchema);
    return answerChange(c, ownerId, deleteItem(pool, { ownerId, epoch, kind: 'project', id }));
  });

  routes.put('/projects/:id/notes/:noteId', async (c) => {
    const ownerId = await requireOwner(c);
    const [projectId, id] = [readId(c), readId(c, 'noteId')];
    const note = await readBody(c, SaveNoteRequestSchema);
    requireStorable(note.text);
    return answerChange(c, ownerId, saveNote(pool, { ownerId, id, projectId, ...note }));
  });

  routes.delete('/projects/:id/notes/:noteId', async (c) => {
    const ownerId = await requireOwner(c);
    const [projectId, id] = [readId(c), readId(c, 'noteId')];
    const { epoch } = await readBody(c, DeleteItemRequestSchema);
    const note = { ownerId, epoch, kind: 'note', id, projectId } as const;
    return answerChange(c, ownerId, deleteItem(pool, note));
  });

  routes.post('/projects/:id/files', async (c) => {
    const ownerId = await requireOwner(c);
    const projectId = readId(c);
    const upload = await readBody(c, UploadFileRequestSchema);
    const { id, name: displayName, memoryRevision, epoch } = upload;
    const file = { ownerId, epoch, id, projectId, displayName, memoryRevision };
    return answerChange(c, ownerId, saveUpload(pool, { ...file, ...checkUpload(upload) }));
  });

  routes.put('/consents/project-memory', async (c) => {
    const ownerId = await requireOwner(c);
    const decision = await readBody(c, SetMemoryConsentRequestSchema);
    requireStorable(decision.consentVersion);
    return answerChange(c, ownerId, setMemoryConsent(pool, { ownerId, ...decision }));
  });

  routes.put('/consents/usage-statistics', async (c) => {
    const account = await requireAccount(c);
    await limitAttempts(LIMITS.library, account.id);
    const decision = await readBody(c, SetStatisticsConsentRequestSchema);
    requireStorable(decision.consentVersion);
    await setStatisticsConsent(pool, { ownerId: account.id, ...decision });
    return c.json(await describeAccount(account));
  });

  routes.get('/feedback', async (c) => {
    const { id } = await requireAccount(c);
    const list: OwnFeedbackList = { feedback: (await listOwnFeedback(pool, id)).reverse() };
    return c.json(list);
  });

  routes.post('/feedback', async (c) => {
    const ownerId = await requireOwner(c);
    const sent = await readBody(c, SendFeedbackRequestSchema);
    requireStorable(sent.text, sent.consentVersion);
    const { feedback, isNew } = await saveFeedback(pool, { ownerId, ...sent });
    return c.json(feedback, isNew ? 201 : 200);
  });

  routes.delete('/feedback/:id', async (c) => {
    const ownerId = await requireOwner(c);
    const id = readId(c);
    const { epoch } = await readBody(c, DeleteItemRequestSchema);
    await deleteFeedback(pool, { ownerId, epoch, id });
    return c.body(null, 204);
  });

  routes.delete('/files/:id', async (c) => {
    const ownerId = await requireOwner(c);
    const id = readId(c);
    const { epoch } = await readBody(c, DeleteItemRequestSchema);
    return answerChange(c, ownerId, deleteItem(pool, { ownerId, epoch, kind: 'file', id }));
  });

  routes.delete('/artifacts/:id', async (c) => {
    const ownerId = await requireOwner(c);
    const id = readId(c);
    const { epoch } = await readBody(c, DeleteItemRequestSchema);
    return answerChange(c, ownerId, deleteItem(pool, { ownerId, epoch, kind: 'artifact', id }));
  });

  routes.put('/instructions/:id', async (c) => {
    const ownerId = await requireOwner(c);
    const id = readId(c);
    const instruction = await readBody(c, SaveInstructionRequestSchema);
    requireStorable(instruction.title);
    requireStorable(instruction.text);
    return answerChange(c, ownerId, saveInstruction(pool, { ownerId, id, ...instruction }));
  });

  routes.delete('/instructions/:id', async (c) => {
    const ownerId = await requireOwner(c);
    const id = readId(c);
    const { epoch } = await readBody(c, DeleteItemRequestSchema);
    return answerChange(c, ownerId, deleteItem(pool, { ownerId, epoch, kind: 'instruction', id }));
  });

  const download = async (c: Request, kind: 'file' | 'artifact'): Promise<Response> => {
    const { id } = await requireAccount(c);
    const { displayName, content } = await readDownload(pool, id, kind, readId(c));
    for (const [name, value] of Object.entries(downloadHeaders(displayName))) c.header(name, value);
    return c.body(new Uint8Array(content));
  };
  routes.get('/files/:id/download', (c) => download(c, 'file'));
  routes.get('/artifacts/:id/download', (c) => download(c, 'artifact'));

  routes.get('/artifacts/:id/preview', async (c) => {
    const { id } = await requireAccount(c);
    const preview: ArtifactPreview = await readPreview(pool, id, readId(c));
    return c.json(preview);
  });

  routes.get('/models', async (c) => {
    await requireAccount(c);
    return c.json(await executor.listModels());
  });

  routes.post('/models/suggestion', async (c) => {
    await requireActive(c);
    const wanted = await readBody(c, SuggestModelRequestSchema);
    if (wanted.mode !== 'mock') throw new Refusal('MODE_DISABLED');
    return c.json(await executor.suggestModel(wanted));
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
    const context = contextNeedOf(request);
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
      context,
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

  // Sent before a page stores a question, so that a refused one is never written there. The start
  // decides it again. An ID of somebody else is as good as an unused one.
  routes.post('/requests', async (c) => {
    const { id: ownerId } = await requireAccount(c);
    await limitAttempts(LIMITS.requestId, ownerId);
    const { clientRequestId, kind, epoch } = await readBody(c, ReserveRequestSchema);
    const isTemporary = kind === 'temporary';
    await reserveRequestId(pool, { ownerId, epoch, clientRequestId, isTemporary });
    return c.body(null, 204);
  });

  routes.post('/runs', async (c) => {
    const account = await requireAccount(c);
    await limitAttempts(LIMITS.run, account.id);
    const { request, estimateId, epoch } = await readTask(c, CreateRunRequestSchema);
    // Asked before the reservation, whose locks may not wait for a list of models. A run that this
    // request has created before is returned all the same.
    const refusal = await executor.requireSuggested(request).then(
      () => undefined,
      (error: unknown) => {
        if (error instanceof AiHubError) return error;
        throw error;
      },
    );
    const { run, isNew, alerts } = await reserveRun(pool, {
      id: randomUUID(),
      reservationId: randomUUID(),
      ownerId: account.id,
      epoch,
      clientRequestId: request.clientRequestId,
      payloadHash: payloadHash(request),
      estimateId,
      taskType: request.taskType,
      isTemporary: request.isTemporary ?? false,
      context: contextNeedOf(request),
      refusal,
    });
    for (const count of alerts) log('budget.alert', { count });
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
    const { contentDeletedAt } = await findRun(pool, id, runId);
    if (contentDeletedAt) throw new StorageError('content_deleted');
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

  // Only for a temporary run that has ended. The page sends it once it has the whole answer.
  routes.delete('/runs/:id/content', async (c) => {
    const { id } = await requireAccount(c);
    await deleteRunContent(pool, id, readId(c));
    return c.body(null, 204);
  });

  routes.post('/runs/:id/cancel', async (c) => {
    const { id } = await requireAccount(c);
    return c.json(toJob(id, await runner.cancel(id, readId(c))));
  });

  routes.post('/runs/:id/pause', async (c) => {
    const { id } = await requireActive(c);
    return c.json(toJob(id, await runner.pause(id, readId(c))));
  });

  routes.post('/runs/:id/resume', async (c) => {
    const { id } = await requireAccount(c);
    return c.json(toJob(id, await runner.resume(id, readId(c))));
  });

  routes.post('/runs/:id/decision', async (c) => {
    const { id } = await requireAccount(c);
    const runId = readId(c);
    const decision = await readBody(c, DecideActionRequestSchema);
    return c.json(toJob(id, await runner.decide(id, runId, decision)));
  });

  const answerBudget = async (c: Request, adminId: Uuid): Promise<Response> => {
    const budget: BudgetStatus = await readBudget(pool, adminId);
    // Reading can find a difference and pause, which stops real calls too.
    if (budget.pauseReason !== null) runner.stopReal();
    return c.json(budget);
  };

  routes.get('/admin/beta/budget', async (c) => answerBudget(c, (await requireAdmin(c)).id));

  routes.post('/admin/beta/pause', async (c) => {
    const { id } = await requireAdmin(c);
    const { isPaused } = await readBody(c, PauseRequestSchema);
    if (isPaused) {
      await pauseRuns(pool, id);
      runner.stopReal();
    } else await maintenance.resumeAll(id);
    return answerBudget(c, id);
  });

  routes.post('/admin/beta/stop', async (c) => {
    const { id } = await requireAdmin(c);
    const budget: BudgetStatus = await maintenance.stopAll(id);
    return c.json(budget);
  });

  const answerHeld = async (c: Request, adminId: Uuid): Promise<Response> => {
    const held: HeldReservationList = { reservations: await listHeld(pool, adminId) };
    return c.json(held);
  };

  routes.get('/admin/beta/held', async (c) => answerHeld(c, (await requireAdmin(c)).id));

  routes.post('/admin/beta/held/:id/settle', async (c) => {
    const { id: adminId } = await requireAdmin(c);
    const id = readId(c);
    const { usedCredits } = await readBody(c, SettleHeldRequestSchema);
    await settleHeld(pool, adminId, id, usedCredits);
    return answerHeld(c, adminId);
  });

  routes.get('/admin/beta/statistics', async (c) => {
    const summary: StatisticsSummary = await readStatistics(pool, (await requireAdmin(c)).id);
    return c.json(summary);
  });

  routes.get('/admin/beta/feedback', async (c) => {
    const list: FeedbackList = { feedback: await listFeedback(pool, (await requireAdmin(c)).id) };
    return c.json(list);
  });

  const answerInvites = async (c: Request, adminId: Uuid): Promise<Response> => {
    const list: InviteList = { invites: await listInvites(pool, adminId) };
    return c.json(list);
  };

  routes.get('/admin/beta/invites', async (c) => answerInvites(c, (await requireAdmin(c)).id));

  routes.post('/admin/beta/invites/:id/revoke', async (c) => {
    const { id } = await requireAdmin(c);
    await revokeInvite(pool, id, readId(c));
    await maintenance.stopWithoutAccess();
    return answerInvites(c, id);
  });

  routes.post('/admin/beta/invites', async (c) => {
    const { id: adminId } = await requireAdmin(c);
    const { credits, expiresAt } = await readBody(c, CreateInviteRequestSchema);
    const lifetime = Date.parse(expiresAt) - Date.now();
    const { limit } = await readBudget(pool, adminId);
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

  // They exist only on a server that was started for real calls (ADR-027).
  if (options.real) {
    addRealRoutes(routes, {
      app: pool,
      connection: options.real,
      runner,
      log,
      estimateSeconds,
      requireAccount,
      requireAdmin,
      readBody,
      readId,
      limitEstimate: (id) => limitAttempts(LIMITS.estimate, id),
      limitRun: (id) => limitAttempts(LIMITS.run, id),
      payloadHash,
      toJob,
    });
  }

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
