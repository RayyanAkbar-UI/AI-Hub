/** A server in a process of its own, so that a test can kill it as a crash would. */
import '@ai-hub/config/vitest-setup';
import { loadServerConfig } from '../src/config.ts';
import { startServer } from '../src/server.ts';
import type { RunExecutor } from '../src/executor.ts';
import { createEngine } from '../src/engine.ts';
import { createPretendedProvider } from './pretended-adapter.ts';
import { createFakeBrowser, createTestExecutor, stuckAfterDecision } from './support.ts';

const engine = createEngine({ pauseMs: 1, browser: createFakeBrowser() });
const executors: Readonly<Record<string, RunExecutor>> = {
  // Slow enough to be paused before it plans.
  engine: createEngine({ pauseMs: 200, browser: createFakeBrowser() }),
  'stuck-engine': stuckAfterDecision(engine),
};

const step = process.env.TEST_REAL_STEP;
const pretended = createPretendedProvider();
if (step) pretended.at = (reached) => (reached === step ? new Promise(() => undefined) : undefined);

await startServer({
  ...(step && { real: pretended.connection }),
  config: loadServerConfig(process.env),
  log: (event) => process.stdout.write(`${event}\n`),
  executor: executors[process.env.TEST_EXECUTOR ?? ''] ?? createTestExecutor(),
});
