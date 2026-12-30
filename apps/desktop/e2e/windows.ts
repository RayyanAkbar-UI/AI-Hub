import { chromium, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. These tests run in the Windows workflow.`);
  return value;
};

const installer = required('AI_HUB_INSTALLER');
/** Built by the workflow from the last commit of Phase 1. */
export const phase1Installer = required('AI_HUB_PHASE_1_INSTALLER');
export const evidence = required('AI_HUB_EVIDENCE');
const localData = required('LOCALAPPDATA');
export const downloads = join(required('USERPROFILE'), 'Downloads');
export const program = join(localData, 'AI Hub Demo', 'ai-hub-demo.exe');
const uninstaller = join(localData, 'AI Hub Demo', 'uninstall.exe');
export const appData = join(localData, 'aihub.desktop.demo');

/** The program itself never opens a debugging port. See allowInspection. */
const PORT = 9333;
const APP = 'http://tauri.localhost/';

export const powershell = (script: string): string =>
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    timeout: 60_000,
  }).trim();

export const until = async (what: string, isDone: () => boolean): Promise<void> => {
  for (let tries = 0; tries < 120; tries += 1) {
    if (isDone()) return;
    await sleep(250);
  }
  throw new Error(`Timed out: ${what}`);
};

export const install = async (file = installer): Promise<void> => {
  execFileSync(file, ['/S'], { timeout: 80_000 });
  await until('the program is installed', () => existsSync(program));
};

/** The version of the installed program, and the one that Windows lists under installed apps. */
export const installedVersions = (): string[] =>
  powershell(`
    (Get-Item -LiteralPath '${program}').VersionInfo.ProductVersion
    Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' |
      Where-Object { $_.DisplayName -eq 'AI Hub Demo' } | ForEach-Object { $_.DisplayVersion }`)
    .split(/\r?\n/)
    .map((line) => line.trim());

export const uninstall = async (...options: readonly string[]): Promise<void> => {
  // The uninstaller copies itself elsewhere and returns early, so wait for the result.
  execFileSync(uninstaller, ['/S', ...options], { timeout: 80_000 });
  await until('the program is removed', () => !existsSync(program) && !existsSync(uninstaller));
};

export const runningCount = (): number =>
  spawnSync('tasklist', ['/FI', 'IMAGENAME eq ai-hub-demo.exe', '/NH'], { encoding: 'utf8' })
    .stdout.split('\n')
    .filter((line) => line.includes('ai-hub-demo.exe')).length;

export interface App {
  readonly browser: Browser;
  readonly context: BrowserContext;
  readonly page: Page;
}

/** What to look at when the app does not answer. Printed to the log of the run. */
const describeProcesses = (): string =>
  powershell(`
    Get-CimInstance Win32_Process -Filter "Name='ai-hub-demo.exe' or Name='msedgewebview2.exe'" |
      ForEach-Object { '{0} {1}' -f $_.ProcessId, $_.CommandLine }
    Get-Process ai-hub-demo -ErrorAction SilentlyContinue | ForEach-Object { 'Window: ' + $_.MainWindowTitle }
    Get-WinEvent -FilterHashtable @{ LogName = 'Application'; Level = 2; StartTime = (Get-Date).AddMinutes(-3) } -ErrorAction SilentlyContinue |
      Select-Object -First 3 | ForEach-Object { 'Event: ' + $_.Message }
    exit 0`);

const appPages = (context: BrowserContext): Page[] =>
  context.pages().filter((page) => page.url().startsWith(APP));

interface Target {
  readonly type: string;
  readonly url: string;
  readonly webSocketDebuggerUrl?: string;
}
/** What WebView2 itself lists, without Playwright. Empty while it does not answer. */
const listTargets = async (address: string): Promise<Target[]> => {
  try {
    const answer = await fetch(`${address}/json/list`, { signal: AbortSignal.timeout(2_000) });
    return (await answer.json()) as Target[];
  } catch {
    return [];
  }
};
const isAppPage = ({ type, url }: Target): boolean => type === 'page' && url.startsWith(APP);

/**
 * Lets the test look into this one program. WebView2 reads the setting from the computer, so
 * nothing in the app changes. GitHub's machine runs everything as administrator, and WebView2
 * then ignores the environment variable and the setting of the user.
 */
export const allowInspection = (): void => {
  powershell(`
    $key = 'HKLM:\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments'
    New-Item -Path $key -Force | Out-Null
    Set-ItemProperty -Path $key -Name 'ai-hub-demo.exe' -Value '--remote-debugging-port=${PORT}'`);
};

const launch = (): void => {
  const child = spawn(program, [], { stdio: 'ignore', detached: true });
  child.unref();
};

export const start = async (): Promise<App> => {
  launch();
  const address = `http://127.0.0.1:${PORT}`;
  // Playwright connects only once the page shows its heading. In 4 of about 230 runs it connected
  // earlier and never got the page. In the last one, the page had no heading 15 seconds later either
  // (QA-P6-04B-01). If that happens before Playwright is there, the app itself is at fault.
  const launched = Date.now();
  let listed: number | undefined;
  for (;;) {
    const target = (await listTargets(address)).find(isAppPage);
    if (target) {
      listed ??= Date.now() - launched;
      if (hasHeading(await readPage(target))) break;
    }
    if (Date.now() - launched > 30_000) {
      await diagnoseMissingPage(address, []);
      throw new Error(
        target ? 'The page of the app stays empty' : 'WebView2 lists no page of the app',
      );
    }
    await sleep(100);
  }
  // A start that becomes slow stays visible in the log.
  console.log(`Page listed after ${listed} ms, heading after ${Date.now() - launched} ms`);
  // Without its defaults, Playwright leaves downloads and theme to WebView2.
  const browser = await chromium.connectOverCDP(address, { noDefaults: true });
  const [context] = browser.contexts();
  if (!context) throw new Error('WebView2 has no context');
  try {
    await expect.poll(() => appPages(context).length).toBe(1);
  } catch (error) {
    await diagnoseMissingPage(address, context.pages());
    throw error;
  }
  const [page] = appPages(context);
  if (!page) throw new Error('The app shows no page');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  return { browser, context, page };
};

