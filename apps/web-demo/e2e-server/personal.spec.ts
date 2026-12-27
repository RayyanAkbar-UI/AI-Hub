import type { Account, Library } from '@ai-hub/contracts';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  enter,
  expect,
  expectAccessible,
  newPerson,
  notice,
  redeem,
  startTask,
  test,
} from './fixtures.ts';
import { allow, FILE, fill, NOTE, openOldTab, openTask, wordsOf } from './library.ts';

const library = (page: Page): Promise<Library> =>
  page.evaluate(async () => (await fetch('/api/v1/library')).json() as Promise<Library>);

/** Everything this browser stores for the page. */
const storedText = (page: Page): Promise<string> =>
  page.evaluate(async () => {
    const found: unknown[] = [Object.entries(localStorage), Object.entries(sessionStorage)];
    for (const { name = '' } of await indexedDB.databases()) {
      const { promise, resolve } = Promise.withResolvers<IDBDatabase>();
      const open = indexedDB.open(name);
      open.onsuccess = () => resolve(open.result);
      const database = await promise;
      for (const store of database.objectStoreNames) {
        const all = Promise.withResolvers<unknown>();
        const read = database.transaction(store).objectStore(store).getAll();
        read.onsuccess = () => all.resolve(read.result);
        found.push(await all.promise);
      }
      database.close();
    }
    return JSON.stringify(found);
  });

