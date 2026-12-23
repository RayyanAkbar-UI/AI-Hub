/**
 * Runs the real build, dev and preview commands with prohibited settings and expects
 * each to be refused. Uses a temporary root .env, so it stops if one already exists.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const app = join(root, 'apps/web-demo');
const vite = join(app, 'node_modules/vite/bin/vite.js');

interface Case {
  readonly command: 'build' | 'dev' | 'preview';
  readonly env?: Readonly<Record<string, string>>;
  readonly file?: readonly [path: string, content: string];
  /** Error code expected in the output, or null when the command must succeed. */
  readonly refusal: string | null;
}

const LIVE = { AI_HUB_MODE: 'live' };
const FLAG = { AI_HUB_LIVE_ENABLED: 'true' };
const cases: readonly Case[] = [
  { command: 'build', env: LIVE, refusal: 'MODE_NOT_AVAILABLE' },
  { command: 'build', env: { AI_HUB_MODE: 'local' }, refusal: 'MODE_NOT_AVAILABLE' },
  { command: 'build', env: { AI_HUB_MODE: 'production' }, refusal: 'UNKNOWN_MODE' },
  { command: 'build', env: FLAG, refusal: 'LIVE_NOT_AUTHORIZED' },
  { command: 'build', file: ['.env', 'AI_HUB_MODE=live\n'], refusal: 'MODE_NOT_AVAILABLE' },
  {
    command: 'build',
    file: ['.env', 'AI_HUB_LIVE_ENABLED=true\n'],
    refusal: 'LIVE_NOT_AUTHORIZED',
  },
  {
    command: 'build',
    env: { AI_HUB_MODE: 'mock' },
    file: ['.env', 'AI_HUB_MODE=live\n'],
    refusal: 'MODE_NOT_AVAILABLE',
  },
  {
    command: 'build',
    file: ['.env.production', 'AI_HUB_MODE=live\n'],
    refusal: 'UNSUPPORTED_ENV_FILE',
  },
  {
    command: 'build',
    file: ['apps/web-demo/.env', 'AI_HUB_MODE=live\n'],
    refusal: 'UNSUPPORTED_ENV_FILE',
  },
  { command: 'dev', env: LIVE, refusal: 'MODE_NOT_AVAILABLE' },
  { command: 'dev', file: ['.env', 'AI_HUB_MODE=live\n'], refusal: 'MODE_NOT_AVAILABLE' },
  { command: 'preview', env: FLAG, refusal: 'LIVE_NOT_AUTHORIZED' },
  {
    command: 'build',
    file: ['.env', 'AI_HUB_MODE=mock\nAI_HUB_LIVE_ENABLED=false\n'],
    refusal: null,
  },
];

const existing = cases.flatMap(({ file }) =>
  file && existsSync(join(root, file[0])) ? file[0] : [],
);
if (existing.length > 0) {
  console.error(
    `Move ${[...new Set(existing)].join(', ')} away first. This check never overwrites it.`,
  );
  process.exit(1);
}

let failures = 0;
for (const { command, env = {}, file, refusal } of cases) {
  const { AI_HUB_MODE: _mode, AI_HUB_LIVE_ENABLED: _flag, ...inherited } = process.env;
  const path = file && join(root, file[0]);
  if (path) writeFileSync(path, file[1]);
  try {
    const result = spawnSync(process.execPath, [vite, command], {
      cwd: app,
      env: { ...inherited, ...env },
      encoding: 'utf8',
      timeout: 20_000,
    });
    const output = result.stdout + result.stderr;
    const passed =
      refusal === null
        ? result.status === 0
        : result.status !== null && result.status !== 0 && output.includes(refusal);
    if (!passed) failures += 1;
    const settings = [
      ...Object.entries(env).map(([name, value]) => `${name}=${value}`),
      ...(file ? [`${file[0]}: ${file[1].trim().replaceAll('\n', ' ')}`] : []),
    ].join(' + ');
    console.log(
      `${passed ? 'PASS' : 'FAIL'}  vite ${command} with ${settings} -> ${refusal ?? 'accepted'} (exit ${result.status ?? 'none'})`,
    );
  } finally {
    if (path) rmSync(path);
  }
}
console.log(`${cases.length - failures} of ${cases.length} configuration cases passed`);
process.exitCode = failures === 0 ? 0 : 1;
