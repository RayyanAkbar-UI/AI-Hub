import {
  AiHubError,
  simulatedCredits,
  type Account,
  type ArtifactPreview,
  type CreatedInvite,
  type Job,
  type RunEvent,
  type TaskRequest,
  type Usage,
  type Uuid,
} from '@ai-hub/contracts';
import { siteClaimsOf } from '@ai-hub/fixtures';
import type { ActResult, BrowserWorker } from '@ai-hub/orchestrator';
import { createPool } from '@ai-hub/storage';
import { startCluster, type Cluster } from '@ai-hub/storage/test-cluster';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { join } from 'node:path';
import type { EventBody, ExecutionResult, RunExecutor } from '../src/executor.ts';
import { createLog } from '../src/log.ts';
import type { RealConnection } from '../src/real.ts';
import { startServer, type RunningServer } from '../src/server.ts';
import { setUp } from '../src/setup.ts';
import type { RealStep } from './pretended-adapter.ts';

export const usage = (credits: number): Usage => ({
  providerRequestId: null,
  reportedAt: new Date().toISOString(),
  inputTokens: null,
  outputTokens: null,
  reasoningTokens: null,
  cachedInputTokens: null,
  toolCharge: null,
  totalCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(credits) },
  priceVersion: 'test-1',
  status: 'confirmed',
});

export const WORST_CASE = 10;

/** What the stand-in stores next to a file with this text. */
export const previewOf = (text: string): ArtifactPreview => ({
  sections: [{ title: null, blocks: [{ type: 'paragraph', text }] }],
  isPartial: false,
});

/** What a prompt makes the stand-in do. `wait` works until it is stopped. */
export type Script =
  | 'answer'
  | 'wait'
  | 'ignore-stop'
  | 'crash'
  | 'refuse'
  | 'too-expensive'
  | 'bad-event'
  | 'no-usage'
  | 'late-answer'
  | 'slow-cleanup'
  /** Repeats all that it was given from the project. */
  | 'echo'
  /** The same, then waits, ignores the stop, and says it once more before it completes. */
  | 'echo-twice'
  /** Says it once, waits, ignores the stop, and completes without another word. */
  | 'echo-end'
  /** Creates a file from the second word on. */
  | 'file'
  /** Waits before it creates the file. */
  | 'late-file';

export interface TestExecutor extends RunExecutor {
  readonly started: Uuid[];
  /** What each run was given from the project. */
  readonly given: Map<Uuid, Parameters<RunExecutor['run']>[0]['context']>;
  /** Runs whose `finally` has ended. */
  readonly cleaned: Uuid[];
  /** Those of them whose signal was already aborted when `finally` began. */
  readonly abortedFirst: Uuid[];
  /** Ends the runs that are still waiting, also those that ignored a stop. */
  readonly releaseAll: () => void;
}