for (const locale of ['id', 'en'] as const) {
  const { t, completed } = wordsOf(locale);
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
  const prompt = (page: Page) => page.getByRole('textbox', { name: t('composer.promptLabel') });
  const dialog = (page: Page) => page.getByRole('dialog');
  const write = async (page: Page, name: string, words: string) => {
    await page.getByLabel(t('instruction.name'), { exact: true }).fill(name);
    await page.getByLabel(t('instruction.text')).fill(words);
    await button(page, t('instruction.save')).click();
  };
  /** The account as a page of before has left it: its consent names no instructions. */
  const fillUnderOldConsent = async (page: Page): Promise<string> => {
    const address = await fill(page, locale);
    const { memoryRevision } = await library(page);
    const { epoch } = await page.evaluate(
      async () => (await fetch('/api/v1/me')).json() as Promise<Account>,
    );
    const consentVersion = 'server-project-memory-1';
    const decision = {
      granted: true,
      consentVersion,
      displayedLocale: locale,
      memoryRevision,
      epoch,
    };
    expect(
      await page.evaluate(
        async (body) =>
          (
            await fetch('/api/v1/consents/project-memory', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            })
          ).status,
        decision,
      ),
    ).toBe(200);
    await page.reload();
    await expect(page.getByText(t('consent.outdated')).first()).toBeVisible();
    return address;
  };

  test.describe(`instructions, temporary chat and export on the server page, ${locale}`, () => {
    test('says in the consent of a new account what is stored', async ({ page, server }) => {
      const person = await newPerson(server);
      await page.goto('/');
      if (locale === 'en') await page.getByRole('radio', { name: 'English' }).check();
      await expect(page.getByText(t('server.consentBody', { after: 30 }))).toBeVisible();
      const sending = page.waitForRequest('**/api/v1/auth/invite/redeem');
      await redeem(page, person, locale);
      expect((await sending).postDataJSON()).toMatchObject({
        consentVersion: 'local-server-5',
      });
    });

    test('gives instructions to a task and stops it if they are deleted', async ({
      page,
      server,
    }) => {
      await enter(page, server, { locale });
      await page.goto('/#instructions');
      await write(page, 'Singkat', 'Jawab singkat.');
      await expect(dialog(page)).toContainText(t('memory.what'));
      await allow(page, locale);
      await expect(notice(page)).toHaveText(t('instruction.saved'));
      expect((await library(page)).memoryConsents).toMatchObject([
        { consentVersion: 'server-project-memory-2' },
      ]);

      await page.goto('/#chat/new');
      await page.getByLabel(t('instruction.choose')).selectOption({ label: 'Singkat' });
      await startTask(page, locale, 'Halo');
      await expect(notice(page)).toHaveText(completed);
      const used = page.locator('.used-context');
      await expect(used).toContainText(t('context.instruction', { name: 'Singkat' }));

      await page.goto('/#instructions');
      await button(page, t('instruction.delete', { name: 'Singkat' })).click();
      await dialog(page)
        .getByRole('button', { name: t('instruction.deleteConfirm') })
        .click();
      await expect(notice(page)).toHaveText(t('instruction.deleted'));
      await page.goto('/#chat');
      await expect(used).toContainText(t('context.instructionGone'));
      await expect(page.getByLabel(t('instruction.choose'))).toHaveCount(0);
    });

    test('keeps notes and files under the old consent, and with the new one', async ({
      page,
      server,
    }) => {
      await enter(page, server, { locale });
      const address = await fillUnderOldConsent(page);
      const before = await library(page);
      expect(before).toMatchObject({
        notes: [{ text: NOTE }],
        files: [{ displayName: FILE.name }],
        memoryRevision: 2,
      });

      const sent: string[] = [];
      page.on('request', (request) => {
        if (request.method() !== 'GET') sent.push(request.url());
      });
      await button(page, t('consent.review')).click();
      await expectAccessible(page, 'the new consent');
      await dialog(page)
        .getByRole('button', { name: t('consent.memoryDecline') })
        .click();
      await expect(notice(page)).toHaveText(t('consent.outdatedDeclined'));
      expect(sent).toEqual([]);
      expect(await library(page)).toEqual(before);
      const old = await openOldTab(page, address);
      await expect(old.getByText(t('consent.outdated')).first()).toBeVisible();

      await button(page, t('consent.review')).click();
      await allow(page, locale);
      await expect(page.getByText(t('consent.outdated'))).toHaveCount(0);
      const after = await library(page);
      expect(after.notes).toEqual(before.notes);
      expect(after.files).toEqual(before.files);
      expect(after.memoryRevision).toBe(3);
      expect(
        after.memoryConsents.map(({ consentVersion, revokedAt }) => [
          consentVersion,
          revokedAt === null,
        ]),
      ).toEqual([
        ['server-project-memory-2', false],
        ['server-project-memory-1', false],
        ['server-project-memory-2', true],
      ]);

      // A tab that has not heard of it stores no second agreement.
      await expect(old.getByText(t('consent.outdated')).first()).toBeVisible();
      await button(old, t('consent.review')).click();
      await allow(old, locale);
      await expect(old.getByText(t('consent.outdated'))).toHaveCount(0);
      expect(await library(page)).toEqual(after);
      await openTask(page, locale);
      await expect(page.getByLabel(t('context.useProject'))).toBeVisible();
    });

    test('withdraws the old consent without asking for the new one', async ({ page, server }) => {
      await enter(page, server, { locale });
      await fillUnderOldConsent(page);
      await page.goto('/#settings');
      await button(page, t('consent.withdraw')).click();
      await dialog(page)
        .getByRole('button', { name: t('consent.withdrawConfirm') })
        .click();
      await expect(notice(page)).toHaveText(t('memory.withdrawn'));
      expect(await library(page)).toMatchObject({ notes: [], files: [], memoryRevision: 3 });
      await expect(page.getByText(t('consent.outdated'))).toHaveCount(0);
      await expect(page.getByText(t('memory.statusOff'))).toBeVisible();
    });

    test('has no text of a temporary chat in the browser, and soon none on the server', async ({
      page,
      server,
    }) => {
      await enter(page, server, { locale });
      const deleting = page.waitForResponse(
        (response) =>
          response.request().method() === 'DELETE' && response.url().endsWith('/content'),
      );
      await page.goto('/#temporary');
      await expect(page.getByText(t('temporary.ends'))).toBeVisible();
      await expect(page.getByText(t('temporary.server'))).toBeVisible();
      await startTask(page, locale, 'rahasia-server');
      await expect(notice(page)).toHaveText(completed);
      expect((await deleting).ok()).toBe(true);
      await expect(page.locator('.message-user')).toHaveText(/rahasia-server/);
      await prompt(page).fill('rahasia-draf');
      expect(await storedText(page)).not.toContain('rahasia');
      expect(await server.dump()).not.toContain('rahasia');
      await expectAccessible(page, 'a temporary chat');
      await expect(button(page, t('export.action'))).toHaveCount(0);

      await page.goto('/#account');
      await expect(page.getByText(t('temporary.open'))).toBeVisible();
      await button(page, t('server.signOut')).click();
      await expect(page.getByText(t('temporary.open'))).toHaveCount(0);
    });

    test('stores nothing if the server cannot check a request', async ({ page, server }) => {
      await enter(page, server, { locale });
      await page.goto('/#chat/new');
      const pattern = '**/api/v1/requests';
      await page.route(pattern, (route) => route.abort());
      await startTask(page, locale, 'Halo');
      await expect(notice(page)).toHaveText(t('server.noAnswer'), { timeout: 20_000 });
      await expect(prompt(page)).toHaveValue('Halo');
      await expect(page.locator('.message')).toHaveCount(0);
      await page.reload();
      await expect(prompt(page)).toHaveValue('Halo');
      await expect(page.locator('.message')).toHaveCount(0);
      await expect(page.locator('.credits')).toHaveText(/100/);

      await page.unroute(pattern);
      await expect(page.locator('.composer .estimate')).toHaveText(/^[^…]+$/);
      await button(page, t('run.start')).click();
      await expect(notice(page)).toHaveText(completed);
      await expect(page.locator('.message-user')).toHaveCount(1);
      await expect(prompt(page)).toHaveValue('');
      await expect(page.locator('.credits')).toHaveText(/95/);
    });

    test('downloads a conversation that names a note and a file without their content', async ({
      page,
      server,
    }) => {
      await enter(page, server, { locale });
      await fill(page, locale);
      await openTask(page, locale);
      await page.getByLabel(FILE.name).check();
      await page.getByLabel(t('context.useProject')).check();
      await startTask(page, locale, 'Kopi susu');
      await expect(notice(page)).toHaveText(completed);
      const downloading = page.waitForEvent('download');
      await button(page, t('export.action')).click();
      const file = await readFile(await (await downloading).path(), 'utf8');
      await expect(notice(page)).toHaveText(t('export.done'));
      expect(file).toContain(t('note.title'));
      expect(file).toContain('harga');
      expect(file).not.toContain(NOTE.slice(-20));
      expect(file).not.toContain('kopi,18000');
    });
  });
}
