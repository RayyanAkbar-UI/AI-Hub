/** Starts the local server. Settings come from environment variables, see README.md. */
import { createBrowserWorker } from '@ai-hub/agent';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadServerConfig } from '../config.ts';
import { createEngine } from '../engine.ts';
import { createLog } from '../log.ts';
import { createLiveConnection } from '../live.ts';
import { startServer } from '../server.ts';

/** Where the build of the page goes. Fixed, so that no setting can offer another folder. */
const PAGE_DIRECTORY = join(import.meta.dirname, '../../dist/page');

const log = createLog((line) => process.stdout.write(`${line}\n`));

const config = loadServerConfig(process.env);

const server = await startServer({
  config,
  // Without both settings for real calls, there is no connection and no route for one (ADR-027).
  real: createLiveConnection(config.live) ?? undefined,
  log,
  executor: createEngine({ log, browser: createBrowserWorker() }),
  pageDirectory: existsSync(PAGE_DIRECTORY) ? PAGE_DIRECTORY : undefined,
  onLost: () => process.exit(1),
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void server.stop().then(() => process.exit(0));
  });
}
