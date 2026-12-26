import AxeBuilder from '@axe-core/playwright';
import type { LocalState } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  chooseLanguage,
  chooseTheme,
  expect,
  holdAnswers,
  openView,
  release,
  runTask,
  skipIntroduction,
  storedDraft,
  test,
  text,
} from './fixtures.ts';
import { findClipped } from './layout-checks.ts';

const status = (page: Page) => page.getByRole('status');
const dialog = (page: Page) => page.getByRole('dialog');
/** The stored state, after a change if one is given. */
const stored = (page: Page, version?: string): Promise<LocalState> =>
  page.evaluate(
    (consentVersion) =>
      new Promise<LocalState>((resolve) => {
        const open = indexedDB.open('ai-hub-demo');
        open.onsuccess = () => {
          const transaction = open.result.transaction('state', 'readwrite');
          const store = transaction.objectStore('state');
          const read = store.get('current');
          read.onsuccess = () => {
            const state = read.result as LocalState;
            const consents = state.consents.map((one) =>
              one.revokedAt === null && consentVersion ? { ...one, consentVersion } : one,
            );
            if (consentVersion) store.put({ ...state, consents }, 'current');
          };
          transaction.oncomplete = () => {
            open.result.close();
            resolve(read.result as LocalState);
          };
        };
      }),
    version,
  );

