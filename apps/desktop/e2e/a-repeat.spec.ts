// EXPERIMENT ONLY for QA-G2-06. Reverted in the next commit.
import { test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  allowInspection,
  appData,
  close,
  describeOpenApp,
  install,
  powershell,
  runningCount,
  start,
  uninstall,
} from './windows.ts';

const traceFile = join(tmpdir(), 'ai-hub-trace.log');
const CDB = 'C:\\Program Files (x86)\\Windows Kits\\10\\Debuggers\\x64\\cdb.exe';

/** Acts on the hidden window through which other threads reach the window thread. */
const helper = (action: 'close' | 'to front'): string =>
  powershell(`
    Add-Type -Namespace Try -Name Api -MemberDefinition '
      [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern System.IntPtr FindWindow(string type, System.IntPtr title);
      [DllImport("user32.dll")] public static extern bool PostMessage(System.IntPtr window, uint message, System.IntPtr a, System.IntPtr b);
      [DllImport("user32.dll")] public static extern bool SetWindowPos(System.IntPtr window, System.IntPtr after, int x, int y, int w, int h, uint flags);'
    $window = [Try.Api]::FindWindow('Tao Thread Event Target', [IntPtr]::Zero)
    "helper window found: $($window -ne [IntPtr]::Zero)"
    ${
      action === 'close'
        ? '[Try.Api]::PostMessage($window, 0x10, [IntPtr]::Zero, [IntPtr]::Zero)'
        : '[Try.Api]::SetWindowPos($window, [IntPtr]::Zero, 0, 0, 0, 0, 0x13)'
    }`);

const showTrace = () => {
  if (!existsSync(traceFile)) return;
  const lines = readFileSync(traceFile, 'utf8').trim().split('\n');
  console.log([...lines.slice(0, 8), `(${lines.length} lines)`, ...lines.slice(-3)].join('\n'));
};
const stacks = () => {
  const app = powershell('(Get-Process ai-hub-demo | Select-Object -First 1).Id');
  console.log(`cdb exists: ${existsSync(CDB)}`);
  if (!existsSync(CDB)) return;
  const { stdout } = spawnSync(CDB, ['-pv', '-p', app, '-c', '~*k 12; q'], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  console.log(stdout.slice(0, 12_000));
};
const tryClose = async (app: Awaited<ReturnType<typeof start>>, name: string) => {
  const begin = Date.now();
  try {
    await close(app);
    console.log(`${name}: closed after ${Date.now() - begin} ms`);
    return true;
  } catch {
    console.log(`${name}: DID NOT CLOSE`);
    showTrace();
    stacks();
    spawnSync('taskkill', ['/F', '/T', '/IM', 'ai-hub-demo.exe']);
    await sleep(3_000);
    return false;
  }
};
const fresh = async () => {
  rmSync(traceFile, { force: true });
  rmSync(appData, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  return start();
};

test('experiment', async () => {
  test.setTimeout(32 * 60_000);
  allowInspection();
  await install();

  let app = await fresh();
  console.log(describeOpenApp());
  console.log(helper('close'));
  await sleep(1_000);
  console.log(describeOpenApp());
  await tryClose(app, 'after a close message to the helper window');

  for (let round = 0; round < 3; round += 1) {
    app = await fresh();
    console.log(helper('to front'));
    console.log(describeOpenApp());
    spawnSync('taskkill', ['/IM', 'ai-hub-demo.exe']);
    await sleep(1_000);
    console.log(`after one taskkill, running: ${runningCount()}`);
    if (runningCount() > 0) console.log(describeOpenApp());
    showTrace();
    await tryClose(app, 'helper window in front');
  }

  const end = Date.now() + 18 * 60_000;
  let failures = 0;
  for (let round = 1; Date.now() < end && failures < 4; round += 1) {
    app = await fresh();
    const windows = /back:(.*)/.exec(describeOpenApp())?.[1] ?? '';
    const order = [...windows.matchAll(/\[(.+?) visible=(\w+)/g)].map(
      ([, type, visible]) => `${type}${visible === 'True' ? '' : ' (hidden)'}`,
    );
    console.log(`round ${round}: ${order.join(' > ')}`);
    if (!(await tryClose(app, `round ${round}`))) failures += 1;
  }
  console.log(`rounds that did not close: ${failures}`);
  await uninstall('/DELETEAPPDATA');
  rmSync(appData, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});