/** Starts the program again while it is open, and returns the second window's page. */
export const startAgain = async ({ context, page }: App): Promise<Page> => {
  launch();
  await expect.poll(() => appPages(context).length).toBe(2);
  const second = appPages(context).find((item) => item !== page);
  if (!second) throw new Error('No second window');
  await expect(second.getByRole('heading', { level: 1 })).toBeVisible();
  return second;
};

/**
 * Lists the windows of the app from front to back, hidden helper windows included. The output of
 * the tests is public, so it names the kind of each window and never its title.
 */
const WINDOWS = `
    Add-Type -Namespace AiHub -Name Windows -MemberDefinition '
      delegate bool Visit(System.IntPtr window, System.IntPtr extra);
      [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, System.IntPtr extra);
      [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(System.IntPtr window, out uint process);
      [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(System.IntPtr window, System.Text.StringBuilder name, int size);
      [DllImport("user32.dll")] static extern bool IsWindowVisible(System.IntPtr window);
      [DllImport("user32.dll")] static extern bool IsWindowEnabled(System.IntPtr window);
      [DllImport("user32.dll")] static extern System.IntPtr SendMessageTimeout(System.IntPtr window, uint message, System.IntPtr a, System.IntPtr b, uint flags, uint timeout, out System.IntPtr result);
      public static string Describe(uint wanted) {
        System.Text.StringBuilder text = new System.Text.StringBuilder();
        EnumWindows(delegate(System.IntPtr window, System.IntPtr extra) {
          uint process;
          GetWindowThreadProcessId(window, out process);
          if (process != wanted) return true;
          System.Text.StringBuilder type = new System.Text.StringBuilder(256);
          GetClassName(window, type, 256);
          System.IntPtr result;
          bool answers = SendMessageTimeout(window, 0, System.IntPtr.Zero, System.IntPtr.Zero, 2, 1000, out result) != System.IntPtr.Zero;
          text.Append(" [" + type + " visible=" + IsWindowVisible(window) + " enabled=" + IsWindowEnabled(window) + " answers=" + answers + "]");
          return true;
        }, System.IntPtr.Zero);
        return text.Length == 0 ? " none" : text.ToString();
      }'`;

