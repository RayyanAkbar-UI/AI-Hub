import { sampleArtifacts } from '@ai-hub/fixtures';
import { createTranslator, type Translate } from '@ai-hub/i18n';
import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  allowInspection,
  appData,
  blockNetwork,
  canReachInternet,
  close,
  closeHiddenWindow,
  closeHiddenWindowWhile,
  closeMainWindow,
  describeFront,
  downloads,
  evidence,
  install,
  pressWithCtrl,
  program,
  runningCount,
  screenPicture,
  start,
  startAgain,
  unblockNetwork,
  uninstall,
  until,
  windowTitle,
  type ZoomKey,
} from './windows.ts';

const id = createTranslator('id');
const en = createTranslator('en');
const VIEWS = [
  'chat/new',
  'research',
  'documents',
  'studio',
  'developer',
  'agent',
  'voice',
  'automation',
  'conversations',
  'projects',
  'settings',
];

const status = (page: Page) => page.getByRole('status');
const show = (page: Page, view: string) =>
  page.evaluate((hash) => {
    location.hash = hash;
  }, view);
const picture = (page: Page, name: string) =>
  page.screenshot({ path: join(evidence, `${name}.png`) });

const runTask = async (page: Page, t: Translate, prompt: string) => {
  await page.getByRole('textbox', { name: t('composer.promptLabel') }).fill(prompt);
  // A start before the cost is shown would ask for a second one.
  await expect(page.locator('.composer .estimate')).toContainText(/\d/);
  await page.getByRole('button', { name: t('run.start') }).click();
  await expect(status(page)).toHaveText(/^(?:Simulasi selesai|Simulation complete)\./);
};

/** Keeps the database busy, so that every write waits until it is released. */
const holdStorage = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('ai-hub-demo');
        open.onsuccess = () => {
          const store = open.result.transaction('state', 'readwrite').objectStore('state');
          Object.assign(globalThis, { isHeld: true });
          const next = () => {
            if (Reflect.get(globalThis, 'isHeld')) store.get('current').onsuccess = next;
            else open.result.close();
          };
          store.get('current').onsuccess = () => {
            resolve();
            next();
          };
        };
      }),
  );
const releaseStorage = (page: Page) =>
  page.evaluate(() => void Object.assign(globalThis, { isHeld: false }));

/** Keeps the keys and the changes of focus that reach the page. Only listens, cancels nothing. */
const recordKeys = (page: Page) =>
  page.evaluate(() => {
    const recorded: string[] = [];
    Object.assign(globalThis, { recorded });
    const keep = (event: Event) => {
      const at = Math.round(performance.timeOrigin + event.timeStamp);
      const key = event instanceof KeyboardEvent ? ` ${event.key} ctrl=${event.ctrlKey}` : '';
      recorded.push(`${at} ${event.type}${key}`);
    };
    addEventListener('keydown', keep, { capture: true });
    addEventListener('focus', keep);
    addEventListener('blur', keep);
  });
/** What `recordKeys` has kept since the last call, and whether the page has the focus. */
const takeKeys = (page: Page) =>
  page.evaluate(() => {
    const recorded = Reflect.get(globalThis, 'recorded') as string[];
    return JSON.stringify({ hasFocus: document.hasFocus(), page: recorded.splice(0) });
  });
const pixelRatio = (page: Page) => page.evaluate(() => devicePixelRatio);

/** Presses Ctrl and this key once. If that has no effect, it says where the keys went, and fails. */
const zoomWithKeys = async (page: Page, key: ZoomKey, expected: number) => {
  await takeKeys(page);
  const focus = pressWithCtrl(key);
  try {
    await expect
      .poll(() => pixelRatio(page), `zoom after Ctrl and ${key}`)
      .toBeCloseTo(expected, 2);
  } catch (error) {
    // The page is asked first, before a new process could change which window is in front.
    try {
      console.log(`Ctrl and ${key} had no effect. ${focus}; ${await takeKeys(page)}`);
      console.log(describeFront('zoom-key-lost'));
    } catch (problem) {
      // Without the text of the error, which would repeat the whole command.
      console.log(`No diagnosis: ${problem instanceof Error ? problem.name : typeof problem}`);
    }
    throw error;
  }
  return `${focus}; ${await takeKeys(page)}`;
};

