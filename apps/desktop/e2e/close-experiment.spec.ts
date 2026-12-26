// TEMPORARY, for QA-G4-01. Removed before the review. It only measures and never fails on a hang.
import { createTranslator } from '@ai-hub/i18n';
import { expect, test } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  allowInspection,
  closeHiddenWindow,
  closeHiddenWindowWhile,
  closeMainWindow,
  describeOpenApp,
  install,
  powershell,
  runningCount,
  start,
  uninstall,
  windowTitle,
  type App,
} from './windows.ts';

const title = createTranslator('id')('app.documentTitle');
const CDB = 'C:\\Program Files (x86)\\Windows Kits\\10\\Debuggers\\x64\\cdb.exe';

const stacks = (): string => {
  if (!existsSync(CDB)) return 'cdb is not on this machine';
  const pid = powershell('(Get-Process ai-hub-demo | Select-Object -First 1).Id');
  const { stdout } = spawnSync(CDB, ['-pv', '-p', pid, '-c', '~*k 12;qd'], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  return stdout
    .split('\n')
    .filter((line) => /^\s*\.?#?\s*\d+\s+Id:|!/.test(line))
    .join('\n');
};

const totals = new Map<string, { rounds: number; stayed: number; missed: number }>();
let printed = 0;

/** Waits up to 12 seconds for the end of the app, longer than its own 3 seconds. */
const finish = async (kind: string, isHit = true): Promise<void> => {
  const total = totals.get(kind) ?? { rounds: 0, stayed: 0, missed: 0 };
  totals.set(kind, total);
  total.rounds += 1;
  if (!isHit) total.missed += 1;
  const begin = Date.now();
  while (runningCount() > 0 && Date.now() - begin < 12_000) await sleep(200);
  if (runningCount() > 0) {
    total.stayed += 1;
    if (printed < 8) {
      printed += 1;
      console.log(`${kind}: STAYED\n${describeOpenApp()}`);
      const { status, stdout, stderr } = spawnSync('taskkill', ['/IM', 'ai-hub-demo.exe'], {
        encoding: 'utf8',
      });
      console.log(`${kind}: taskkill says ${status} ${stdout.trim()} ${stderr.trim()}`);
      await sleep(1_500);
      console.log(`${kind}: still running afterwards: ${runningCount()}\n${stacks()}`);
    }
    spawnSync('taskkill', ['/F', '/T', '/IM', 'ai-hub-demo.exe']);
  }
  for (let tries = 0; tries < 60; tries += 1) {
    const left = powershell(
      `@(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*aihub.desktop.demo*' }).Count`,
    );
    if (left === '0') return;
    await sleep(250);
  }
  spawnSync('taskkill', ['/F', '/IM', 'msedgewebview2.exe']);
};

const open = async (): Promise<App> => {
  const app = await start();
  await expect.poll(windowTitle).toBe(title);
  await app.page.waitForTimeout(300);
  return app;
};

test('measures how the app ends', async () => {
  test.setTimeout(15 * 60_000);
  allowInspection();
  await install();
  const deadline = Date.now() + 13 * 60_000;
  const run = async (kind: string, rounds: number, act: (app: App) => Promise<unknown>) => {
    for (let round = 0; round < rounds && Date.now() < deadline; round += 1) {
      try {
        const app = await open();
        const isHit = await act(app);
        await app.browser.close().catch(() => undefined);
        await finish(kind, isHit !== false);
      } catch (error) {
        console.log(`${kind}: no result, ${error instanceof Error ? error.name : typeof error}`);
        spawnSync('taskkill', ['/F', '/T', '/IM', 'ai-hub-demo.exe']);
        await sleep(1_000);
      }
    }
    console.log(`TOTAL ${kind}: ${JSON.stringify(totals.get(kind))}`);
  };

  await run('hidden window closed directly after the visible one', 8, async () =>
    closeHiddenWindowWhile('closed', title),
  );
  await run('hidden window closed while the window thread is paused', 3, async () =>
    closeHiddenWindowWhile('waiting', title),
  );
  await run('hidden window closed before', 3, async () => {
    await closeHiddenWindow();
    closeMainWindow(title);
  });
  await run(
    'with the license window, hidden window directly after',
    3,
    async ({ page, context }) => {
      await page.evaluate(() => {
        location.hash = 'settings';
      });
      await page.locator('a[href*="third-party-notices"]').first().click();
      await expect.poll(() => context.pages().length).toBe(2);
      return closeHiddenWindowWhile('closed', title);
    },
  );
  // As the failed run did, but without the pause between the requests. No window is chosen here.
  await run('taskkill many times', 25, async () => {
    const workers = [1, 2, 3].map(() =>
      spawn('powershell.exe', [
        '-NoProfile',
        '-Command',
        'for ($i = 0; $i -lt 60; $i++) { $a = taskkill /IM ai-hub-demo.exe 2>&1; if (-not (Get-Process ai-hub-demo -ErrorAction SilentlyContinue)) { break } }',
      ]),
    );
    await Promise.all(workers.map((worker) => new Promise((done) => worker.on('exit', done))));
  });
  await run('one close, nothing else', 15, async () => closeMainWindow(title));

  await uninstall('/DELETEAPPDATA');
});
