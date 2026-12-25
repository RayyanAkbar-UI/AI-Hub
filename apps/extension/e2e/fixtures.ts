import { AxeBuilder } from '@axe-core/playwright';
import { test as base, chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestServer, type TestServer } from '../../api/test/support.ts';
import { PAGE_DIRECTORY } from '../../web-demo/e2e-server/fixtures.ts';
import { createTroubledEngine } from '../../../packages/server-client/test/troubled-engine.ts';

export { expect };
export const BUILD_DIRECTORY = join(import.meta.dirname, '../dist');

/** Web pages of this test, on this computer only. The answer is HTML unless it says otherwise. */
export interface Site {
  /** Another host than AI Hub, so that access to 127.0.0.1 never helps to read it. */
  readonly url: string;
  readonly port: number;
  /** The same pages and the same host, but another port, like another program. */
  readonly otherPortUrl: string;
  readonly requests: IncomingMessage[];
  show: (body: string) => void;
}

const startSite = async (): Promise<{ site: Site; servers: readonly Server[] }> => {
  let body = '';
  const requests: IncomingMessage[] = [];
  const answer: RequestListener = (request, response) => {
    requests.push(request);
    const isPdf = request.url === '/contoh.pdf';
    response.setHeader('content-type', isPdf ? 'application/pdf' : 'text/html; charset=utf-8');
    if (isPdf) {
      // Chrome opens its viewer before it reads the content.
      response.end('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>');
      return;
    }
    const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
    if (pathname === '/frame') {
      response.end('<p id="inner">Teks di dalam bingkai</p>');
    } else if (pathname === '/around') {
      // A frame with another one inside.
      response.end(`<iframe src="${searchParams.get('inner') ?? ''}"></iframe>`);
    } else response.end(body);
  };
  const servers = [createServer(answer), createServer(answer)];
  const [port = 0, otherPort = 0] = await Promise.all(
    servers.map(async (server) => {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      return (server.address() as AddressInfo).port;
    }),
  );
  const site: Site = {
    url: `http://localhost:${port}/`,
    port,
    otherPortUrl: `http://localhost:${otherPort}/`,
    requests,
    show: (next) => {
      body = `<!doctype html><title>Halaman contoh</title>${next}`;
    },
  };
  return { site, servers };
};

/** In one page only: the usual way opens a tab for the results, and that closes the popup. */
export const expectAccessible = async (page: Page, where: string): Promise<void> => {
  const { violations } = await new AxeBuilder({ page }).setLegacyMode().analyze();
  expect(
    violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ html }) => html).join(' ')}`),
    where,
  ).toEqual([]);
};

export interface Extension {
  readonly id: string;
  readonly context: BrowserContext;
  /** Presses the button of the extension like a person does, and gives the popup that opens. */
  readonly click: (page: Page) => Promise<Page>;
  /** One of its pages in a tab, without a click on the button. */
  readonly openTab: (file: 'popup.html' | 'access.html') => Promise<Page>;
  readonly store: (values: Readonly<Record<string, unknown>>) => Promise<void>;
  readonly stored: () => Promise<Record<string, unknown>>;
}

export const test = base.extend<
  { isAllowed: boolean; site: Site; extension: Extension },
  { hub: TestServer }
>({
  hub: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads the names of the fixtures here.
    async ({}, use) => {
      const server = await createTestServer({
        engine: createTroubledEngine(40),
        pageDirectory: PAGE_DIRECTORY,
      });
      await use(server);
      await server.stop();
    },
    { scope: 'worker', timeout: 60_000 },
  ],
  /**
   * Nobody can press "Allow" in Chrome's own question here. So a copy of the build has the access
   * to 127.0.0.1 from the start, with this one line changed. Without it, the build is unchanged.
   */
  isAllowed: [true, { option: true }],
  // eslint-disable-next-line no-empty-pattern -- Playwright reads the names of the fixtures here.
  site: async ({}, use) => {
    const { site, servers } = await startSite();
    await use(site);
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  },
  extension: async ({ isAllowed }, use) => {
    const folder = mkdtempSync(join(tmpdir(), 'ai-hub-extension-'));
    const build = join(folder, 'build');
    const profile = join(folder, 'profile');
    cpSync(BUILD_DIRECTORY, build, { recursive: true });
    if (isAllowed) {
      const path = join(build, 'manifest.json');
      const { optional_host_permissions, ...manifest } = JSON.parse(
        readFileSync(path, 'utf8'),
      ) as Record<string, unknown>;
      writeFileSync(
        path,
        JSON.stringify({ ...manifest, host_permissions: optional_host_permissions }),
      );
    }
    const context = await chromium.launchPersistentContext(profile, {
      // The full browser without a window. The smaller one has no extensions.
      channel: 'chromium',
      locale: 'en-US',
      args: [
        `--disable-extensions-except=${build}`,
        `--load-extension=${build}`,
        '--enable-unsafe-extension-debugging',
        '--remote-debugging-port=0',
        // The network guard: no other name leads anywhere.
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
      ],
    });
    const errors: string[] = [];
    context.on('weberror', (error) => errors.push(error.error().message));
    const browser = context.browser();
    if (!browser) throw new Error('The profile has no browser');
    const session = await browser.newBrowserCDPSession();
    const call = session.send.bind(session) as (
      method: string,
      params?: object,
    ) => Promise<unknown>;
    const { extensions } = (await call('Extensions.getExtensions')) as {
      extensions: { id: string }[];
    };
    const id = extensions[0]?.id ?? '';
    const popupUrl = `chrome-extension://${id}/popup.html`;
    const connections: { close: () => Promise<void> }[] = [];

    const openTab: Extension['openTab'] = async (file) => {
      const page = await context.newPage();
      await page.goto(`chrome-extension://${id}/${file}`);
      return page;
    };
    const inExtension = async <R, A>(action: (values: A) => R, values: A): Promise<Awaited<R>> => {
      const page = await openTab('access.html');
      const result = await page.evaluate(action as (values: unknown) => R, values);
      await page.close();
      return result;
    };

    await use({
      id,
      context,
      openTab,
      store: (values) => inExtension((given) => chrome.storage.local.set(given), values),
      stored: () =>
        inExtension((keys) => chrome.storage.local.get(keys as unknown as readonly string[]), null),
      click: async (page) => {
        await page.bringToFront();
        const own = await context.newCDPSession(page);
        const { targetInfo } = await own.send('Target.getTargetInfo');
        // The button belongs to the tab around the page.
        const { targetInfos } = (await call('Target.getTargets', {
          filter: [{ type: 'tab' }],
        })) as { targetInfos: { targetId: string; url: string }[] };
        const tabs = targetInfos.filter(({ url }) => url === targetInfo.url);
        expect(tabs, 'tabs with this address').toHaveLength(1);
        await call('Extensions.triggerAction', { id, targetId: tabs[0]?.targetId });
        // Playwright does not follow a popup, but a second connection finds it.
        const [port] = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n');
        let popup: Page | undefined;
        await expect
          .poll(async () => {
            const second = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
            popup = second
              .contexts()
              .flatMap((other) => other.pages())
              .find((other) => other.url() === popupUrl);
            if (popup) connections.push(second);
            else await second.close();
            return popup !== undefined;
          })
          .toBe(true);
        if (!popup) throw new Error('The popup did not open');
        popup.on('pageerror', (error) => errors.push(error.message));
        await expect(popup.locator('#text, #problem')).toBeVisible();
        return popup;
      },
    });
    expect(errors, 'page errors').toEqual([]);
    for (const connection of connections) await connection.close();
    await context.close();
    rmSync(folder, { recursive: true, force: true });
  },
});