const expectFirstLaunch = async (page: Page) => {
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('.introduction')).toBeVisible();
  await expect(page.locator('.message-user')).toHaveCount(0);
};

const skipIntroduction = async (page: Page, t: Translate) => {
  await page.getByRole('button', { name: t('onboarding.next'), exact: true }).click();
  await page.getByRole('button', { name: t('onboarding.skip'), exact: true }).click();
  await expect(page.locator('.introduction')).toHaveCount(0);
};

test.describe.configure({ mode: 'serial' });
test.beforeAll(allowInspection);
test.afterAll(unblockNetwork);

test('installs without questions and starts in Bahasa Indonesia', async () => {
  expect(existsSync(program)).toBe(false);
  await install();
  const app = await start();
  const { page } = app;
  await expectFirstLaunch(page);
  await expect.poll(windowTitle).toBe(id('app.documentTitle'));
  await picture(page, 'first-start-id');
  await close(app);
});

test('gives the page no way out of the window', async () => {
  const app = await start();
  const { page } = app;
  const result = await page.evaluate(async () => {
    const outcome = (work: Promise<unknown>) =>
      work.then(
        () => 'allowed',
        () => 'refused',
      );
    const tauri = (
      globalThis as unknown as {
        __TAURI_INTERNALS__: { invoke: (name: string, args?: object) => Promise<unknown> };
      }
    ).__TAURI_INTERNALS__;
    return {
      secure: isSecureContext,
      policy: document
        .querySelector('meta[http-equiv="Content-Security-Policy"]')
        ?.getAttribute('content'),
      workers: (await navigator.serviceWorker.getRegistrations()).length,
      fetch: await outcome(fetch('https://example.com/')),
      commands: await Promise.all(
        ['plugin:app|version', 'plugin:window|close', 'plugin:webview|create_webview_window'].map(
          (name) => outcome(tauri.invoke(name)),
        ),
      ),
    };
  });
  expect(result.policy).toContain("connect-src 'none'");
  expect(result).toMatchObject({
    secure: true,
    workers: 0,
    fetch: 'refused',
    commands: ['refused', 'refused', 'refused'],
  });

  // Neither a link in the window nor a new window can show another site.
  await page.evaluate(() => {
    open('https://example.com/');
    location.href = 'https://example.com/';
  });
  await page.waitForTimeout(2_000);
  expect(page.url()).toMatch(/^http:\/\/tauri\.localhost\//);
  expect(app.context.pages()).toHaveLength(1);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await close(app);
});

test('keeps language, theme and conversation after a restart', async () => {
  let app = await start();
  await skipIntroduction(app.page, id);
  await runTask(app.page, id, id('sample.study_plan'));
  await app.page.getByRole('radio', { name: 'English' }).check();
  await app.page.getByRole('radio', { name: 'Light' }).check();
  await expect(app.page.locator('.message-user')).toHaveCount(1);
  await expect.poll(windowTitle).toBe(en('app.documentTitle'));
  await close(app);

  app = await start();
  await expect(app.page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(app.page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(app.page.locator('.message-user')).toHaveText(/statistika/);
  await picture(app.page, 'after-restart-en');
  await close(app);
});

test('keeps the last typed text when the window closes, in both languages', async () => {
  test.setTimeout(240_000);
  for (const [language, t] of [
    ['Bahasa Indonesia', id],
    ['English', en],
  ] as const) {
    const field = (page: Page) => page.getByRole('textbox', { name: t('composer.promptLabel') });
    // 0 means that the close message follows the last key at once.
    for (const [round, waitMs, isLate] of [
      [1, 0, false],
      [2, 0, false],
      [3, 0, false],
      [4, 50, false],
      [5, 0, true],
    ] as const) {
      let app = await start();
      await app.page.getByRole('radio', { name: language }).check();
      await expect.poll(windowTitle).toBe(t('app.documentTitle'));
      await field(app.page).fill('');
      await expect(app.page.locator('html[data-unsaved]')).toHaveCount(0);
      await field(app.page).focus();
      if (isLate) await holdStorage(app.page);
      const text = `draft${round}`;
      closeMainWindow(t('app.documentTitle'), { keys: text, waitMs });
      if (isLate) {
        await sleep(1_000);
        expect(runningCount(), 'the window waits').toBe(1);
        await releaseStorage(app.page);
      }
      await until('the app has ended', () => runningCount() === 0);
      await close(app);

      app = await start();
      await expect(app.page.locator('.credits')).toBeVisible();
      const kept = await field(app.page).inputValue();
      console.log(
        `${language}: closed ${waitMs} ms after the last key${isLate ? ', storage 1 s late' : ''}: "${kept}" of "${text}"`,
      );
      expect(kept).toBe(text);
      await close(app);
    }
  }
});

test('stays open with a warning while the text cannot be stored', async () => {
  test.setTimeout(120_000);
  for (const [language, t] of [
    ['Bahasa Indonesia', id],
    ['English', en],
  ] as const) {
    let app = await start();
    const { page } = app;
    const title = t('app.documentTitle');
    await page.getByRole('radio', { name: language }).check();
    await expect.poll(windowTitle).toBe(title);
    const field = page.getByRole('textbox', { name: t('composer.promptLabel') });
    await field.fill('');
    await expect(page.locator('html[data-unsaved]')).toHaveCount(0);
    await field.focus();
    await holdStorage(page);
    closeMainWindow(title, { keys: 'waiting' });
    await expect(status(page)).toHaveText(t('error.storage'), { timeout: 10_000 });
    expect(runningCount()).toBe(1);
    await expect(field).toHaveValue('waiting');

    // Once the text is stored, the warning goes and the window closes normally.
    await releaseStorage(page);
    await expect(page.locator('html[data-unsaved]')).toHaveCount(0);
    await expect(page.getByText(t('error.storage'))).toHaveCount(0);
    closeMainWindow(title);
    await until('the app has ended', () => runningCount() === 0);
    await close(app);
    app = await start();
    await expect(app.page.getByRole('textbox', { name: t('composer.promptLabel') })).toHaveValue(
      'waiting',
    );

    // After the warning, a second close ends the app in any case.
    await holdStorage(app.page);
    await app.page.getByRole('textbox', { name: t('composer.promptLabel') }).fill('given up');
    closeMainWindow(title);
    await expect(status(app.page)).toHaveText(t('error.storage'), { timeout: 10_000 });
    closeMainWindow(title);
    await until('the app has ended', () => runningCount() === 0);
    await close(app);
  }
  const app = await start();
  await app.page.getByRole('textbox', { name: en('composer.promptLabel') }).fill('');
  await expect(app.page.locator('html[data-unsaved]')).toHaveCount(0);
  await close(app);
});

test('closes and keeps the text after its hidden window was closed', async () => {
  const field = (page: Page) => page.getByRole('textbox', { name: en('composer.promptLabel') });
  let app = await start();
  await expect.poll(windowTitle).toBe(en('app.documentTitle'));
  await field(app.page).focus();
  await closeHiddenWindow();
  expect(runningCount()).toBe(1);
  closeMainWindow(en('app.documentTitle'), { keys: 'kept' });
  await close(app);

  app = await start();
  await expect(app.page.locator('.credits')).toBeVisible();
  await expect(field(app.page)).toHaveValue('kept');
  await field(app.page).fill('');
  await expect(app.page.locator('html[data-unsaved]')).toHaveCount(0);
  await close(app);
});

test('ends when its hidden window is closed during the close', async () => {
  test.setTimeout(180_000);
  const field = (page: Page) => page.getByRole('textbox', { name: en('composer.promptLabel') });
  for (const state of ['closed', 'waiting'] as const) {
    // The first moment is short, so the program can be faster than the message.
    let isHit = false;
    for (let round = 1; round <= 5 && !isHit; round += 1) {
      let app = await start();
      await expect.poll(windowTitle).toBe(en('app.documentTitle'));
      const text = `${state} ${round}`;
      await field(app.page).fill(text);
      await expect(app.page.locator('html[data-unsaved]')).toHaveCount(0);
      isHit = closeHiddenWindowWhile(state, en('app.documentTitle'));
      console.log(`${text}: hidden window ${isHit ? 'closed in time' : 'already gone'}`);
      await close(app);

      app = await start();
      await expect(app.page.locator('.credits')).toBeVisible();
      await expect(field(app.page)).toHaveValue(text);
      await field(app.page).fill('');
      await expect(app.page.locator('html[data-unsaved]')).toHaveCount(0);
      await close(app);
    }
    expect(isHit, state).toBe(true);
  }
});

test('saves every sample file unchanged to the Downloads folder', async () => {
  const app = await start();
  const { page } = app;
  for (const { displayName } of sampleArtifacts)
    rmSync(join(downloads, displayName), { force: true });
  const saved: string[] = [];
  for (const view of ['documents', 'studio']) {
    await show(page, view);
    const buttons = page.getByRole('button', { name: /^Download \S+\.\w+$/ });
    await expect(buttons.first()).toBeVisible();
    for (const button of await buttons.all()) {
      const name = (await button.getAttribute('aria-label'))?.replace(/^Download /, '') ?? '';
      const expected = sampleArtifacts.find(({ displayName }) => displayName === name);
      expect(expected, name).toBeDefined();
      await button.click();
      const path = join(downloads, name);
      await until(`${name} is saved`, () => existsSync(path));
      await expect
        .poll(() => createHash('sha256').update(readFileSync(path)).digest('hex'), name)
        .toBe(expected?.sha256);
      saved.push(name);
    }
  }
  expect(saved.sort()).toEqual(sampleArtifacts.map(({ displayName }) => displayName).sort());
  await close(app);
});

test('shows the license texts in a second window', async () => {
  const app = await start();
  const { page, context } = app;
  await show(page, 'settings');
  const link = page.getByRole('link', { name: en('about.licenses') });
  await link.click();
  await expect.poll(() => context.pages().length).toBe(2);
  const notices = context.pages().find((item) => item !== page);
  const body = notices?.locator('body');
  await expect(body ?? page.locator('none')).toContainText('option-ext 0.2.0 (MPL-2.0)');
  await expect(body ?? page.locator('none')).toContainText('Microsoft WebView2 loader');
  await expect(body ?? page.locator('none')).toContainText('SIL OPEN FONT LICENSE');
  // A second click shows the same window again.
  await link.click();
  await page.waitForTimeout(1_000);
  expect(context.pages()).toHaveLength(2);
  expect(page.url()).toContain('#settings');
  // Closing the main window closes this one too, and with it the app.
  closeMainWindow(en('app.documentTitle'));
  await until('the app has ended', () => runningCount() === 0);
  await close(app);
});

test('keeps two open windows in step', async () => {
  const app = await start();
  const second = await startAgain(app);
  expect(runningCount()).toBe(2);
  await show(second, 'chat/new');
  await runTask(second, en, 'Second window');
  await show(app.page, 'conversations');
  await expect(app.page.getByRole('main').getByText('Second window')).toBeVisible();
  await expect(second.locator('.message-assistant')).toHaveCount(1);
  await close(app);
});

test('fits the window at 200% zoom in both languages', async () => {
  const app = await start();
  const { page } = app;
  const size = () => page.evaluate(() => ({ ratio: devicePixelRatio, width: innerWidth }));
  const before = await size();
  await recordKeys(page);
  for (const zoom of [1.1, 1.25, 1.5, 1.75, 2]) {
    const seen = await zoomWithKeys(page, '+', before.ratio * zoom);
    // For comparison with a key that has no effect.
    if (zoom === 1.1) console.log(`Ctrl and + worked. ${seen}`);
  }
  const zoomed = await size();
  expect(Math.abs(zoomed.width - before.width / 2)).toBeLessThan(12);
  for (const [name, language] of [
    ['Bahasa Indonesia', 'id'],
    ['English', 'en'],
  ] as const) {
    await show(page, 'settings');
    await page.getByRole('main').getByRole('radio', { name }).check();
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    for (const view of VIEWS) {
      await show(page, view);
      // Changes together with the view. No reload, because the zoom must stay.
      await expect(page.locator(`.rail-link[href="#${view}"]`)).toHaveAttribute(
        'aria-current',
        'page',
      );
      expect(await size(), `zoom of ${view}`).toEqual(zoomed);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${view} in ${language}`).toBeLessThanOrEqual(0);
    }
    await show(page, 'chat/new');
    await expect(page.locator('.rail-link[href="#chat/new"]')).toHaveAttribute(
      'aria-current',
      'page',
    );
    // Of the screen, because the picture of the page showed the normal size.
    console.log(`Zoom in ${language}: ${JSON.stringify({ before, zoomed })}`);
    screenPicture(`zoom-200-${language}`);
    expect(await size(), 'zoom after the picture').toEqual(zoomed);
  }
  await zoomWithKeys(page, '0', before.ratio);
  await close(app);
});

test('starts and runs a task with its network access blocked', async () => {
  expect(canReachInternet(), 'before').toBe(true);
  blockNetwork();
  expect(canReachInternet(), 'blocked').toBe(false);
  const app = await start();
  await show(app.page, 'chat/new');
  await runTask(app.page, en, 'Without internet');
  await picture(app.page, 'offline-en');
  await close(app);
  unblockNetwork();
});

test('keeps the data when it is removed or installed again', async () => {
  // Installing over the old version, as an update would.
  await install();
  let app = await start();
  await expect(app.page.locator('html')).toHaveAttribute('lang', 'en');
  await close(app);

  await uninstall();
  expect(existsSync(appData)).toBe(true);
  await install();
  app = await start();
  await expect(app.page.locator('html')).toHaveAttribute('data-theme', 'light');
  await show(app.page, 'conversations');
  await expect(app.page.getByRole('main').getByText('Without internet')).toBeVisible();
  await close(app);
});

test('deletes the demo data inside the app', async () => {
  const app = await start();
  const { page } = app;
  await show(page, 'settings');
  await page.getByRole('button', { name: en('reset.action') }).click();
  await page.getByRole('button', { name: en('reset.confirm'), exact: true }).click();
  await expect(status(page)).toHaveText(id('reset.done'));
  await expectFirstLaunch(page);
  await skipIntroduction(page, id);
  await page.getByRole('radio', { name: 'English' }).check();
  await close(app);
});

test('finishes a deletion before the window closes, in both languages', async () => {
  test.setTimeout(180_000);
  for (const [language, t] of [
    ['Bahasa Indonesia', id],
    ['English', en],
  ] as const) {
    // Storage that is late, and storage that takes longer than the window waits.
    for (const isTooLate of [false, true]) {
      let app = await start();
      const { page } = app;
      const title = t('app.documentTitle');
      await page.getByRole('radio', { name: language }).first().check();
      await expect.poll(windowTitle).toBe(title);
      await show(page, 'chat/new');
      await runTask(page, t, 'Rahasia');
      await expect(page.locator('html[data-unsaved]')).toHaveCount(0);

      await holdStorage(page);
      await page.getByRole('button', { name: t('reset.action'), exact: true }).click();
      await page.getByRole('button', { name: t('reset.confirm'), exact: true }).click();
      closeMainWindow(title);
      if (isTooLate) {
        await expect(status(page)).toHaveText(t('error.storage'), { timeout: 10_000 });
        expect(runningCount(), 'the window stays open').toBe(1);
        await releaseStorage(page);
        // The deletion also returns to the first language.
        await expect(status(page)).toHaveText(id('reset.done'));
        await expect(page.locator('html[data-unsaved]')).toHaveCount(0);
        closeMainWindow(id('app.documentTitle'));
      } else {
        await sleep(1_000);
        expect(runningCount(), 'the window waits').toBe(1);
        await releaseStorage(page);
      }
      await until('the app has ended', () => runningCount() === 0);
      await close(app);

      app = await start();
      await expectFirstLaunch(app.page);
      await expect(app.page.locator('.rail .conversation-list a')).toHaveCount(0);
      await close(app);
    }
  }
});

test('removes the data too when the person chooses that', async () => {
  await uninstall('/DELETEAPPDATA');
  await until('the data is deleted', () => !existsSync(appData));
  await install();
  const app = await start();
  await expectFirstLaunch(app.page);
  await close(app);
  await uninstall('/DELETEAPPDATA');
});
