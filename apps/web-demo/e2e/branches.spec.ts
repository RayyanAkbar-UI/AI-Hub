import AxeBuilder from '@axe-core/playwright';
import type { LocalState } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import type { Page } from '@playwright/test';
import {
  chooseLanguage,
  chooseTheme,
  expect,
  expectCost,
  holdAnswers,
  release,
  runTask,
  skipIntroduction,
  test,
  text,
} from './fixtures.ts';
import { findClipped } from './layout-checks.ts';

const status = (page: Page) => page.getByRole('status');
const questions = (page: Page) => page.locator('.message-user .message-text');
const answers = (page: Page) => page.locator('.message-assistant .message-text');

/** The stored state, read or changed directly in the database. */
const storedState = (page: Page, draft?: object): Promise<LocalState> =>
  page.evaluate(
    (change) =>
      new Promise<LocalState>((resolve, reject) => {
        const open = indexedDB.open('ai-hub-demo');
        open.onerror = () => reject(new Error('open failed'));
        open.onsuccess = () => {
          const transaction = open.result.transaction('state', 'readwrite');
          const store = transaction.objectStore('state');
          const read = store.get('current');
          read.onsuccess = () => {
            const state = read.result as LocalState;
            if (change) store.put({ ...state, draft: { ...state.draft, ...change } }, 'current');
          };
          transaction.oncomplete = () => {
            open.result.close();
            resolve(read.result as LocalState);
          };
          transaction.onabort = () => reject(new Error('read failed'));
        };
      }),
    draft,
  );

