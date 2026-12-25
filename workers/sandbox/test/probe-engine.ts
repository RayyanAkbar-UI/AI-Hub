/** Stands in for the engine and tries what its process must not do. The answer is its output. */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { Worker } from 'node:worker_threads';

const attempts: Record<string, () => unknown> = {
  'read a file': () =>
    readFileSync(process.platform === 'win32' ? 'C:\\Windows\\win.ini' : '/etc/passwd'),
  'read the repository': () => readFileSync(new URL('../../../package.json', import.meta.url)),
  'write a file': () => writeFileSync(new URL('./written.txt', import.meta.url), 'x'),
  'start a process': () => spawnSync(process.execPath, ['--version']).error,
  'start a worker': () => new Worker('0', { eval: true }),
};
const denied: string[] = [];
const isDenied = (error: unknown) => (error as { code?: string }).code === 'ERR_ACCESS_DENIED';
for (const [name, attempt] of Object.entries(attempts)) {
  try {
    const result = attempt();
    if (isDenied(result ?? {})) denied.push(name);
  } catch (error) {
    if (isDenied(error)) denied.push(name);
  }
}
await new Promise<void>((done) => {
  try {
    connect(9, '127.0.0.1')
      .on('error', (error) => {
        if (isDenied(error)) denied.push('connect');
        done();
      })
      .on('connect', () => done());
  } catch (error) {
    if (isDenied(error)) denied.push('connect');
    done();
  }
});
const names = Object.keys(process.env).filter((name) => !/^SYSTEM(?:ROOT|DRIVE)$/i.test(name));
const output = JSON.stringify({ denied, names });
process.stdout.write(JSON.stringify({ status: 'completed', output, files: [] }));
