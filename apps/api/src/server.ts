import { assertLimitedRole, assertMigrated, claimDatabase, createPool } from '@ai-hub/storage';
import { serve, type ServerType } from '@hono/node-server';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.ts';
import { createAuth } from './auth.ts';
import { HOST, type ServerConfig } from './config.ts';
import { unavailableExecutor, type RunExecutor } from './executor.ts';
import type { Log } from './log.ts';
import { createRunner } from './runner.ts';

/** The web demo of this repository, as `pnpm dev` and its preview serve it. */
const WEB_DEMO_PORTS = [5173, 4173];

export interface ServerOptions {
  readonly config: ServerConfig;
  readonly log: Log;
  readonly executor?: RunExecutor;
  /** Called if the database is lost. The program has to end then. */
  readonly onLost?: () => void;
  readonly estimateSeconds?: number;
  readonly graceMs?: number;
}

export interface RunningServer {
  readonly origin: string;
  /** Stops all runs, stores how they ended and closes every connection. */
  readonly stop: () => Promise<void>;
}

const listen = (server: ServerType): Promise<AddressInfo> =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('listening', () => {
      server.off('error', reject);
      resolve(server.address() as AddressInfo);
    });
  });

export const startServer = async (options: ServerOptions): Promise<RunningServer> => {
  const { config, log, executor = unavailableExecutor, onLost } = options;
  const app = createPool({ url: config.appDatabaseUrl });
  const authPool = createPool({ url: config.authDatabaseUrl, searchPath: 'auth,public' });
  const closing: (() => Promise<unknown>)[] = [() => app.end(), () => authPool.end()];
  const close = async (): Promise<void> => {
    for (const step of closing.splice(0).reverse()) await step();
  };
  try {
    await assertLimitedRole(app, 'aihub_app');
    await assertLimitedRole(authPool, 'aihub_auth');
    await assertMigrated(app);
    closing.push(
      await claimDatabase(app, () => {
        log('server.database_lost');
        onLost?.();
      }),
    );
    const runner = createRunner({
      app,
      executor,
      log,
      ...(options.graceMs !== undefined && { graceMs: options.graceMs }),
    });
    await runner.recover();
    closing.push(() => runner.shutDown());

    const hosts: string[] = [];
    const origins = WEB_DEMO_PORTS.flatMap((port) => [
      `http://${HOST}:${port}`,
      `http://localhost:${port}`,
    ]);
    const hono = createApp({
      app,
      authPool,
      auth: createAuth({ pool: authPool, secret: config.sessionSecret, origin: `http://${HOST}` }),
      executor,
      runner,
      log,
      hosts,
      origins,
      ...(options.estimateSeconds !== undefined && { estimateSeconds: options.estimateSeconds }),
    });
    const server = serve({ fetch: hono.fetch, hostname: HOST, port: config.port });
    const { port } = await listen(server);
    hosts.push(`${HOST}:${port}`, `localhost:${port}`);
    closing.push(
      () =>
        new Promise((resolve) => {
          server.close(resolve);
          // Event streams would stay open for as long as their runs.
          if ('closeAllConnections' in server) server.closeAllConnections();
        }),
    );
    log('server.started', { port });
    return {
      origin: `http://${HOST}:${port}`,
      stop: async () => {
        await close();
        log('server.stopped');
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
};
