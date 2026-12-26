import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright-core';

const LAUNCH_LIMIT_MS = 20_000;
export const PROFILE_PREFIX = 'ai-hub-browser-';

/** The settings of the server, such as its database addresses, must not reach the browser. */
const environmentFor = (folder: string): Record<string, string> => {
  const kept = ['PATH', 'LANG', 'SystemRoot', 'windir', 'PROGRAMFILES', 'PROGRAMFILES(X86)'];
  const own = ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TMPDIR', 'TEMP', 'TMP'];
  return Object.fromEntries([
    ...kept.flatMap((name) => {
      const value = process.env[name];
      return value === undefined ? [] : [[name, value] as const];
    }),
    ...own.map((name) => [name, folder] as const),
  ]);
};

/**
 * The second lock of the network. Every address goes to a proxy whose name leads nowhere, also those
 * of this computer, and no name can be looked up. It holds without the first lock, which is in
 * `session.ts`.
 */
const NO_NETWORK = {
  proxy: { server: 'http://nowhere.invalid:9' },
  args: [
    '--host-resolver-rules=MAP * ~NOTFOUND',
    '--proxy-bypass-list=<-loopback>',
    // The name of this switch differs between versions. An unknown one has no effect.
    '--webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--disable-quic',
  ],
} as const;

export interface LaunchedBrowser {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly folder: string;
  /** Idempotent, and never throws. */
  readonly close: () => Promise<void>;
}

/** Starts a browser with a new empty profile, which `close` deletes. */
export const launchBrowser = async (
  executablePath: string,
  /** Only a test switches scripts on, to see that they reach nothing either. */
  { hasScripts = false }: { readonly hasScripts?: boolean } = {},
): Promise<LaunchedBrowser> => {
  const folder = await mkdtemp(join(tmpdir(), PROFILE_PREFIX));
  const removeFolder = (): Promise<void> =>
    rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(
      () => undefined,
    );
  let context: BrowserContext;
  try {
    context = await chromium.launchPersistentContext(join(folder, 'profile'), {
      executablePath,
      headless: true,
      chromiumSandbox: true,
      timeout: LAUNCH_LIMIT_MS,
      env: environmentFor(folder),
      // The server ends its tasks itself, and then the browser.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      proxy: NO_NETWORK.proxy,
      args: [...NO_NETWORK.args],
      javaScriptEnabled: hasScripts,
      serviceWorkers: 'block',
      acceptDownloads: false,
      permissions: [],
      viewport: { width: 1_280, height: 800 },
    });
  } catch (error) {
    await removeFolder();
    throw error;
  }
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> =>
    (closing ??= context
      .close()
      .catch(() => undefined)
      .then(removeFolder));
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    return { context, page, folder, close };
  } catch (error) {
    await close();
    throw error;
  }
};