/** What to look at when the app stays open: its windows, its threads and its WebView2. */
const describeOpenApp = (): string =>
  powershell(`
    ${WINDOWS}
    foreach ($app in @(Get-Process ai-hub-demo -ErrorAction SilentlyContinue)) {
      "App $($app.Id), windows from front to back:$([AiHub.Windows]::Describe($app.Id))"
      $threads = $app.Threads | Group-Object { "$($_.ThreadState) $($_.WaitReason)" } | ForEach-Object { "$($_.Count) $($_.Name)" }
      "App $($app.Id), threads: $($threads -join ', ')"
    }
    $web = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*aihub.desktop.demo*' })
    "WebView2 processes: $($web.Count)"
    exit 0`);

/** Whether the page still runs, and the mark from unsaved.ts that the app reads before it closes. */
const describePage = async (): Promise<string> => {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, {
    noDefaults: true,
    timeout: 5_000,
  });
  try {
    const marks = browser
      .contexts()
      .flatMap(appPages)
      .map((page) => page.evaluate(() => document.documentElement.getAttribute('data-unsaved')));
    return JSON.stringify(await Promise.race([Promise.all(marks), sleep(5_000, 'no answer')]));
  } finally {
    await browser.close();
  }
};

/** Prints why the app may still be open. Changes nothing, and never hides the first error. */
const diagnoseOpenApp = async (): Promise<void> => {
  // Without the text of an error, which would repeat the whole command.
  const problem = (error: unknown) =>
    `no diagnosis, ${error instanceof Error ? error.name : typeof error}`;
  try {
    console.log(describeOpenApp());
  } catch (error) {
    console.log(`App: ${problem(error)}`);
  }
  console.log(`Pages, unsaved marks: ${await describePage().catch(problem)}`);
};

const NO_HEADING = 'heading: none';
const hasHeading = (answer: string): boolean =>
  answer.includes('heading: ') && !answer.includes(NO_HEADING);

/**
 * Asks a page for its state and its heading, without Playwright. With no heading, also how much the
 * page has built and loaded. Not what is on the screen.
 */
const readPage = ({ webSocketDebuggerUrl }: Target): Promise<string> =>
  new Promise((resolve) => {
    if (!webSocketDebuggerUrl) {
      resolve('no address');
      return;
    }
    const socket = new WebSocket(webSocketDebuggerUrl);
    const end = (text: string): void => {
      clearTimeout(timer);
      socket.close();
      resolve(text);
    };
    const timer = setTimeout(() => end('no answer'), 5_000);
    socket.onerror = () => end('no connection');
    socket.onmessage = ({ data }) => end(String(data).slice(0, 600));
    socket.onopen = () =>
      socket.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: {
            expression: `document.readyState + ', ' + (document.querySelector('h1')
              ? 'heading: ' + document.querySelector('h1').textContent
              : '${NO_HEADING}, elements: ' + document.querySelectorAll('#root *').length + ', loaded: ' +
                performance.getEntriesByType('resource').map((item) => item.name.split('/').at(-1) + ' ' + Math.round(item.duration)).join(' '))`,
            returnByValue: true,
          },
        }),
      );
  });

/**
 * Prints what WebView2 itself lists, the heading in the page, and what the test got. With a heading,
 * the page had loaded and the test missed it. Without one, the window is probably empty. Changes
 * nothing, and never hides the first error.
 */
const diagnoseMissingPage = async (address: string, got: readonly Page[]): Promise<void> => {
  const targets = await listTargets(address);
  const names = targets.map(({ type, url }) => `${type} ${url}`).join(', ') || 'none';
  console.log(`No page of the app. WebView2 lists: ${names}`);
  console.log(`The test has: ${got.map((page) => page.url()).join(', ') || 'none'}`);
  for (const target of targets.filter(isAppPage)) console.log(await readPage(target));
  try {
    console.log(`${describeOpenApp()}\n${describeProcesses()}`);
  } catch {
    console.log('App: no diagnosis');
  }
};

/** The WebView2 processes write the last data and end shortly after the window. */
export const webViewClosed = (): Promise<void> =>
  until(
    'WebView2 has closed',
    () =>
      powershell(
        `@(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*aihub.desktop.demo*' }).Count`,
      ) === '0',
  );

