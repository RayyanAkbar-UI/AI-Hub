import { assertLimitedRole, assertMigrated, claimDatabase, createPool } from '@ai-hub/storage';
import { serve, type ServerType } from '@hono/node-server';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.ts';
import { createAuth } from './auth.ts';
import { HOST, type ServerConfig } from './config.ts';
import type { RunExecutor } from './executor.ts';
import type { Log } from './log.ts';
import { createMaintenance } from './maintenance.ts';
import { readPage } from './page.ts';
import type { RealConnection } from './real.ts';
import { createRunner } from './runner.ts';

export interface ServerOptions {
  readonly config: ServerConfig;
  readonly log: Log;
  readonly executor: RunExecutor;
  /**
   * The way to a real provider (ADR-027). Without it, no real call can begin and there is no route for
   * one. Only the start command passes it, and an approval is needed on top of it.
   */
  readonly real?: RealConnection | undefined;
  /** The folder of the built page. Without it, there is only the API. */
  readonly pageDirectory?: string | undefined;
  /** Called if the database is lost. The program has to end then. */
  readonly onLost?: () => void;
  readonly estimateSeconds?: number;
  readonly graceMs?: number;
  readonly temporarySeconds?: number;
  readonly cleanUpMs?: number;
  readonly pauseSeconds?: number;
  readonly maintenanceMs?: number;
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
  const { config, log, executor, real, pageDirectory, onLost } = options;
  const page = pageDirectory === undefined ? undefined : readPage(pageDirectory);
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
      real,
      ...(options.graceMs !== undefined && { graceMs: options.graceMs }),
      ...(options.temporarySeconds !== undefined && { temporarySeconds: options.temporarySeconds }),
      ...(options.pauseSeconds !== undefined && { pauseSeconds: options.pauseSeconds }),
      ...(options.cleanUpMs !== undefined && { cleanUpMs: options.cleanUpMs }),
    });
    await runner.recover();
    closing.push(() => runner.shutDown());
    const maintenance = createMaintenance({
      app,
      runner,
      log,
      ...(options.maintenanceMs !== undefined && { intervalMs: options.maintenanceMs }),
    });
    await maintenance.start();
    closing.push(() => maintenance.stop());

    const hosts: string[] = [];
    const hono = createApp({
      app,
      authPool,
      auth: createAuth({ pool: authPool, secret: config.sessionSecret, origin: `http://${HOST}` }),
      executor,
      runner,
      maintenance,
      log,
      hosts,
      page,
      real,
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
