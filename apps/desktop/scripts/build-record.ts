/**
 * Writes what is needed to recognize this installer again: commit, computer, versions, size,
 * checksum and signature. Runs in the Windows workflow after the build.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { release, version as systemName } from 'node:os';
import { basename, join } from 'node:path';

const { AI_HUB_INSTALLER, AI_HUB_EVIDENCE, GITHUB_STEP_SUMMARY, ImageOS, ImageVersion } =
  process.env;
if (!AI_HUB_INSTALLER || !AI_HUB_EVIDENCE) throw new Error('The installer path is not set');

const run = (command: string, ...args: readonly string[]): string =>
  execFileSync(command, args, {
    cwd: join(import.meta.dirname, '../src-tauri'),
    encoding: 'utf8',
  }).trim();
const powershell = (script: string): string =>
  run('powershell.exe', '-NoProfile', '-NonInteractive', '-Command', script);

const lock = readFileSync(join(import.meta.dirname, '../src-tauri/Cargo.lock'), 'utf8');
const locked = (name: string): string =>
  new RegExp(`name = "${name}"\\r?\\nversion = "([^"]+)"`).exec(lock)?.[1] ?? 'unknown';
const installer = readFileSync(AI_HUB_INSTALLER);

const record = {
  file: basename(AI_HUB_INSTALLER),
  type: 'NSIS installer (EXE), current user, x64',
  sizeBytes: installer.length,
  sha256: createHash('sha256').update(installer).digest('hex'),
  signature: powershell(`(Get-AuthenticodeSignature -LiteralPath '${AI_HUB_INSTALLER}').Status`),
  commit: run('git', 'rev-parse', 'HEAD'),
  system: `${systemName()} (${release()}), image ${ImageOS ?? '?'} ${ImageVersion ?? '?'}`,
  webView2: powershell(
    `(Get-ItemProperty 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}').pv`,
  ),
  tauri: locked('tauri'),
  rust: run('rustc', '--version'),
  node: process.version,
};

writeFileSync(join(AI_HUB_EVIDENCE, 'build-record.json'), `${JSON.stringify(record, null, 2)}\n`);
const table = Object.entries(record).map(([key, value]) => `| ${key} | ${value} |`);
const summary = ['## Windows installer', '', '| | |', '| --- | --- |', ...table, ''].join('\n');
console.log(summary);
if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, summary);
