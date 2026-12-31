/** A server in a process of its own, so that a test can kill it as a crash would. */
import '@ai-hub/config/vitest-setup';
import { loadServerConfig } from '../src/config.ts';
import { createLiveConnection, type Rehearsal } from '../src/live.ts';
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

const config = loadServerConfig(process.env);
// The adapter and the transport of the product, to a pretended provider on this computer.
const rehearsal = process.env.TEST_REHEARSAL
  ? (JSON.parse(process.env.TEST_REHEARSAL) as { target: Rehearsal['pretended']; now: string })
  : undefined;
if (config.live && !rehearsal) throw new Error('A test may not reach a real provider');
const connection =
  rehearsal &&
  createLiveConnection(config.live, {
    pretended: rehearsal.target,
    now: () => new Date(rehearsal.now),
  });

await startServer({
  real: step ? pretended.connection : (connection ?? undefined),
  config,
  log: (event) => process.stdout.write(`${event}\n`),
  executor: executors[process.env.TEST_EXECUTOR ?? ''] ?? createTestExecutor(),
});
