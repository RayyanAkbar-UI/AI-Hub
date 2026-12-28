import { createTranslator } from '@ai-hub/i18n';
import type { Browser, Page } from '@playwright/test';
import { createEngine } from '../../api/src/engine.ts';
import { createFakeBrowser, createTestServer, type TestServer } from '../../api/test/support.ts';
import {
  enter,
  expect,
  notice,
  PAGE_DIRECTORY,
  signIn,
  signOut,
  startTask,
  test,
} from './fixtures.ts';

/* The two points that G5 left open, tried in another way than by their own tests (P6-05). */

const SIZES = [
  [320, 256],
  [360, 225],
  [640, 419],
  [640, 421],
  [320, 480],
  [853, 533],
] as const;

/** A server whose controlled browser waits at the first reading until `release`. */
const serve = async (browser: Browser, pauseSeconds: number) => {
  const reached = Promise.withResolvers<undefined>();
  const open = Promise.withResolvers<undefined>();
  const actions: string[] = [];
  const controlled = createFakeBrowser(async (type) => {
    actions.push(type);
    if (type === 'read') {
      reached.resolve(undefined);
      await open.promise;
    }
    return undefined;
  });
  const server = await createTestServer({
    engine: createEngine({ pauseMs: 5, browser: controlled }),
    pageDirectory: PAGE_DIRECTORY,
    pauseSeconds,
  });
  const context = await browser.newContext({ baseURL: server.browser().origin });
  return {
    server,
    actions,
    page: await context.newPage(),
    reached: reached.promise,
    release: () => open.resolve(undefined),
    stop: async () => {
      await context.close();
      await server.stop();
    },
  };
};
type Served = Awaited<ReturnType<typeof serve>>;

/** How the only task of this server has ended, or an empty text. */
const ending = async ({ dump }: TestServer): Promise<string> =>
  /kind\W+(run\.(?:cancelled|completed|failed))\W/.exec(await dump())?.[1] ?? '';

/** The control in focus, and how many of 25 places on it have something else on top. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement;
    // A heading gets the focus from the page after a change of view. It is no control.
    if (!element || element === document.body || element.matches('[tabindex="-1"]')) {
      return undefined;
    }
    const box = element.getBoundingClientRect();
    let seen = 0;
    for (let index = 0; index < 25; index += 1) {
      const x = box.left + (box.width * ((index % 5) + 0.5)) / 5;
      const y = box.top + (box.height * (Math.floor(index / 5) + 0.5)) / 5;
      const found = document.elementFromPoint(x, y);
      if (found && (element.contains(found) || found.contains(element))) seen += 1;
    }
    return { name: element.outerHTML.slice(0, 140), seen };
  });

for (const locale of ['id', 'en'] as const) {
  const t = createTranslator(locale);
  const pauseTask = async ({ page, reached, release }: Served): Promise<void> => {
    await page.goto('/#agent');
    await startTask(page, locale, 'Daftarkan');
    await reached;
    const asked = page.waitForRequest('**/runs/*/pause');
    await page
      .locator('.stop-bar')
      .getByRole('button', { name: t('pause.action') })
      .click();
    await asked;
    release();
    await expect(notice(page)).toHaveText(t('pause.on'));
  };

  // QA-G5-04. The page says that the task stops by itself, and that no action is carried out.
  test(`a task paused before a sign-out stops by itself and sends nothing, ${locale}`, async ({
    browser,
  }) => {
    const served = await serve(browser, 12);
    const { page, server, actions } = served;
    try {
      const person = await enter(page, server, { locale });
      await pauseTask(served);
      await page.goto('/#account');
      await expect(page.getByText(t('server.signOutBody', { minutes: 10 }))).toBeVisible();
      await signOut(page, locale);
      const before = actions.length;
      await expect.poll(() => ending(server), { timeout: 30_000 }).toBe('run.cancelled');
      expect(actions).toHaveLength(before);
      await signIn(page, person, locale);
      await expect(notice(page)).toBeVisible();
      await expect(notice(page)).not.toHaveText(t('pause.on'));
      await expect(notice(page)).not.toContainText(t('server.runCompleted'));
    } finally {
      await served.stop();
    }
  });

  // QA-G5-05. Also other windows, and also just above the height at which the bar is moved.
  test(`a pause hides no control in focus in any small window, ${locale}`, async ({ browser }) => {
    test.setTimeout(240_000);
    const served = await serve(browser, 600);
    const { page, server } = served;
    try {
      await enter(page, server, { locale });
      await pauseTask(served);
      const hidden: string[] = [];
      const walked: Record<string, number> = {};
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        for (const view of ['agent', 'ask', 'account']) {
          await page.goto(`/#${view}`);
          await expect(page.locator('.stop-bar')).toBeVisible();
          const names = new Set<string>();
          for (const key of ['Tab', 'Shift+Tab']) {
            for (let presses = 0; presses < 45; presses += 1) {
              await page.keyboard.press(key);
              const found = await focused(page);
              if (!found) continue;
              names.add(found.name);
              if (found.seen === 0) hidden.push(`${width}x${height} ${view} ${key} ${found.name}`);
            }
          }
          walked[`${width}x${height} ${view}`] = names.size;
        }
      }
      expect([...new Set(hidden)]).toEqual([]);
      for (const count of Object.values(walked)) expect(count).toBeGreaterThan(8);
    } finally {
      await served.stop();
    }
  });
}
