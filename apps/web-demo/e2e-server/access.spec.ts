import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { start, taskRequest } from '../../api/test/support.ts';
import { findClipped } from '../e2e/layout-checks.ts';
import { endAccess } from './access.ts';
import {
  chooseLanguage,
  expect,
  expectAccessible,
  notice,
  signIn,
  startTask,
  test,
  type Locale,
} from './fixtures.ts';
import { wordsOf } from './library.ts';

const open = async (
  page: Page,
  person: { readonly email: string; readonly password: string },
  locale: Locale,
): Promise<void> => {
  await page.goto('/');
  await chooseLanguage(page, locale);
  await signIn(page, { ...person, invite: '' }, locale);
};

/** Every place where something could be started or added before the end. */
const PLACES = [
  '#chat/new',
  '#research',
  '#documents',
  '#studio',
  '#agent',
  '#temporary',
  '#projects',
  '#instructions',
  '#workflows',
  '#settings',
  '#credits',
] as const;

for (const locale of ['id', 'en'] as const) {
  const words = wordsOf(locale);
  const { t } = words;
  /** The part of a text before its time. */
  const before = (key: 'access.soon' | 'access.expired' | 'access.revoked'): string =>
    t(key, { time: '|' }).split('|')[0] ?? '';
  const banner = (page: Page) => page.locator('.service-state');

  test(`says how long an access lasts, before and after the account exists (${locale})`, async ({
    page,
    server,
  }) => {
    await page.goto('/');
    await chooseLanguage(page, locale);
    await expect(page.getByText(t('access.length', { days: 30, after: 30 }))).toBeVisible();
    const person = await server.addPerson(100);
    await signIn(page, { ...person, invite: '' }, locale);
    await expect(banner(page)).toBeEmpty();
    await page.goto('/#account');
    const section = page.getByRole('region', { name: t('access.title') });
    await expect(section).toContainText(t('access.daysLeft', { days: 29 }));
    await expectAccessible(page, 'active');

    await endAccess(server, person, '3 days 1 hour');
    await page.reload();
    await expect(section).toContainText(t('access.daysLeft', { days: 3 }));
    // This page says it itself, all others in a banner.
    await expect(banner(page)).toBeEmpty();
    await page.goto('/#chat');
    await expect(banner(page)).toContainText(before('access.soon'));
    await expect(page.getByRole('button', { name: words.run })).toBeVisible();
    await banner(page)
      .getByRole('link', { name: t('access.toAccount') })
      .click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('nav.account'));

    await endAccess(server, person, '5 hours');
    await page.reload();
    await expect(section).toContainText(t('access.lastDay'));
  });

  test(`notices the end in the middle of the work (${locale})`, async ({ page, server }) => {
    const person = await server.addPerson(100);
    await open(page, person, locale);
    await startTask(page, locale, 'Halo');
    await expect(notice(page)).toHaveText(words.completed);
    await page.getByRole('textbox', { name: words.prompt }).fill('Halo lagi');
    await expect(page.locator('.composer .estimate')).toHaveText(/^[^…]+$/);
    // Only now. With an earlier end, the estimate already tells it, and there is no button to press.
    await endAccess(server, person, '-1 second');
    await page.getByRole('button', { name: words.run }).click();
    await expect(notice(page)).toHaveText(t('reason.accessEnded'));
    await expect(banner(page)).toContainText(before('access.expired'));
    await expect(page.getByText(t('access.noTask'))).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    // What was there stays readable.
    await expect(page.locator('.message-user')).toContainText('Halo');
    await expect(page.locator('.message-assistant')).toBeVisible();
  });

  test(`a running task can still be stopped after the end (${locale})`, async ({
    page,
    server,
  }) => {
    const person = await server.addPerson(100);
    await open(page, person, locale);
    await startTask(page, locale, 'hang');
    await expect(page.locator('.live .message-text')).not.toBeEmpty();
    await endAccess(server, person, '-1 second');
    await page.goto('/#account');
    await page.reload();
    const stop = page.locator('.stop-bar').getByRole('button');
    await expect(stop).toHaveText([words.stop]);
    await stop.click();
    await expect(notice(page)).toContainText(words.returned);
  });

  for (const state of ['expired', 'revoked'] as const) {
    test(`offers nothing that would fail, but reading, export and deletion (${state}, ${locale})`, async ({
      page,
      server,
    }) => {
      test.setTimeout(60_000);
      const person = await server.addPerson(100);
      const { epoch } = person.account;
      await start(person, taskRequest('Halo', { modelId: 'mock-model-a' }));
      const project = crypto.randomUUID();
      await person.json('PUT', '/consents/project-memory', {
        granted: true,
        consentVersion: 'server-project-memory-2',
        displayedLocale: locale,
        memoryRevision: 0,
        epoch,
      });
      await person.json('POST', '/projects', { id: project, title: 'Kedai', epoch });
      await person.json('PUT', `/projects/${project}/notes/${crypto.randomUUID()}`, {
        text: 'Catatan kedai',
        memoryRevision: 1,
        epoch,
      });
      await endAccess(server, person, '-1 day', state === 'revoked');

      await open(page, person, locale);
      const refused: string[] = [];
      page.on('response', (response) => {
        if (response.status() >= 400 && response.url().includes('/api/v1/')) {
          refused.push(`${response.request().method()} ${response.url()}`);
        }
      });
      for (const view of [...PLACES, `#projects/${project}`]) {
        await page.goto(`/${view}`);
        await expect(banner(page), view).toContainText(before(`access.${state}`));
        await expect(page.getByRole('button', { name: words.run }), view).toHaveCount(0);
        await expect(page.locator('main textarea'), view).toHaveCount(0);
        await expect(page.locator('main input[type=text]'), view).toHaveCount(0);
      }
      await expect(page.getByText(t('access.noAdding')).first()).toBeVisible();
      await expectAccessible(page, 'project');

      // What the person may still do works.
      await page.getByRole('button', { name: t('note.delete', { text: 'Catatan kedai' }) }).click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: t('note.deleteConfirm') })
        .click();
      await expect(notice(page)).toHaveText(t('note.deleted'));
      await page.goto('/#settings');
      await page.getByRole('button', { name: t('consent.withdraw') }).click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: t('memory.withdrawConfirm') })
        .click();
      await expect(notice(page)).toHaveText(t('memory.withdrawn'));

      await page.goto('/#account');
      const section = page.getByRole('region', { name: t('access.title') });
      await expect(section).toContainText(before(`access.${state}`));
      const downloading = page.waitForEvent('download');
      await page.getByRole('button', { name: words.exportData }).click();
      const exported = JSON.parse(readFileSync(await (await downloading).path(), 'utf8')) as {
        server: { account: { access: { state: string } } };
      };
      expect(exported.server.account.access.state).toBe(state);
      expect(refused).toEqual([]);
      await page.getByRole('button', { name: words.deleteAccount }).click();
      await page.getByRole('dialog').getByRole('button', { name: words.deleteAccount }).click();
      await expect(page.getByText(words.deleted)).toBeVisible();
    });
  }

  test(`says every state at the same time, without and with a server (${locale})`, async ({
    page,
    server,
  }) => {
    const person = await server.addPerson(100);
    await endAccess(server, person, '-1 day');
    await server.admin.json('POST', '/admin/beta/pause', { isPaused: true });
    try {
      await page.setViewportSize({ width: 320, height: 640 });
      await open(page, person, locale);
      await expect(banner(page)).toContainText(words.paused);
      await expect(banner(page)).toContainText(before('access.expired'));
      await page.route('**/api/v1/**', (route) => route.abort());
      await page.goto('/#credits');
      await expect(banner(page)).toContainText(words.lost);
      await expect(banner(page)).toContainText(before('access.expired'));
      for (const view of ['#chat/new', '#projects', '#account']) {
        await page.goto(`/${view}`);
        expect(await findClipped(page), view).toEqual([]);
      }
      for (const theme of ['light', 'dark']) {
        await page.locator('.header-settings').locator(`input[value="${theme}"]`).check();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await page.waitForTimeout(300);
        await expectAccessible(page, theme);
      }
    } finally {
      await server.admin.json('POST', '/admin/beta/pause', { isPaused: false });
    }
  });
}