/** Stands in for the orchestrator. It has no model and only follows a script. */
export const createTestExecutor = (): TestExecutor => {
  const started: Uuid[] = [];
  const cleaned: Uuid[] = [];
  const given: TestExecutor['given'] = new Map();
  const abortedFirst: Uuid[] = [];
  let released = Promise.withResolvers<undefined>();
  return {
    started,
    given,
    cleaned,
    abortedFirst,
    releaseAll: () => {
      released.resolve(undefined);
      released = Promise.withResolvers();
    },
    listModels: async () => ({
      models: [],
      sources: [{ name: 'Stand-in', mode: 'mock', unavailableReason: 'not_installed' }],
    }),
    suggestModel: async ({ preference }) => ({
      preference,
      modelId: null,
      reason: 'none_capable',
      answerCharge: null,
      capableModels: 0,
    }),
    requireSuggested: async () => undefined,
    quote: async ({ prompt }) => ({
      worstCase: simulatedCredits(WORST_CASE),
      priceVersion: 'test-1',
      limits: { maxOutputTokens: 100, maxSteps: 1, timeoutSeconds: 30 },
      // Those that a test ends itself must not be stopped before that.
      totalSeconds: /^(echo|late-file|wait kopi|wait rahasia)/.test(prompt) ? 60 : 1,
      breakdown: [],
      featureFlags: [],
      warnings: ['simulated'],
    }),
    run: async function* ({
      runId,
      request,
      signal,
      context,
      storeFile,
    }): AsyncGenerator<EventBody, ExecutionResult> {
      started.push(runId);
      given.set(runId, context);
      const release = released.promise;
      const [script] = request.prompt.split(' ') as [Script];
      const messageId: Uuid = randomUUID();
      const text = { kind: 'text.delta', payload: { messageId, text: request.prompt } } as never;
      const stopped = new Promise((resolve) => {
        if (signal.aborted) resolve(undefined);
        signal.addEventListener('abort', resolve, { once: true });
      });
      const done = (credits: number): ExecutionResult => ({
        status: 'completed',
        messageId,
        usage: { kind: 'confirmed', usage: usage(credits) },
      });
      try {
        switch (script) {
          case 'answer':
            yield text;
            return done(4);
          case 'wait':
            yield text;
            await stopped;
            return { status: 'cancelled', usage: { kind: 'none' } };
          case 'ignore-stop':
            yield text;
            await release;
            yield text;
            return done(4);
          case 'late-answer':
            await stopped;
            return done(4);
          case 'crash':
            throw new Error(`Unexpected: ${request.prompt}`);
          case 'refuse':
            return { status: 'failed', code: 'PROVIDER_FAILED', usage: { kind: 'none' } };
          case 'too-expensive':
            return done(WORST_CASE + 1);
          case 'bad-event':
          case 'slow-cleanup':
            yield { kind: 'text.delta', payload: { messageId, text: '' } } as never;
            return done(4);
          case 'echo':
          case 'echo-end':
          case 'echo-twice': {
            const seen = context.map((piece) => piece.text).join('\n') || 'nothing';
            const echo = { kind: 'text.delta', payload: { messageId, text: seen } } as const;
            yield echo;
            if (script === 'echo') return done(4);
            await release;
            if (script === 'echo-twice') yield echo;
            return done(4);
          }
          case 'late-file':
          case 'file': {
            if (script === 'late-file') await release;
            const content = request.prompt.slice(script.length + 1);
            const artifact = await storeFile({
              id: randomUUID(),
              displayName: 'laporan (uji).pdf',
              mime: 'application/pdf',
              extension: 'pdf',
              content: new TextEncoder().encode(content),
              preview: previewOf(content),
            });
            yield { kind: 'artifact.ready', payload: { artifact } };
            yield text;
            return done(4);
          }
          case 'no-usage':
            return { status: 'completed', messageId, usage: { kind: 'unknown' } };
        }
      } catch (error) {
        // Like the engine: a file that was refused ends the run, and nothing was used.
        if (!(error instanceof AiHubError)) throw error;
        const usage = { kind: 'none' } as const;
        return signal.aborted
          ? { status: 'cancelled', usage }
          : { status: 'failed', code: error.data.code, usage };
      } finally {
        if (signal.aborted) abortedFirst.push(runId);
        if (script === 'slow-cleanup') await release;
        cleaned.push(runId);
      }
    },
  };
};

export const SCREENSHOT = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

export interface FakeBrowser extends BrowserWorker {
  /** Every action that a browser was asked for, and `open`, `send` and `close`. */
  readonly calls: string[];
}

/**
 * Stands in for the browser, so that tests of the server need none. It believes the plan and knows
 * the texts of the practice site. The real one has its own tests in `workers/agent`.
 */
