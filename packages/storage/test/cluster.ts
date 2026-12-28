import { spawnSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { once } from 'node:events';
import { chownSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

const DEBIAN_ROOT = '/usr/lib/postgresql';
const MAJOR_VERSION = '16';
const SUFFIX = process.platform === 'win32' ? '.exe' : '';

/** The programs of the PostgreSQL version named in ADR-013, or undefined. */
const findPrograms = (): string | undefined =>
  [join(DEBIAN_ROOT, MAJOR_VERSION, 'bin'), ...(process.env.PATH ?? '').split(delimiter)].find(
    (directory) => {
      if (
        !['initdb', 'pg_ctl', 'postgres'].every((name) =>
          existsSync(join(directory, name + SUFFIX)),
        )
      ) {
        return false;
      }
      const { stdout } = spawnSync(join(directory, `postgres${SUFFIX}`), ['--version'], {
        encoding: 'utf8',
      });
      return stdout.includes(` ${MAJOR_VERSION}.`);
    },
  );

const programs = findPrograms();

/** False skips the tests that need a database. On GitHub, startCluster() fails instead. */
export const canRunPostgres = programs !== undefined || Boolean(process.env.CI);

/** PostgreSQL refuses to run as root, which is the normal user of a container. */
const unprivilegedUser = (): { uid: number; gid: number } | undefined => {
  if (process.getuid?.() !== 0) return undefined;
  const entry = readFileSync('/etc/passwd', 'utf8')
    .split('\n')
    .map((line) => line.split(':'))
    .find(([name]) => name === 'postgres');
  if (!entry) throw new Error('Running as root needs a user named postgres');
  return { uid: Number(entry[2]), gid: Number(entry[3]) };
};

/**
 * A free port for a server that takes it a moment later. Systems give the ports for connections and
 * for `listen(0)` from 32768 or higher, so one from below can only be lost to a program that wants
 * exactly this number.
 */
export const freePort = async (): Promise<number> => {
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

export interface Cluster {
  /** Connection address of a database role on 127.0.0.1. */
  readonly url: (role: string, password: string, database?: string) => string;
  /** The role that owns everything. It has a random password. */
  readonly ownerUrl: string;
  /** Kills every process of the database, as a power cut would, and starts it again. */
  readonly crash: () => void;
  readonly stop: () => void;
}

/** A new, empty PostgreSQL that accepts only this computer and is deleted by stop(). */
export const startCluster = async (): Promise<Cluster> => {
  if (!programs) throw new Error(`PostgreSQL ${MAJOR_VERSION} is not installed`);
  const user = unprivilegedUser();
  const root = mkdtempSync(join(tmpdir(), 'ai-hub-postgres-'));
  const data = join(root, 'data');
  const passwordFile = join(root, 'password');
  const log = join(root, 'log');
  const password = randomBytes(24).toString('hex');
  writeFileSync(passwordFile, password, { mode: 0o600 });
  if (user) for (const path of [root, passwordFile]) chownSync(path, user.uid, user.gid);

  const run = (program: string, args: readonly string[]): void => {
    const result = spawnSync(join(programs, program + SUFFIX), args, {
      cwd: root,
      encoding: 'utf8',
      timeout: 60_000,
      // Without a pipe, the server would keep it open and this call would never return.
      stdio: ['ignore', 'ignore', 'pipe'],
      ...user,
    });
    if (result.status !== 0) {
      const details = existsSync(log) ? readFileSync(log, 'utf8') : result.stderr;
      throw new Error(`${program} failed: ${details}`);
    }
  };

  const port = await freePort();
  const settings = `-c listen_addresses=127.0.0.1 -p ${port} -c unix_socket_directories=`;
  const start = (): void => run('pg_ctl', ['-D', data, '-l', log, '-w', '-o', settings, 'start']);
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'owner',
      '-A',
      'scram-sha-256',
      '--pwfile',
      passwordFile,
      '-E',
      'UTF8',
      '--locale=C',
      '--no-sync',
    ]);
    start();
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }

  const url = (role: string, secret: string, database = 'postgres'): string =>
    `postgres://${role}:${secret}@127.0.0.1:${port}/${database}`;
  const stop = (): void => {
    process.off('exit', stop);
    run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    rmSync(root, { recursive: true, force: true });
  };
  // The database is a process of its own and would outlive a failed or interrupted test.
  process.on('exit', stop);
  return {
    url,
    ownerUrl: url('owner', password),
    crash: () => {
      run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
      start();
    },
    stop,
  };
};