for (const locale of ['id', 'en'] as const) {
  const t = createTranslator(locale);
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
  const prompt = (page: Page) => page.getByRole('textbox', { name: text[locale].prompt });
  const instructions = (page: Page) =>
    page.getByRole('combobox', { name: t('instruction.choose'), exact: true });
  const write = async (page: Page, name: string, words: string, isDefault = false) => {
    await page.getByLabel(t('instruction.name'), { exact: true }).fill(name);
    await page.getByLabel(t('instruction.text')).fill(words);
    const box = page.getByRole('checkbox', { name: t('instruction.default') });
    await (isDefault ? box.check() : box.uncheck());
    await button(page, t('instruction.save')).click();
  };
  const agree = (page: Page) =>
    dialog(page).getByRole('button', { name: t('consent.memoryAllow') });

  test.describe(`instructions, temporary chat and export, ${locale}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.goto('/');
      if (locale === 'en') await chooseLanguage(page, 'en');
      await skipIntroduction(page, locale);
    });

    test('stores instructions only after a consent that names them', async ({ page }) => {
      await openView(page, '#instructions');
      await expect(page.getByText(t('instruction.simulated'))).toBeVisible();
      await button(page, t('instruction.save')).click();
      await expect(page.getByText(t('instruction.needName'))).toBeVisible();
      await expect(page.getByLabel(t('instruction.name'), { exact: true })).toBeFocused();
      await write(page, 'Singkat', 'Jawab singkat.', true);
      await expect(dialog(page)).toContainText(t('consent.memoryBody'));
      await dialog(page)
        .getByRole('button', { name: t('consent.memoryDecline') })
        .click();
      await expect(status(page)).toHaveText(t('instruction.declined'));
      expect(await stored(page)).toMatchObject({ instructions: [], consents: [] });
      await button(page, t('instruction.save')).click();
      await agree(page).click();
      await expect(status(page)).toHaveText(t('instruction.saved'));
      await expect(page.getByText(t('instruction.defaultBadge'), { exact: true })).toBeVisible();
      expect(await stored(page)).toMatchObject({
        instructions: [{ title: 'Singkat', isDefault: true }],
        consents: [{ consentVersion: 'project-memory-2', revokedAt: null }],
      });

      // Only one is the default, and what was not saved stays while the person looks around.
      await write(page, 'Rinci', 'Jawab rinci.', true);
      await expect(status(page)).toHaveText(t('instruction.saved'));
      await expect(page.getByText(t('instruction.defaultBadge'), { exact: true })).toHaveCount(1);
      await button(page, t('instruction.edit', { name: 'Singkat' })).click();
      const name = page.getByLabel(t('instruction.name'), { exact: true });
      await expect(name).toBeFocused();
      await name.fill('Sangat singkat');
      await expect(page.locator('html')).toHaveAttribute('data-unsaved');
      await page.getByRole('link', { name: t('nav.settings') }).click();
      await page.getByRole('link', { name: t('instruction.manage') }).click();
      await expect(name).toHaveValue('Sangat singkat');
      await button(page, t('instruction.save')).click();
      await expect(status(page)).toHaveText(t('instruction.saved'));
      await expect(page.locator('html')).not.toHaveAttribute('data-unsaved');
      await expect(page.locator('.notes strong')).toHaveText(['Sangat singkat', 'Rinci']);

      await button(page, t('instruction.delete', { name: 'Rinci' })).click();
      await expect(dialog(page)).toContainText(t('instruction.deleteBody', { name: 'Rinci' }));
      await dialog(page)
        .getByRole('button', { name: t('instruction.deleteConfirm') })
        .click();
      await expect(status(page)).toHaveText(t('instruction.deleted'));
      await expect(page.locator('.notes strong')).toHaveText(['Sangat singkat']);
    });

    test('shows before every start which instructions are used', async ({ page, context }) => {
      await openView(page, '#instructions');
      await write(page, 'Singkat', 'Jawab singkat.', true);
      await agree(page).click();
      await expect(page.locator('.notes li')).toHaveCount(1);
      await write(page, 'Rinci', 'Jawab rinci.');
      await expect(page.locator('.notes li')).toHaveCount(2);

      // A new conversation proposes the default, and it goes on with what it was given.
      await openView(page, '#chat/new');
      const chosen = instructions(page).locator('option:checked');
      await expect(chosen).toHaveText('Singkat');
      await expect(page.getByText(t('instruction.used', { name: 'Singkat' }))).toBeVisible();
      await runTask(page, locale, 'Halo');
      const used = page.locator('.used-context');
      await expect(used).toContainText(t('context.instruction', { name: 'Singkat' }));
      await expect(page.getByText(t('context.usedTitle'))).toBeVisible();
      await expect(chosen).toHaveText('Singkat');

      // "None" is a choice, also for the next visit of this conversation.
      await instructions(page).selectOption({ label: t('instruction.none') });
      await runTask(page, locale, 'Lagi');
      await expect(used).toHaveCount(1);
      await page.reload();
      await expect(chosen).toHaveText(t('instruction.none'));

      await instructions(page).selectOption({ label: 'Rinci' });
      await prompt(page).fill('Ketiga');
      const other = await context.newPage();
      await openView(other, '#instructions');
      await button(other, t('instruction.delete', { name: 'Rinci' })).click();
      await dialog(other)
        .getByRole('button', { name: t('instruction.deleteConfirm') })
        .click();
      // Never something else instead, and never without a word.
      await expect(page.getByRole('alert')).toHaveText(t('instruction.lost'));
      await expect(chosen).toHaveText(t('instruction.none'));
      await expect(prompt(page)).toHaveValue('Ketiga');
    });

    test('proposes the default instructions once the person agrees to the new consent', async ({
      page,
    }) => {
      await openView(page, '#instructions');
      await write(page, 'Singkat', 'Jawab singkat.', true);
      await agree(page).click();
      await expect(status(page)).toHaveText(t('instruction.saved'));
      await stored(page, 'project-memory-1');
      await page.goto('/#chat/new');
      await page.reload();
      await expect(page.getByText(t('consent.outdated'))).toBeVisible();
      await expect(instructions(page)).toHaveCount(0);

      await button(page, t('consent.review')).click();
      await agree(page).click();
      await expect(instructions(page).locator('option:checked')).toHaveText('Singkat');
      await expect(page.getByText(t('instruction.used', { name: 'Singkat' }))).toBeVisible();
    });

    test('keeps everything if the person declines the new consent', async ({ page }) => {
      await page.goto('/#projects');
      await page.getByLabel(t('project.name')).fill('Kedai');
      await button(page, t('project.create')).click();
      await page.getByLabel(t('note.label')).fill('Kopi susu');
      await button(page, t('note.save')).click();
      await agree(page).click();
      await expect(status(page)).toHaveText(t('note.saved'));
      await stored(page, 'project-memory-1');
      await page.reload();

      const outdated = page.getByText(t('consent.outdated'));
      await expect(outdated).toBeVisible();
      await expect(page.locator('.note-text')).toHaveText('Kopi susu');
      const before = await stored(page);
      await button(page, t('consent.review')).click();
      await dialog(page)
        .getByRole('button', { name: t('consent.memoryDecline') })
        .click();
      await expect(status(page)).toHaveText(t('consent.outdatedDeclined'));
      expect(await stored(page)).toEqual(before);

      // A task does not use it, and says why.
      await page.getByRole('link', { name: t('project.newTask') }).click();
      await expect(outdated).toBeVisible();
      await expect(page.getByLabel(t('composer.useNotes'))).toHaveCount(0);
      await button(page, t('consent.review')).click();
      await agree(page).click();
      await expect(outdated).toHaveCount(0);
      await expect(page.getByLabel(t('composer.useNotes'))).toBeVisible();
      const after = await stored(page);
      expect(after.notes).toEqual(before.notes);
      expect(after.consents.map(({ revokedAt }) => revokedAt === null)).toEqual([false, true]);

      // Withdrawing works for either text.
      await stored(page, 'project-memory-1');
      await openView(page, '#settings');
      await button(page, t('consent.withdraw')).click();
      await expect(dialog(page)).toContainText(t('consent.withdrawBody'));
      await dialog(page)
        .getByRole('button', { name: t('consent.withdrawConfirm') })
        .click();
      await expect(status(page)).toHaveText(t('consent.withdrawn'));
      const last = await stored(page);
      expect(last.notes).toEqual([]);
      expect(last.consents.every(({ revokedAt }) => revokedAt !== null)).toBe(true);
    });

    test('keeps nothing of a temporary chat', async ({ page, context }) => {
      await runTask(page, locale, 'Biasa');
      await prompt(page).fill('Draf biasa');
      await expect.poll(() => storedDraft(page)).toBe('Draf biasa');
      await page.getByRole('link', { name: t('temporary.start') }).click();
      for (const key of ['temporary.what', 'temporary.endsDemo'] as const) {
        await expect(page.getByText(t(key))).toBeVisible();
      }
      await expect(page.getByText(t('temporary.server'))).toHaveCount(0);
      await expect(prompt(page)).toHaveValue('');
      await expect(page.getByLabel(t('composer.attachment'))).toHaveCount(0);
      await expect(page.getByRole('link', { name: t('instruction.manage') })).toHaveCount(0);
      const other = await context.newPage();
      await openView(other, '#conversations');

      await runTask(page, locale, 'rahasia-satu');
      await expect(page.locator('.message-user')).toHaveText(/rahasia-satu/);
      await runTask(page, locale, 'rahasia-dua');
      await expect(page.locator('.message-user')).toHaveCount(2);
      await expect(button(page, t('export.action'))).toHaveCount(0);
      await prompt(page).fill('rahasia-draf');
      const state = await stored(page);
      expect(JSON.stringify(state)).not.toContain('rahasia');
      expect(state.conversations).toHaveLength(1);
      expect(state.draft.text).toBe('Draf biasa');
      await expect(other.locator('main .conversation-list li')).toHaveCount(1);
      expect(
        await page.evaluate(() =>
          JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
        ),
      ).not.toContain('rahasia');

      // It waits while the person looks at something else, and the other draft is untouched.
      await page.getByRole('link', { name: t('nav.ask'), exact: true }).click();
      await expect(prompt(page)).toHaveValue('Draf biasa');
      await expect(page.getByText(t('temporary.open'))).toBeVisible();
      await page.getByRole('link', { name: t('temporary.back') }).click();
      await expect(prompt(page)).toHaveValue('rahasia-draf');
      await expect(page.locator('.message-user')).toHaveCount(2);

      await button(page, t('temporary.end')).click();
      await dialog(page)
        .getByRole('button', { name: t('temporary.keep') })
        .click();
      await expect(page.locator('.message-user')).toHaveCount(2);
      await button(page, t('temporary.end')).click();
      await dialog(page)
        .getByRole('button', { name: t('temporary.endConfirm') })
        .click();
      await expect(status(page)).toHaveText(t('temporary.ended'));
      await expect(page.locator('.message')).toHaveCount(0);
      await expect(prompt(page)).toHaveValue('');
      await expect(page.getByRole('heading', { level: 1 })).toBeFocused();

      await runTask(page, locale, 'rahasia-tiga');
      await page.reload();
      await expect(page.getByText(t('temporary.empty'))).toBeVisible();
      await expect(page.locator('.message')).toHaveCount(0);
    });

    test('ends a temporary chat with its running task', async ({ page }) => {
      await holdAnswers(page);
      await openView(page, '#temporary');
      await prompt(page).fill('Halo');
      await expect(page.locator('.composer .estimate')).toHaveText(/^[^…]+$/);
      await button(page, t('run.start')).click();
      await release(page);
      await expect(page.locator('.live')).toBeVisible();
      await button(page, t('temporary.end')).click();
      await dialog(page)
        .getByRole('button', { name: t('temporary.endConfirm') })
        .click();
      await expect(status(page)).toHaveText(t('temporary.ended'));
      await release(page, true);
      await expect(page.locator('.message')).toHaveCount(0);
      // The page is ready for the next one.
      await runTask(page, locale, 'Baru');
      await expect(page.locator('.message-user')).toHaveText(/Baru/);
    });

    test('downloads one conversation with every version of a question', async ({ page }) => {
      await runTask(page, locale, 'Pertama');
      await button(page, t('question.edit')).click();
      await page.getByLabel(t('question.editLabel')).fill('Pertama lagi');
      await button(page, t('question.send')).click();
      await expect(status(page)).toHaveText(text[locale].completed);
      // A temporary chat is open as well, and never gets into the file.
      await page.getByRole('link', { name: t('temporary.start') }).click();
      await runTask(page, locale, 'rahasia-empat');
      await page.getByRole('link', { name: t('nav.ask'), exact: true }).click();

      const downloading = page.waitForEvent('download');
      await button(page, t('export.action')).click();
      const download = await downloading;
      expect(download.suggestedFilename()).toMatch(
        new RegExp(`^${t('export.fileName')}-\\d{4}-\\d\\d-\\d\\d\\.md$`),
      );
      await expect(status(page)).toHaveText(t('export.done'));
      const file = await readFile(await download.path(), 'utf8');
      expect(file).toContain(t('export.simulated'));
      expect(file).toContain(t('export.version', { number: 1, version: 1, count: 2 }));
      expect(file).toContain(t('export.version', { number: 1, version: 2, count: 2 }));
      expect(file).toContain('Pertama lagi');
      expect(file).not.toContain('rahasia');
    });

    for (const colorScheme of ['dark', 'light'] as const) {
      test(`fits and is accessible, ${colorScheme}`, async ({ page }) => {
        await chooseTheme(
          page,
          ({ dark: ['Gelap', 'Dark'], light: ['Terang', 'Light'] } as const)[colorScheme][
            locale === 'id' ? 0 : 1
          ],
        );
        await openView(page, '#instructions');
        const long = 'Panjang'.repeat(11);
        await write(page, long, `${long} `.repeat(4), true);
        await agree(page).click();
        await expect(page.locator('.notes li')).toHaveCount(1);
        await button(page, t('instruction.save')).click();
        for (const view of ['#instructions', '#chat/new', '#temporary']) {
          await openView(page, view);
          if (view !== '#instructions') await runTask(page, locale, 'Halo');
          expect((await new AxeBuilder({ page }).analyze()).violations, view).toEqual([]);
          for (const width of [320, 768, 1440]) {
            await page.setViewportSize({ width, height: 800 });
            expect(await findClipped(page), `${view} at ${width}`).toEqual([]);
          }
        }
      });
    }
  });
}
