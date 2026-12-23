/**
 * Prepares the files that Tauri puts inside the program: the web demo's own build, with two
 * differences. The license texts of the Rust packages are added to the ones it already has,
 * and the offline worker is left out, because the program has all files on disk.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../../..');
const webBuild = join(root, 'apps/web-demo/dist');
const output = join(import.meta.dirname, '../dist');

execFileSync('pnpm', ['--filter', '@ai-hub/web-demo', 'build'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
rmSync(output, { recursive: true, force: true });
cpSync(webBuild, output, { recursive: true });
rmSync(join(output, 'sw.js'));
appendFileSync(
  join(output, 'third-party-notices.txt'),
  `\n${readFileSync(join(import.meta.dirname, '../rust-notices.txt'), 'utf8')}`,
);