export const createFakeBrowser = (
  onAct?: (type: string, signal: AbortSignal) => Promise<ActResult | undefined> | undefined,
): FakeBrowser => {
  const calls: string[] = [];
  return {
    calls,
    isAvailable: () => true,
    open: async (signal) => {
      calls.push('open');
      let url = '';
      const act = async (type: string, result: () => ActResult): Promise<ActResult> => {
        calls.push(type);
        return (await onAct?.(type, signal)) ?? result();
      };
      return {
        act: (action) =>
          act(action.type, () => {
            if (action.type === 'open') ({ url } = action);
            if (action.type === 'follow_link')
              url += url.endsWith('/en') ? '/workshop' : 'lokakarya';
            if (action.type === 'screenshot') return { outcome: 'done', image: SCREENSHOT };
            if (action.type !== 'read') return { outcome: 'done' };
            const text = siteClaimsOf(url)
              .map(({ excerpt }) => excerpt)
              .join('\n');
            return { outcome: 'done', page: { url, title: 'Halaman', text } };
          }),
        prepareForm: async (button) => ({
          destination: `${url}/${url.includes('/en/') ? 'registration' : 'pendaftaran'}`,
          button,
          fields: [
            { label: 'Nama peserta', name: 'nama', value: 'Peserta Contoh', isHidden: false },
            { label: '', name: 'kegiatan', value: 'peta-kota', isHidden: true },
          ],
        }),
        sendForm: () =>
          act('send', () => {
            url += url.includes('/en/') ? '/registration' : '/pendaftaran';
            return { outcome: 'done' };
          }),
        close: async () => {
          calls.push('close');
        },
      };
    },
  };
};

/**
 * Learns the decision about an action and then does nothing until it is stopped, so that a test
 * can end the server between the decision and everything that follows from it.
 */
export const stuckAfterDecision = (engine: RunExecutor): RunExecutor => ({
  ...engine,
  run: async function* (input) {
    const steps = engine.run(input);
    try {
      for (;;) {
        const step = await steps.next();
        if (step.done) return step.value;
        if (step.value.kind === 'tool.decided') {
          await new Promise((resolve) => input.signal.addEventListener('abort', resolve));
          return { status: 'cancelled', usage: { kind: 'none' } };
        }
        yield step.value;
      }
    } finally {
      await steps.return({ status: 'cancelled', usage: { kind: 'unknown' } });
    }
  },
});

export const taskRequest = (prompt: string, changes: Partial<TaskRequest> = {}): TaskRequest => ({
  clientRequestId: randomUUID(),
  modelId: 'test-model',
  mode: 'mock',
  taskType: 'ask',
  prompt,
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(100) },
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: [], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'auto' },
  ...changes,
});

/** A browser with one page and one session. */
export class Browser {
  readonly #server: () => RunningServer;
  cookie = '';

  get origin(): string {
    return this.#server().origin;
  }

  constructor(server: () => RunningServer) {
    this.#server = server;
  }

  async send(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const response = await fetch(`${this.#server().origin}/api/v1${path}`, {
      method,
      headers: {
        ...(method !== 'GET' && { origin: this.#server().origin }),
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...(this.cookie && { cookie: this.cookie }),
        ...headers,
      },
      ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    const cookies = response.headers.getSetCookie();
    if (cookies.length > 0) {
      this.cookie = cookies
        .filter((line) => !/max-age=0/i.test(line))
        .map((line) => line.split(';')[0])
        .join('; ');
    }
    return response;
  }

  async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await this.send(method, path, body);
    if (!response.ok)
      throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    return (await response.json()) as T;
  }

  /** Reads an event stream to its end. */
  async events(runId: Uuid, afterSeq?: number): Promise<RunEvent[]> {
    const response = await this.send(
      'GET',
      `/runs/${runId}/events`,
      undefined,
      afterSeq === undefined ? {} : { 'last-event-id': String(afterSeq) },
    );
    return (await response.text())
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)) as RunEvent);
  }
}

export interface Person extends Browser {
  readonly account: Account;
  readonly email: string;
  readonly password: string;
}

export interface HeldRun {
  /** How many transactions wait for a lock. */
  readonly countWaiting: () => Promise<number>;
  readonly release: () => Promise<void>;
}

