import { createTranslator } from '@ai-hub/i18n';
import { expect, test, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { expectFirstLaunch, runTask, show, skipIntroduction, status } from './steps.ts';
import {
  allowInspection,
  appData,
  close,
  closeMainWindow,
  install,
  installedVersions,
  phase1Installer,
  program,
  runningCount,
  start,
  uninstall,
  until,
  webViewClosed,
  type App,
} from './windows.ts';

/** Runs after installed-app.spec.ts, which leaves no app and no data behind. */
const id = createTranslator('id');
const en = createTranslator('en');
const OLD = ['0.1.0', '0.1.0'];
const NEW = ['0.2.0', '0.2.0'];
const PROMPT = 'Rencana dari Fase 1';
const LATER = 'Added after the update';

/**
 * With the button of the window. The app of Phase 1 can wait forever when taskkill closes its
 * hidden window, which later versions repaired.
 */
const closeOldApp = async ({ browser }: App, title: string): Promise<void> => {
  await browser.close();
  closeMainWindow(title);
  await until('the old app has ended', () => runningCount() === 0);
  await webViewClosed();
};

const providers = (page: Page) => page.getByRole('heading', { name: en('providers.title') });
const listed = (page: Page, text: string) => page.getByRole('main').getByText(text);

test.describe.configure({ mode: 'serial' });
test.beforeAll(allowInspection);

test('installs the app of Phase 1 and fills it', async () => {
  expect(existsSync(program)).toBe(false);
  expect(existsSync(appData)).toBe(false);
  await install(phase1Installer);
  expect(installedVersions()).toEqual(OLD);
  const app = await start();
  const { page } = app;
  await expectFirstLaunch(page);
  await skipIntroduction(page, id);
  await runTask(page, id, PROMPT);
  await page.getByRole('radio', { name: 'English' }).check();
  await page.getByRole('radio', { name: 'Light' }).check();
  // Not only the version: this page does not have what came later.
  await show(page, 'settings');
  await expect(page.getByRole('heading', { name: en('settings.modes') })).toBeVisible();
  await expect(providers(page)).toHaveCount(0);
  await expect(page.locator('html[data-unsaved]')).toHaveCount(0);
  await closeOldApp(app, en('app.documentTitle'));
});

test('updates it and keeps conversation, language and theme', async () => {
  await install();
  expect(installedVersions()).toEqual(NEW);
  const app = await start();
  const { page } = app;
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('.introduction')).toHaveCount(0);
  await show(page, 'conversations');
  await expect(listed(page, PROMPT)).toBeVisible();
  await show(page, 'settings');
  await expect(providers(page)).toBeVisible();
  // From here on, the data has parts that the old app does not know.
  await show(page, 'chat/new');
  await runTask(page, en, LATER);
  await expect(page.locator('html[data-unsaved]')).toHaveCount(0);
  await close(app);
});

test('keeps newer data when the old app is installed over the new one', async () => {
  await install(phase1Installer);
  expect(installedVersions()).toEqual(OLD);
  const old = await start();
  // It can't read them, says so and waits for a decision of the person.
  await expect(status(old.page)).toHaveText(id('error.validationFailed'));
  await expect(old.page.locator('.message-user')).toHaveCount(0);
  await closeOldApp(old, id('app.documentTitle'));

  await install();
  expect(installedVersions()).toEqual(NEW);
  const app = await start();
  await expect(app.page.locator('html')).toHaveAttribute('lang', 'en');
  await show(app.page, 'conversations');
  await expect(listed(app.page, PROMPT)).toBeVisible();
  await expect(listed(app.page, LATER)).toBeVisible();
  await close(app);
  await uninstall('/DELETEAPPDATA');
  await until('the data is deleted', () => !existsSync(appData));
});

test('updates while the old app is open, and keeps what it had stored', async () => {
  await install(phase1Installer);
  const old = await start();
  await skipIntroduction(old.page, id);
  await runTask(old.page, id, PROMPT);
  await expect(old.page.locator('html[data-unsaved]')).toHaveCount(0);
  await old.browser.close();
  expect(runningCount()).toBe(1);

  await install();
  // Without questions, the installer ends the old app itself.
  await until('the old app has ended', () => runningCount() === 0);
  await webViewClosed();
  expect(installedVersions()).toEqual(NEW);
  const app = await start();
  await show(app.page, 'conversations');
  await expect(listed(app.page, PROMPT)).toBeVisible();
  await close(app);
  await uninstall('/DELETEAPPDATA');
});
