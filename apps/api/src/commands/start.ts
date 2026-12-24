/** Starts the local server. Settings come from environment variables, see README.md. */
import { loadServerConfig } from '../config.ts';
import { createLog } from '../log.ts';
import { startServer } from '../server.ts';

const log = createLog((line) => process.stdout.write(`${line}\n`));

const server = await startServer({
  config: loadServerConfig(process.env),
  log,
  onLost: () => process.exit(1),
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void server.stop().then(() => process.exit(0));
  });
}