for (const locale of ['id', 'en'] as const) {
  const t = createTranslator(locale);
  const button = (page: Page, name: Parameters<typeof t>[0]) =>
    page.getByRole('button', { name: t(name as 'question.edit'), exact: true });
  const editor = (page: Page) => page.getByRole('textbox', { name: t('question.editLabel') });
  const place = (page: Page, current: number, total: number) =>
    page.getByText(t('question.version', { current, total }), { exact: true });
  const completed = (page: Page) => expect(status(page)).toHaveText(text[locale].completed);

  const open = async (page: Page): Promise<void> => {
    await page.goto('/');
    await chooseLanguage(page, locale);
    await skipIntroduction(page, locale);
  };
  /** Sends a new version of the question at this place on the screen. */
  const edit = async (page: Page, index: number, words: string): Promise<void> => {
    await button(page, 'question.edit').nth(index).click();
    await editor(page).fill(words);
    await expectCost(page);
    await button(page, 'question.send').click();
  };

  test.describe(`versions of a question in ${locale}`, () => {
    test('editing adds a version and keeps the old one, its answers and the draft', async ({
      page,
    }) => {
      await open(page);
      await runTask(page, locale, 'Satu');
      await runTask(page, locale, 'Dua');
      const before = await storedState(page);
      const draft = page.getByRole('textbox', { name: text[locale].prompt });
      await draft.fill('Draf');

      await button(page, 'question.edit').first().click();
      await expect(editor(page)).toBeFocused();
      await expect(editor(page)).toHaveValue('Satu');
      await expect(page.getByText(t('question.editHint'))).toBeVisible();
      await expect(page.locator('.question-editor .estimate')).toHaveText(
        t('billing.estimate', { credits: 5 }),
      );
      await editor(page).fill('Satu, lebih singkat');
      await editor(page).press('Enter');
      await completed(page);
      await expect(questions(page)).toHaveText(['Satu, lebih singkat']);
      await expect(answers(page)).toHaveCount(1);
      await expect(place(page, 2, 2)).toBeVisible();
      await expect(button(page, 'question.edit')).toBeFocused();
      await expect(draft).toHaveValue('Draf');
      await expect(page.getByText(text[locale].balance('985'), { exact: true })).toBeVisible();
      await expect(page.getByText(t('history.count', { count: 6 }))).toBeVisible();

      const { messages, conversations, draft: stored } = await storedState(page);
      expect(messages.slice(0, 4)).toEqual(before.messages);
      expect(messages[4]).toMatchObject({ role: 'user', parentId: null });
      expect(conversations).toHaveLength(1);
      expect(stored.text).toBe('Draf');
    });

    test('versions change by mouse and keyboard, and a question follows the shown one', async ({
      page,
    }) => {
      await open(page);
      await runTask(page, locale, 'Satu');
      await runTask(page, locale, 'Dua');
      await edit(page, 0, 'Versi baru');
      await completed(page);

      const versions = page.getByRole('group', { name: t('question.versions') });
      const previous = versions.getByRole('button', { name: t('question.previous') });
      const next = versions.getByRole('button', { name: t('question.next') });
      await previous.click();
      await expect(questions(page)).toHaveText(['Satu', 'Dua']);
      await expect(place(page, 1, 2)).toBeVisible();
      // At the first version, the button keeps the focus and does nothing.
      await expect(previous).toBeFocused();
      await expect(previous).toHaveAttribute('aria-disabled', 'true');
      await page.keyboard.press('Enter');
      await expect(place(page, 1, 2)).toBeVisible();
      await page.keyboard.press('Tab');
      await expect(next).toBeFocused();
      await page.keyboard.press('Space');
      await expect(questions(page)).toHaveText(['Versi baru']);
      await expect(next).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Enter');
      await expect(questions(page)).toHaveText(['Satu', 'Dua']);

      await runTask(page, locale, 'Tiga');
      await expect(questions(page)).toHaveText(['Satu', 'Dua', 'Tiga']);
      const { messages } = await storedState(page);
      const [, , , answerToTwo] = messages;
      expect(messages.at(-2)).toMatchObject({ role: 'user', parentId: answerToTwo?.id });
      await next.click();
      await expect(questions(page)).toHaveText(['Versi baru']);
      await runTask(page, locale, 'Empat');
      await expect(questions(page)).toHaveText(['Versi baru', 'Empat']);
    });

    test('language, theme, other views and a reload keep every version', async ({ page }) => {
      await open(page);
      await runTask(page, locale, 'Satu');
      await edit(page, 0, 'Dua');
      await completed(page);
      const { messages } = await storedState(page);
      await button(page, 'question.previous').click();
      await expect(questions(page)).toHaveText(['Satu']);

      // The version on the screen stays as well.
      const other = locale === 'id' ? 'en' : 'id';
      await chooseLanguage(page, other);
      await expect(
        page.getByText(createTranslator(other)('question.version', { current: 1, total: 2 })),
      ).toBeVisible();
      await chooseLanguage(page, locale);
      await chooseTheme(page, locale === 'id' ? 'Terang' : 'Light');
      await expect(questions(page)).toHaveText(['Satu']);
      const conversation = new URL(page.url()).hash;
      await page.goto('/#settings');
      await page.goto(`/${conversation}`);
      await expect(questions(page)).toHaveText(['Satu']);

      // After a reload, the newest version is shown first.
      await page.reload();
      await expect(questions(page)).toHaveText(['Dua']);
      await button(page, 'question.previous').click();
      await expect(questions(page)).toHaveText(['Satu']);
      expect((await storedState(page)).messages).toEqual(messages);

      await page.goto('/#conversations');
      await page
        .getByRole('main')
        .getByRole('button', { name: t('history.delete', { title: 'Satu' }) })
        .click();
      await button(page, 'history.deleteConfirm').click();
      await expect(status(page)).toHaveText(t('history.deleted'));
      expect(await storedState(page)).toMatchObject({ messages: [], conversations: [] });
    });

    test('an answer in progress appears only below its own version', async ({ page }) => {
      await holdAnswers(page);
      await open(page);
      const prompt = page.getByRole('textbox', { name: text[locale].prompt });
      await prompt.fill('Satu');
      await expectCost(page);
      await prompt.press('Enter');
      await release(page);
      await expect(answers(page).first()).not.toBeEmpty();
      await page.keyboard.press('Escape');
      await expect(status(page)).toHaveText(t('run.cancelled'));

      await edit(page, 0, 'Dua');
      // The first one still belongs to the stopped answer.
      await release(page);
      await release(page);
      await expect(questions(page)).toHaveText(['Dua']);
      await expect(page.locator('.message-assistant')).toContainText(t('run.running'));
      await button(page, 'question.previous').click();
      await expect(questions(page)).toHaveText(['Satu']);
      await expect(page.locator('.message-assistant')).toHaveCount(1);
      await expect(page.locator('.message-assistant')).toContainText(t('history.stopped'));
      await expect(page.locator('.message-assistant')).not.toContainText(t('run.running'));
      await release(page, true);
      await completed(page);
      await expect(questions(page)).toHaveText(['Satu']);
      await expect(page.locator('.message-assistant')).toHaveCount(1);
      await button(page, 'question.next').click();
      await expect(answers(page)).toHaveCount(1);
      await expect(page.locator('.message-assistant')).not.toContainText(t('history.stopped'));
    });

    for (const ending of ['completed', 'stopped'] as const) {
      test(`an answer stays below its question if another tab asks the next one, ${ending}`, async ({
        page,
        context,
      }) => {
        await holdAnswers(page);
        await open(page);
        const prompt = page.getByRole('textbox', { name: text[locale].prompt });
        await prompt.fill('Satu');
        await expectCost(page);
        await prompt.press('Enter');
        await release(page);
        await expect(answers(page).first()).not.toBeEmpty();
        const other = await context.newPage();
        await other.goto(page.url());
        await expect(questions(other)).toHaveText(['Satu']);
        await runTask(other, locale, 'Dua');

        const roles = () =>
          page
            .locator('.messages .message')
            .evaluateAll((cards) =>
              cards.map((card) => (card.classList.contains('message-user') ? 'user' : 'answer')),
            );
        const inOrder = ['user', 'answer', 'user', 'answer'];
        const own = page.locator('.message').nth(1);
        await expect(questions(page)).toHaveText(['Satu', 'Dua']);
        expect(await roles()).toEqual(inOrder);
        await expect(own).toContainText(t('run.running'));
        const length = (await own.locator('.message-text').innerText()).length;
        await release(page);
        await expect
          .poll(async () => (await own.locator('.message-text').innerText()).length)
          .toBeGreaterThan(length);
        expect(await roles()).toEqual(inOrder);
        await expect(own).toBeInViewport();

        if (ending === 'stopped') await page.keyboard.press('Escape');
        else await release(page, true);
        await expect(status(page)).toHaveText(
          ending === 'stopped' ? t('run.cancelled') : text[locale].completed,
        );
        expect(await roles()).toEqual(inOrder);
        await expect(own).not.toContainText(t('run.running'));
        if (ending === 'stopped') await expect(own).toContainText(t('history.stopped'));
        const { messages } = await storedState(page);
        const [first, answer, second, last] = messages;
        expect(messages).toHaveLength(4);
        expect(answer?.parentId).toBe(first?.id);
        expect(second?.parentId).toBe(first?.id);
        expect(last?.parentId).toBe(second?.id);
        await expect(page.getByText(t('question.versions'), { exact: true })).toHaveCount(0);
      });
    }

    test('cancel changes nothing, and an empty or refused version keeps its text', async ({
      page,
    }) => {
      await open(page);
      await runTask(page, locale, 'Satu');
      const before = await storedState(page);
      await button(page, 'question.edit').click();
      await editor(page).fill('Tidak jadi');
      await button(page, 'reset.cancel').click();
      await expect(button(page, 'question.edit')).toBeFocused();
      await expect(questions(page)).toHaveText(['Satu']);

      await edit(page, 0, '   ');
      await expect(status(page)).toHaveText(t('composer.emptyPrompt'));
      await editor(page).fill(t('sample.insufficient_credits'));
      expect((await storedState(page)).messages).toEqual(before.messages);
      await editor(page).press('Enter');
      await expect(status(page)).toHaveText(t('error.quotaExceeded'));
      // The task was accepted and then failed, so the version exists and nothing was charged.
      await expect(place(page, 2, 2)).toBeVisible();
      await expect(page.getByText(text[locale].balance('995'), { exact: true })).toBeVisible();
    });

    test('a model that is no longer listed is named, not replaced', async ({ page }) => {
      await open(page);
      await runTask(page, locale, 'Satu');
      await storedState(page, { text: 'Halo', modelId: 'model-lama' });
      await page.reload();
      const model = page.getByLabel('Model');
      const reason = t('model.unlisted');
      await expect(model.locator('option:checked')).toHaveText(
        t('composer.modelUnavailable', { name: 'model-lama', reason }),
      );
      await expect(model).toHaveAccessibleDescription(t('composer.modelBlocked'));
      await expect(button(page, 'run.start')).toBeDisabled();
      await expect(button(page, 'run.again')).toHaveCount(0);
      await page.getByRole('textbox', { name: text[locale].prompt }).press('Enter');
      await button(page, 'question.edit').click();
      await expect(button(page, 'question.send')).toBeDisabled();
      await expect(questions(page)).toHaveCount(0);
      expect((await storedState(page)).messages).toHaveLength(2);

      await model.selectOption('mock-model-b');
      await button(page, 'reset.cancel').click();
      await expectCost(page);
      await button(page, 'run.start').click();
      await completed(page);
      expect((await storedState(page)).messages.at(-1)?.modelId).toBe('mock-model-b');
    });

    for (const theme of ['dark', 'light'] as const) {
      test(`versions and the editor fit and are accessible in ${theme}`, async ({ page }) => {
        await page.goto('/');
        await chooseTheme(page, theme === 'dark' ? 'Gelap' : 'Terang');
        await chooseLanguage(page, locale);
        await skipIntroduction(page, locale);
        await runTask(page, locale, 'Satu');
        await edit(page, 0, 'Kata'.repeat(60));
        await completed(page);
        const scan = async (where: string): Promise<void> => {
          expect((await new AxeBuilder({ page }).analyze()).violations, where).toEqual([]);
          for (const width of [1440, 768, 390, 320]) {
            await page.setViewportSize({ width, height: 900 });
            expect(await findClipped(page), `${where}, ${width} px`).toEqual([]);
          }
          await page.setViewportSize({ width: 1280, height: 720 });
        };
        await scan('versions');
        await button(page, 'question.edit').click();
        await scan('editor');
      });
    }
  });
}