export interface TestServer {
  readonly cluster: Cluster;
  readonly env: Readonly<Record<string, string>>;
  readonly executor: TestExecutor;
  readonly log: string[];
  /** Counts rows with the rights of the owner, so that nothing stays hidden. */
  readonly count: (
    table: 'artifacts' | 'estimates' | 'reservations' | 'runs',
    person: Person,
  ) => Promise<number>;
  /** How many subjects have a counter of attempts, and the sum of all counters. */
  readonly countAttempts: () => Promise<{ readonly subjects: number; readonly total: number }>;
  /** Every row of every table as text, with the rights of the owner. */
  readonly dump: () => Promise<string>;
  readonly browser: () => Browser;
  readonly admin: Person;
  readonly addPerson: (credits?: number) => Promise<Person>;
  readonly invite: (credits?: number) => Promise<CreatedInvite>;
  readonly restart: () => Promise<void>;
  /**
   * Lets a separate process serve while `work` runs, and then kills it without a warning. The
   * promise resolves when the normal server is back on the same database.
   */
  /** Breaks the next transaction of the app role that sends `marker`, at its commit. */
  readonly breakNextCommit: (
    marker: string,
    moment: CommitFault,
    /** Runs between the commit and the loss of its answer. Only for `after` and `held`. */
    meanwhile?: () => Promise<unknown>,
  ) => void;
  /** Locks the row of a run, so that everything that wants to change it has to wait in turn. */
  readonly holdRun: (runId: Uuid) => Promise<HeldRun>;
  readonly crashDuring: (
    work: () => Promise<void>,
    executor?: 'stuck-engine' | 'engine',
    /** Starts it with a pretended provider that stands still at this step for ever. */
    realStep?: RealStep,
  ) => Promise<void>;
  readonly stop: () => Promise<void>;
}

const freePort = async (): Promise<number> => {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as { port: number };
  await new Promise((resolve) => probe.close(resolve));
  return port;
};

/** `held`: nothing is lost, but the server hears of the stored transaction only after `meanwhile`. */
export type CommitFault = 'before' | 'after' | 'held';

interface Fault {
  readonly marker: string;
  readonly moment: CommitFault;
  /** Runs after the database has stored the transaction and before the server loses its answer. */
  readonly meanwhile?: (() => Promise<unknown>) | undefined;
}

/**
 * Passes everything on to the database until it is told to break a connection: before the COMMIT
 * reaches the database, or after the database has answered it and before the server hears that. It
 * can also only hold back that answer for a while.
 */
const startFaultyRoute = async (databasePort: number) => {
  let armed: Fault | undefined;
  const sockets = new Set<Socket>();
  const route = createServer((server) => {
    const database = connect(databasePort, '127.0.0.1');
    let found: Fault | undefined;
    let isLastAnswer = false;
    const cut = (): void => {
      server.destroy();
      database.destroy();
    };
    for (const socket of [server, database]) {
      sockets.add(socket);
      socket.on('error', cut).on('close', () => {
        sockets.delete(socket);
        cut();
      });
    }
    server.on('data', (data) => {
      if (armed && data.includes(armed.marker)) {
        found = armed;
        armed = undefined;
      }
      if (found && data.includes('COMMIT')) {
        if (found.moment === 'before') {
          cut();
          return;
        }
        isLastAnswer = true;
      }
      database.write(data);
    });
    database.on('data', (data) => {
      if (isLastAnswer && found?.moment === 'held') {
        const pass = (): void => void server.write(data);
        isLastAnswer = false;
        void Promise.resolve(found.meanwhile?.()).then(pass, pass);
        found = undefined;
      } else if (isLastAnswer) void Promise.resolve(found?.meanwhile?.()).then(cut, cut);
      else server.write(data);
    });
  });
  await new Promise<void>((resolve) => route.listen(0, '127.0.0.1', resolve));
  return {
    port: (route.address() as AddressInfo).port,
    arm: (marker: string, moment: CommitFault, meanwhile?: Fault['meanwhile']): void => {
      armed = { marker, moment, meanwhile };
    },
    stop: (): void => {
      route.close();
      for (const socket of sockets) socket.destroy();
    },
  };
};

