import type { RunEvent, TaskRequest, Uuid } from '@ai-hub/contracts';
import { spawn } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Account, CreatedInvite } from '../../packages/contracts/src/index.ts';
import { setUp } from '../../apps/api/src/setup.ts';
import { Browser, redeemBody } from '../../apps/api/test/support.ts';
import { startCluster, type Cluster } from '../../packages/storage/test/cluster.ts';
import { openAsOwner } from './ledger-audit.ts';

/*
 * The local server as a person starts it: its own command in a process of its own, the real
 * controlled browser and a real PostgreSQL. So a test can kill it and look for what is left (P5-04).
 */

const COMMAND = join(import.meta.dirname, '../../apps/api/src/commands/start.ts');

/** Every process whose command names this text, also those that belong to nobody any more. */
export const processesNaming = (text: string): readonly string[] =>
  readdirSync('/proc').filter((id) => {
    if (!/^\d+$/.test(id)) return false;
    try {
      const isOver = / [ZX] /.test(readFileSync(`/proc/${id}/stat`, 'utf8').replace(/^.*\)/s, ''));
      return !isOver && readFileSync(`/proc/${id}/cmdline`, 'utf8').includes(text);
    } catch {
      return false;
    }
  });

export type RealPerson = Browser & {
  readonly account: Account;
  readonly email: string;
  readonly password: string;
};

/**
 * A free port that stays free until the server takes it, also while the server is being restarted.
 * Systems give the ports for connections and for `listen(0)` from 32768 or higher, so one from below
 * can only be lost to a program that wants exactly this number. The server accepts no port 0.
 */
const freePort = async (): Promise<number> => {
  for (;;) {
    const port = randomInt(20_000, 30_000);
    const probe = createServer().listen(port, '127.0.0.1');
    try {
      await once(probe, 'listening');
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EADDRINUSE') continue;
      throw error;
    }
    probe.close();
    await once(probe, 'close');
    return port;
  }
};

/** `prefix` runs the command under another program, such as `strace`. */
export const createRealServer = async ({ prefix = [] as readonly string[] } = {}) => {
  const cluster: Cluster = await startCluster();
  /** The server and its browsers get a folder of their own, so nothing else can be in it. */
  const temporary = mkdtempSync(join(tmpdir(), 'ai-hub-qa-'));
  const port = await freePort();
  const env = {
    AI_HUB_OWNER_DATABASE_URL: cluster.ownerUrl,
    AI_HUB_APP_DATABASE_URL: cluster.url('aihub_app', randomBytes(24).toString('hex')),
    AI_HUB_AUTH_DATABASE_URL: cluster.url('aihub_auth', randomBytes(24).toString('hex')),
    AI_HUB_SESSION_SECRET: randomBytes(32).toString('hex'),
  };
  const invite = await setUp({
    ownerDatabaseUrl: env.AI_HUB_OWNER_DATABASE_URL,
    appDatabaseUrl: env.AI_HUB_APP_DATABASE_URL,
    authDatabaseUrl: env.AI_HUB_AUTH_DATABASE_URL,
    periodCredits: 100_000,
    periodDays: 60,
  });
  const owner = openAsOwner(cluster.ownerUrl);
  const output: string[] = [];
  const origin = `http://127.0.0.1:${port}`;

  const begin = async () => {
    const command = [...prefix, process.execPath, COMMAND];
    const args = command.splice(1);
    const child = spawn(command.join(), args, {
      env: { PATH: process.env.PATH, TMPDIR: temporary, ...env, AI_HUB_API_PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const exited = once(child, 'exit') as Promise<[number | null, NodeJS.Signals | null]>;
    const started = Promise.withResolvers<undefined>();
    child.stderr.on('data', (data: Buffer) => output.push(`stderr ${data.toString()}`));
    child.stdout.on('data', (data: Buffer) => {
      output.push(data.toString());
      if (data.includes('server.started')) started.resolve(undefined);
    });
    await Promise.race([
      started.promise,
      exited.then(() => Promise.reject(new Error(`It did not start: ${output.join('')}`))),
    ]);
    return { child, exited };
  };
  let running = await begin();

  const browser = () => new Browser(() => ({ origin, stop: async () => undefined }));
  const redeem = async (token: string): Promise<RealPerson> => {
    const person = browser();
    const body = redeemBody(token);
    const account = await person.json<Account>('POST', '/auth/invite/redeem', body);
    await owner.query('DELETE FROM auth.rate_limits');
    return Object.assign(person, { account, email: body.email, password: body.password });
  };
  const admin = await redeem(invite ?? '');
  const newInvite = async (credits: number): Promise<string> => {
    const created = await admin.json<CreatedInvite>('POST', '/admin/beta/invites', {
      credits,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    return created.invite;
  };

  return {
    owner,
    origin,
    admin,
    /** For a person who creates the account on the page. */
    invite: async (credits = 500) => {
      // One computer reaches the limit of sign-ins after ten people.
      await owner.query('DELETE FROM auth.rate_limits');
      return newInvite(credits);
    },
    /** Everything that the server has written, also to its error output. */
    output,
    temporary,
    cluster,
    secret: env.AI_HUB_SESSION_SECRET,
    addPerson: async (credits = 500): Promise<RealPerson> => redeem(await newInvite(credits)),
    /** Resolves with the exit code and the signal once the process has ended. */
    end: async (signal: 'SIGKILL' | 'SIGTERM' | 'SIGINT') => {
      running.child.kill(signal);
      return running.exited;
    },
    /** Resolves with the exit code and the signal once the process has ended by itself. */
    ended: () => running.exited,
    begin: async () => {
      running = await begin();
    },
    /** Browsers of this server that still run. Their profile is in its own folder. */
    browsers: () => processesNaming(join(temporary, 'ai-hub-browser-')),
    profiles: () => readdirSync(temporary).filter((name) => name.startsWith('ai-hub-browser-')),
    dump: async (): Promise<string> => {
      const { rows: tables } = await owner.query<{ name: string }>(
        `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
         WHERE schemaname IN ('public', 'auth')`,
      );
      const parts = [];
      for (const { name } of tables) {
        const { rows } = await owner.query<{ row: string }>(
          `SELECT stored::text AS row FROM ${name} AS stored`,
        );
        parts.push(...rows.map(({ row }) => `${name} ${row}`));
      }
      return parts.join('\n');
    },
    stop: async () => {
      running.child.kill('SIGKILL');
      await running.exited;
      await owner.end();
      cluster.stop();
      rmSync(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
};
export type RealServer = Awaited<ReturnType<typeof createRealServer>>;

export const eventsOf = async (
  { owner }: Pick<RealServer, 'owner'>,
  runId: Uuid,
): Promise<readonly RunEvent[]> => {
  const { rows } = await owner.query<{ event: RunEvent }>(
    'SELECT event FROM run_events WHERE run_id = $1 ORDER BY seq',
    [runId],
  );
  return rows.map(({ event }) => event);
};

export const allowing = (
  taskType: TaskRequest['taskType'],
  capability: TaskRequest['toolPolicy']['allowedCapabilities'][number],
): Pick<TaskRequest, 'taskType' | 'toolPolicy' | 'modelId'> => ({
  modelId: 'mock-model-a',
  taskType,
  toolPolicy: { allowedCapabilities: [capability], requireApproval: true },
});