/** Closes the windows as a person would. */
export const close = async ({ browser }: App): Promise<void> => {
  await browser.close();
  let answer = '';
  try {
    await until('the app has closed', () => {
      // Asks one window of each program to close, so a second window needs a second time.
      const { status, stdout, stderr } = spawnSync('taskkill', ['/IM', 'ai-hub-demo.exe'], {
        encoding: 'utf8',
      });
      answer = `${status} ${stdout.trim()} ${stderr.trim()}`;
      return runningCount() === 0;
    });
  } catch (error) {
    console.log(`The app did not close. Last answer of taskkill: ${answer}`);
    await diagnoseOpenApp();
    throw error;
  }
  await webViewClosed();
};

/**
 * Sends the close message of the title bar button to the window with this title. With keys, it
 * types them first, as the keyboard would, and then waits for the given time.
 */
export const closeMainWindow = (
  title: string,
  { keys = '', waitMs = 0 }: { readonly keys?: string; readonly waitMs?: number } = {},
): void => {
  powershell(`
    $name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(title).toString('base64')}'))
    Add-Type -Namespace Win -Name Api -MemberDefinition '
      [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string type, string title);
      [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr a, IntPtr b);'
    $window = [Win.Api]::FindWindow([NullString]::Value, $name)
    if ($window -eq [IntPtr]::Zero) { throw 'No window' }
    if ('${keys}' -ne '') {
      Add-Type -AssemblyName System.Windows.Forms
      $app = Get-Process ai-hub-demo | Select-Object -First 1
      if (-not (New-Object -ComObject WScript.Shell).AppActivate($app.Id)) { throw 'No window' }
      Start-Sleep -Milliseconds 400
      [System.Windows.Forms.SendKeys]::SendWait('${keys}')
      if (${waitMs} -gt 0) { Start-Sleep -Milliseconds ${waitMs} }
    }
    [void][Win.Api]::PostMessage($window, 0x10, [IntPtr]::Zero, [IntPtr]::Zero)`);
};

/**
 * Sends a close message to the hidden window through which the threads of the app reach its
 * window thread. A tool such as taskkill can pick that window instead of the visible one.
 */
export const closeHiddenWindow = async (): Promise<void> => {
  // Other programs built with Tauri have such a window too, so it looks only at the app's own.
  const act = (action: string) =>
    powershell(`
      $ErrorActionPreference = 'Stop'
      Add-Type -Namespace AiHub -Name Hidden -MemberDefinition '
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string type, IntPtr title);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
        [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr a, IntPtr b);'
      $apps = @(Get-Process ai-hub-demo)
      if ($apps.Count -ne 1) { throw 'Not exactly one app' }
      $own = @()
      $window = [IntPtr]::Zero
      while (($window = [AiHub.Hidden]::FindWindowEx([IntPtr]::Zero, $window, 'Tao Thread Event Target', [IntPtr]::Zero)) -ne [IntPtr]::Zero) {
        $process = [uint32]0
        [void][AiHub.Hidden]::GetWindowThreadProcessId($window, [ref]$process)
        if ($process -eq $apps[0].Id) { $own += $window }
      }
      ${action}`);
  act(`
      if ($own.Count -ne 1) { throw 'Not exactly one hidden window' }
      [void][AiHub.Hidden]::PostMessage($own[0], 0x10, [IntPtr]::Zero, [IntPtr]::Zero)`);
  await until('the hidden window is gone', () => act('$own.Count') === '0');
};

/**
 * Closes the window with this title, and then the hidden window at one of two bad moments:
 * - 'closed': the visible window has just gone, and the program has not ended yet.
 * - 'waiting': the program has not yet handled its decision to close. Its window thread is paused
 *   for 4 seconds, as if the computer were busy, so that both messages wait in the same queue.
 *
 * Returns whether the hidden window was still there at that moment.
 */
