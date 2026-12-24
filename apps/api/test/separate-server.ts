/** A server in a process of its own, so that a test can kill it as a crash would. */
import '@ai-hub/config/vitest-setup';
import { loadServerConfig } from '../src/config.ts';
import { startServer } from '../src/server.ts';
import { createEngine } from '../src/engine.ts';
import { createTestExecutor, stuckAfterDecision } from './support.ts';

await startServer({
  config: loadServerConfig(process.env),
  log: (event) => process.stdout.write(`${event}\n`),
  executor:
    process.env.TEST_EXECUTOR === 'stuck-engine'
      ? stuckAfterDecision(createEngine({ pauseMs: 1 }))
      : createTestExecutor(),
});