test('a version from another tab does not replace the one on the screen', async ({
  page,
  context,
}) => {
  const t = createTranslator('id');
  await page.goto('/');
  await skipIntroduction(page);
  await runTask(page, 'id', 'Satu');
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(questions(other)).toHaveText(['Satu']);

  await page.getByRole('button', { name: t('question.edit') }).click();
  await page.getByRole('textbox', { name: t('question.editLabel') }).fill('Versi baru');
  await page.getByRole('button', { name: t('question.send') }).click();
  await expect(status(page)).toHaveText(text.id.completed);
  await expect(questions(page)).toHaveText(['Versi baru']);

  await expect(other.getByText(t('question.version', { current: 1, total: 2 }))).toBeVisible();
  await expect(questions(other)).toHaveText(['Satu']);
  await runTask(other, 'id', 'Lanjutan');
  await expect(questions(other)).toHaveText(['Satu', 'Lanjutan']);
  await expect(questions(page)).toHaveText(['Versi baru']);
});

test('an edited question keeps its sample attachment', async ({ page }) => {
  const t = createTranslator('id');
  await page.goto('/');
  await skipIntroduction(page);
  const attachment = page.getByLabel(t('composer.attachment'));
  await attachment.selectOption({ index: 1 });
  await runTask(page, 'id', 'Ringkas');
  await attachment.selectOption({ index: 0 });
  await page.getByRole('button', { name: t('question.edit') }).click();
  await page.getByRole('textbox', { name: t('question.editLabel') }).fill('Ringkas lagi');
  await expectCost(page);
  await page.getByRole('button', { name: t('question.send') }).click();
  await expect(status(page)).toHaveText(text.id.completed);
  const { messages } = await storedState(page);
  const [first, , second] = messages;
  expect(first?.contentParts[1]?.type).toBe('attachment_ref');
  expect(second?.contentParts[1]).toEqual(first?.contentParts[1]);
});