export const closeHiddenWindowWhile = (state: 'closed' | 'waiting', title: string): boolean =>
  powershell(`
    $ErrorActionPreference = 'Stop'
    $name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(title).toString('base64')}'))
    Add-Type -Namespace AiHub -Name Closing -MemberDefinition '
      [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern System.IntPtr FindWindow(string type, string title);
      [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern System.IntPtr FindWindowEx(System.IntPtr parent, System.IntPtr after, string type, string title);
      [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(System.IntPtr window, out uint process);
      [DllImport("user32.dll")] static extern bool IsWindowVisible(System.IntPtr window);
      [DllImport("user32.dll")] static extern bool PostMessage(System.IntPtr window, uint message, System.IntPtr a, System.IntPtr b);
      [DllImport("kernel32.dll")] static extern System.IntPtr OpenThread(uint access, bool inherit, uint thread);
      [DllImport("kernel32.dll")] static extern uint SuspendThread(System.IntPtr thread);
      [DllImport("kernel32.dll")] static extern uint ResumeThread(System.IntPtr thread);
      [DllImport("kernel32.dll")] static extern bool CloseHandle(System.IntPtr handle);
      static bool Close(System.IntPtr window) {
        return PostMessage(window, 0x10, System.IntPtr.Zero, System.IntPtr.Zero);
      }
      public static bool Run(string title, bool pause) {
        System.IntPtr main = FindWindow(null, title);
        uint process;
        uint thread = GetWindowThreadProcessId(main, out process);
        System.IntPtr hidden = System.IntPtr.Zero;
        uint owner = 0;
        do {
          hidden = FindWindowEx(System.IntPtr.Zero, hidden, "Tao Thread Event Target", null);
          if (hidden != System.IntPtr.Zero) GetWindowThreadProcessId(hidden, out owner);
        } while (hidden != System.IntPtr.Zero && owner != process);
        if (main == System.IntPtr.Zero || hidden == System.IntPtr.Zero) throw new System.Exception("No window");
        Close(main);
        if (!pause) {
          System.Diagnostics.Stopwatch time = System.Diagnostics.Stopwatch.StartNew();
          while (IsWindowVisible(main)) {
            if (time.ElapsedMilliseconds > 10000) throw new System.Exception("The window stays");
          }
          return Close(hidden);
        }
        // The program takes the message at once, and asks the page 100 ms later.
        System.Threading.Thread.Sleep(50);
        System.IntPtr handle = OpenThread(2, false, thread);
        if (handle == System.IntPtr.Zero || SuspendThread(handle) == 0xFFFFFFFF) throw new System.Exception("No thread");
        try {
          bool isThere = Close(hidden);
          System.Threading.Thread.Sleep(4000);
          return isThere;
        } finally {
          ResumeThread(handle);
          CloseHandle(handle);
        }
      }'
    [AiHub.Closing]::Run($name, ${state === 'waiting' ? '$true' : '$false'})`) === 'True';

/**
 * Lets a script ask which process is in front and which kind of window has the keyboard focus.
 * The output of the tests is public, so it names no window titles.
 */
const FOCUS = `
    Add-Type -Namespace AiHub -Name Focus -MemberDefinition '
      [StructLayout(LayoutKind.Sequential)] public struct Info {
        public int Size; public int Flags;
        public System.IntPtr Active; public System.IntPtr Focus; public System.IntPtr Capture;
        public System.IntPtr Menu; public System.IntPtr Move; public System.IntPtr Caret;
        public int Left; public int Top; public int Right; public int Bottom;
      }
      [DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
      [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr window, out uint process);
      [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint thread, ref Info info);
      [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(System.IntPtr window, System.Text.StringBuilder name, int size);
      static string Name(System.IntPtr window) {
        if (window == System.IntPtr.Zero) return "none";
        uint process;
        GetWindowThreadProcessId(window, out process);
        System.Text.StringBuilder type = new System.Text.StringBuilder(256);
        GetClassName(window, type, 256);
        string owner = "unknown";
        try { owner = System.Diagnostics.Process.GetProcessById((int)process).ProcessName; } catch (System.Exception) { }
        return owner + "/" + type;
      }
      public static string Describe() {
        long time = System.DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        System.IntPtr front = GetForegroundWindow();
        uint process;
        Info info = new Info();
        info.Size = Marshal.SizeOf(info);
        bool known = GetGUIThreadInfo(GetWindowThreadProcessId(front, out process), ref info);
        return time + " front " + Name(front) + ", focus " + (known ? Name(info.Focus) : "unknown");
      }'`;

/**
 * Holds Ctrl and one more key, as a person does. `SendKeys` releases both almost at once, and on a
 * slow machine the page then got the second key without Ctrl. Always releases both.
 */