export const redeemBody = (invite: string, name: string = randomUUID()) => ({
  invite,
  email: `${name}@example.test`,
  password: randomBytes(16).toString('hex'),
  displayName: 'Synthetic tester',
  consentVersion: 'test-1',
  displayedLocale: 'id',
});

export const createTestServer = async (
  options: {
    readonly periodCredits?: number;
    readonly estimateSeconds?: number;
    readonly temporarySeconds?: number;
    readonly cleanUpMs?: number;
    /** Used in place of the stand-in. */
    readonly engine?: RunExecutor;
    readonly pageDirectory?: string;
    readonly pauseSeconds?: number;
    readonly maintenanceMs?: number;
    /** A pretended provider of real answers. */
    readonly real?: RealConnection;
    /** Added to the settings of the separate server. */
    readonly separateEnv?: Readonly<Record<string, string>>;
    /** The start command of the product in place of the separate server for tests. */
    readonly usesStartCommand?: boolean;
  } = {},
): Promise<TestServer> => {
  const cluster = await startCluster();
  const env = {
    AI_HUB_OWNER_DATABASE_URL: cluster.ownerUrl,
    AI_HUB_APP_DATABASE_URL: cluster.url('aihub_app', randomBytes(24).toString('hex')),
    AI_HUB_AUTH_DATABASE_URL: cluster.url('aihub_auth', randomBytes(24).toString('hex')),
    AI_HUB_SESSION_SECRET: randomBytes(32).toString('hex'),
  };
  const route = await startFaultyRoute(Number(new URL(cluster.ownerUrl).port));
  const appUrl = new URL(env.AI_HUB_APP_DATABASE_URL);
  appUrl.port = String(route.port);
  const executor = createTestExecutor();
  const log: string[] = [];
  const port = await freePort();
  const start = (): Promise<RunningServer> =>
    startServer({
      config: {
        port,
        appDatabaseUrl: appUrl.href,
        authDatabaseUrl: env.AI_HUB_AUTH_DATABASE_URL,
        sessionSecret: env.AI_HUB_SESSION_SECRET,
        live: null,
      },
      log: createLog((line) => log.push(line)),
      executor: options.engine ?? executor,
      real: options.real,
      pageDirectory: options.pageDirectory,
      // Begins at the stop and covers the database steps before the executor begins, too. On a busy
      // machine, 200 ms was too short, and the credits of a stopped run stayed held.
      graceMs: 1_500,
      ...(options.estimateSeconds !== undefined && { estimateSeconds: options.estimateSeconds }),
      ...(options.temporarySeconds !== undefined && { temporarySeconds: options.temporarySeconds }),
      ...(options.pauseSeconds !== undefined && { pauseSeconds: options.pauseSeconds }),
      ...(options.cleanUpMs !== undefined && { cleanUpMs: options.cleanUpMs }),
      ...(options.maintenanceMs !== undefined && { maintenanceMs: options.maintenanceMs }),
    });
  try {
    const adminInvite = await setUp({
      ownerDatabaseUrl: env.AI_HUB_OWNER_DATABASE_URL,
      appDatabaseUrl: env.AI_HUB_APP_DATABASE_URL,
      authDatabaseUrl: env.AI_HUB_AUTH_DATABASE_URL,
      periodCredits: options.periodCredits ?? 100_000,
      periodDays: 60,
    });
    let server = await start();
    const browser = (): Browser => new Browser(() => server);
    const redeem = async (invite: string): Promise<Person> => {
      const person = browser();
      const body = redeemBody(invite);
      const account = await person.json<Account>('POST', '/auth/invite/redeem', body);
      // Tests need more people than the limit allows for one computer.
      await resetAttempts();
      return Object.assign(person, { account, email: body.email, password: body.password });
    };
    const owner = createPool({ url: cluster.ownerUrl, maxConnections: 1 });
    const resetAttempts = () => owner.query('DELETE FROM auth.rate_limits');
    const admin = await redeem(adminInvite ?? '');
    const invite = (credits = 100): Promise<CreatedInvite> =>
      admin.json('POST', '/admin/beta/invites', {
        credits,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      });
    return {
      cluster,
      env,
      executor,
      log,
      count: async (table, { account }) =>
        (await owner.query(`SELECT FROM ${table} WHERE owner_id = $1`, [account.id])).rowCount ?? 0,
      countAttempts: async () => {
        const { rows } = await owner.query<{ subjects: number; total: number }>(
          'SELECT count(*)::int AS subjects, coalesce(sum(attempts), 0)::int AS total FROM auth.rate_limits',
        );
        return rows[0] ?? { subjects: 0, total: 0 };
      },
      dump: async () => {
        const { rows: tables } = await owner.query<{ name: string }>(
          `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
           WHERE schemaname IN ('public', 'auth')`,
        );
        const contents = await Promise.all(
          tables.map(({ name }) =>
            owner.query<{ row: string }>(`SELECT stored::text AS row FROM ${name} AS stored`),
          ),
        );
        return contents.flatMap(({ rows }) => rows.map(({ row }) => row)).join('\n');
      },
      browser,
      admin,
      invite,
      addPerson: async (credits) => redeem((await invite(credits)).invite),
      restart: async () => {
        await server.stop();
        server = await start();
      },
      breakNextCommit: route.arm,
      holdRun: async (runId) => {
        const holder = createPool({ url: cluster.ownerUrl, maxConnections: 1 });
        const client = await holder.connect();
        // A test that fails can keep the lock until the database ends the connection.
        client.on('error', () => undefined);
        await client.query('BEGIN');
        await client.query('SELECT FROM runs WHERE id = $1 FOR UPDATE', [runId]);
        let released: Promise<void> | undefined;
        return {
          countWaiting: async () => {
            const { rows } = await owner.query<{ count: number }>(
              "SELECT count(*)::int AS count FROM pg_stat_activity WHERE wait_event_type = 'Lock'",
            );
            return rows[0]?.count ?? 0;
          },
          release: () =>
            (released ??= (async () => {
              await client.query('ROLLBACK');
              client.release();
              await holder.end();
            })()),
        };
      },
      crashDuring: async (work, separateExecutor, realStep) => {
        await server.stop();
        const program = options.usesStartCommand
          ? '../src/commands/start.ts'
          : 'separate-server.ts';
        const child = spawn(process.execPath, [join(import.meta.dirname, program)], {
          env: {
            PATH: process.env.PATH,
            ...env,
            AI_HUB_API_PORT: String(port),
            ...(separateExecutor && { TEST_EXECUTOR: separateExecutor }),
            ...(realStep && { TEST_REAL_STEP: realStep }),
            ...options.separateEnv,
          },
          stdio: ['ignore', 'pipe', 'inherit'],
        });
        const exited = once(child, 'exit');
        try {
          await Promise.race([
            once(child.stdout, 'data'),
            exited.then(() => Promise.reject(new Error('The separate server did not start'))),
          ]);
          await work();
        } finally {
          child.kill('SIGKILL');
          await exited;
        }
        server = await start();
      },
      stop: async () => {
        executor.releaseAll();
        await server.stop().catch(() => undefined);
        await owner.end();
        route.stop();
        cluster.stop();
      },
    };
  } catch (error) {
    route.stop();
    cluster.stop();
    throw error;
  }
};

/** Accepts an estimate for the request and starts it. */
export const start = async (person: Person, request: TaskRequest): Promise<Job> => {
  const { epoch } = person.account;
  const { estimateId } = await person.json<{ estimateId: Uuid }>('POST', '/estimates', {
    request,
    epoch,
  });
  return person.json('POST', '/runs', { request, estimateId, epoch });
};