const HOLD = `
    Add-Type -Namespace AiHub -Name Keys -MemberDefinition '
      [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, System.UIntPtr extra);
      [DllImport("user32.dll")] static extern uint MapVirtualKey(uint key, uint kind);
      static void Send(byte key, uint flags) {
        keybd_event(key, (byte)MapVirtualKey(key, 0), flags, System.UIntPtr.Zero);
      }
      public static void HoldWithCtrl(byte key, int milliseconds) {
        try {
          Send(0x11, 0);
          Send(key, 0);
          System.Threading.Thread.Sleep(milliseconds);
        } finally {
          Send(key, 2);
          Send(0x11, 2);
        }
      }'`;
/** The codes of Windows for the plus of the number pad and for 0. */
const KEY_CODES = { '+': 0x6b, '0': 0x30 } as const;
export type ZoomKey = keyof typeof KEY_CODES;
const HOLD_MS = 100;

/**
 * Presses Ctrl and this key in the app's window. Returns where the keyboard focus was directly
 * before and some time after that, with the time of each look.
 */
export const pressWithCtrl = (key: ZoomKey): string =>
  powershell(`
    ${FOCUS}
    ${HOLD}
    $app = Get-Process ai-hub-demo | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if (-not (New-Object -ComObject WScript.Shell).AppActivate($app.Id)) { throw 'No window' }
    Start-Sleep -Milliseconds 400
    $before = [AiHub.Focus]::Describe()
    [AiHub.Keys]::HoldWithCtrl(${KEY_CODES[key]}, ${HOLD_MS})
    Start-Sleep -Milliseconds 400
    "before: $before; after: $([AiHub.Focus]::Describe())"`);

/** Saves what the screen shows, with the window in front. */
export const screenPicture = (name: string): void => {
  powershell(`
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $app = Get-Process ai-hub-demo | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if (-not (New-Object -ComObject WScript.Shell).AppActivate($app.Id)) { throw 'No window' }
    Start-Sleep -Milliseconds 400
    $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $image = New-Object System.Drawing.Bitmap $area.Width, $area.Height
    $drawing = [System.Drawing.Graphics]::FromImage($image)
    $drawing.CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size)
    $image.Save('${join(evidence, `${name}.png`)}')`);
};

/**
 * Says where the keyboard focus is, and saves what the screen shows. Activates nothing, because
 * that would hide why a key press did not reach the app. The picture is only in the encrypted
 * evidence.
 */
export const describeFront = (name: string): string =>
  powershell(`
    ${FOCUS}
    [AiHub.Focus]::Describe()
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $image = New-Object System.Drawing.Bitmap $area.Width, $area.Height
    $drawing = [System.Drawing.Graphics]::FromImage($image)
    $drawing.CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size)
    $image.Save('${join(evidence, `${name}.png`)}')
    # The text above counts, even without a picture.
    exit 0`);

export const windowTitle = (): string =>
  powershell(
    `[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-Process ai-hub-demo | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1).MainWindowTitle`,
  );

const RULES = 'AI Hub offline test';

/** Blocks the app, its WebView2 processes and curl. The failing curl proves that it works. */
export const blockNetwork = (): void => {
  powershell(`
    $ErrorActionPreference = 'Stop'
    $files = @('${program}', "$env:SystemRoot\\System32\\curl.exe")
    $files += Get-ChildItem "\${env:ProgramFiles(x86)}\\Microsoft\\EdgeWebView\\Application\\*\\msedgewebview2.exe" | ForEach-Object FullName
    if ($files.Count -lt 3) { throw 'WebView2 was not found' }
    foreach ($file in $files) {
      New-NetFirewallRule -DisplayName '${RULES}' -Direction Outbound -Action Block -Program $file | Out-Null
    }
    Set-NetFirewallProfile -All -Enabled True`);
};

export const unblockNetwork = (): void => {
  powershell(
    `Remove-NetFirewallRule -DisplayName '${RULES}' -ErrorAction SilentlyContinue; exit 0`,
  );
};

export const canReachInternet = (): boolean =>
  spawnSync('C:\\Windows\\System32\\curl.exe', [
    '-sS',
    '-m',
    '10',
    '-o',
    'NUL',
    'https://github.com',
  ]).status === 0;
