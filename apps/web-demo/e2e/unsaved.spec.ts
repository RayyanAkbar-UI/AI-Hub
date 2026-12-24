import type { Dialog, Page } from '@playwright/test';
import {
  chooseLanguage,
  expect,
  holdStorage,
  runTask,
  storedDraft,
  test,
  text,
} from './fixtures.ts';

const startReload = (page: Page) => page.evaluate(() => setTimeout(() => location.reload(), 0));
const mark = (page: Page) => page.locator('html[data-unsaved]');

for (const locale of ['id', 'en'] as const) {
  const field = (page: Page) => page.getByRole('textbox', { name: text[locale].prompt });

  test(`leaving asks first while a draft is not stored, in ${locale}`, async ({ page }) => {
    await page.goto('/');
    await chooseLanguage(page, locale);
    await field(page).click();
    const release = await holdStorage(page);
    await page.keyboard.type('Draft 1');
    await expect(mark(page)).toHaveCount(1);

    const asked = page.waitForEvent('dialog');
    await startReload(page);
    const dialog = await asked;
    expect(dialog.type()).toBe('beforeunload');
    await dialog.dismiss();
    await expect(field(page)).toHaveValue('Draft 1');

    await release();
    await expect(mark(page)).toHaveCount(0);
    expect(await storedDraft(page)).toBe('Draft 1');
    // Stored, so nothing asks any more.
    const dialogs: Dialog[] = [];
    page.on('dialog', (next) => {
      dialogs.push(next);
      void next.accept();
    });
    await page.reload();
    await expect(field(page)).toHaveValue('Draft 1');
    expect(dialogs).toEqual([]);
  });

  test(`a reload right after the last key keeps the draft or asks, in ${locale}`, async ({
    page,
  }) => {
    await page.goto('/');
    await chooseLanguage(page, locale);
    let asked = 0;
    page.on('dialog', (dialog) => {
      asked += 1;
      void dialog.dismiss();
    });
    for (let round = 1; round <= 10; round += 1) {
      const draft = `Draft ${round}`;
      await field(page).click();
      await field(page).fill('');
      await page.evaluate(() => {
        Object.assign(globalThis, { isOldPage: true });
        // In the same task as the edit, which is sooner than any person can be.
        document.addEventListener('input', () => setTimeout(() => location.reload(), 0));
      });
      const before = asked;
      await page.keyboard.insertText(draft);
      await expect
        .poll(
          async () =>
            asked > before ||
            !(await page.evaluate(() => 'isOldPage' in globalThis).catch(() => true)),
        )
        .toBe(true);
      await expect(field(page), `asked: ${asked > before}`).toHaveValue(draft);
      await expect(mark(page)).toHaveCount(0);
      if (asked > before) await page.reload();
      await expect(field(page)).toHaveValue(draft);
    }
  });

  test(`a draft that cannot be stored keeps the warning, in ${locale}`, async ({ page }) => {
    await page.goto('/');
    await chooseLanguage(page, locale);
    await expect(field(page)).toBeVisible();
    await page.evaluate(() => {
      const put = Reflect.get(IDBObjectStore.prototype, 'put') as unknown;
      Object.assign(globalThis, {
        repair: () => Reflect.set(IDBObjectStore.prototype, 'put', put),
      });
      Reflect.set(IDBObjectStore.prototype, 'put', () => {
        throw new DOMException('full', 'QuotaExceededError');
      });
    });
    await field(page).click();
    await page.keyboard.type('Lost');
    await expect(page.getByRole('status')).toContainText(
      locale === 'id'
        ? 'Perubahan dapat hilang saat halaman ditutup.'
        : 'Changes may be lost when the page closes.',
    );
    const asked = page.waitForEvent('dialog');
    await startReload(page);
    await (await asked).dismiss();
    await expect(field(page)).toHaveValue('Lost');

    await page.evaluate(() => (Reflect.get(globalThis, 'repair') as () => void)());
    await page.keyboard.type(' and found');
    await expect(mark(page)).toHaveCount(0);
    expect(await storedDraft(page)).toBe('Lost and found');
  });

  const words =
    locale === 'id'
      ? { open: 'Hapus data demo', confirm: 'Hapus data', failed: 'Data tidak dapat disimpan' }
      : { open: 'Delete demo data', confirm: 'Delete data', failed: 'Data cannot be saved' };
  const deleteData = async (page: Page) => {
    await page.getByRole('button', { name: words.open, exact: true }).click();
    await page.getByRole('button', { name: words.confirm, exact: true }).click();
  };
  const messages = (page: Page) => page.locator('.message-text');

  test(`leaving asks first while a deletion is not stored, in ${locale}`, async ({ page }) => {
    await page.goto('/');
    await chooseLanguage(page, locale);
    await runTask(page, locale, 'Rahasia');
    await expect(mark(page)).toHaveCount(0);
    const release = await holdStorage(page);
    await deleteData(page);
    await expect(mark(page)).toHaveCount(1);

    const asked = page.waitForEvent('dialog');
    await startReload(page);
    const dialog = await asked;
    expect(dialog.type()).toBe('beforeunload');
    await dialog.dismiss();

    await release();
    // A deletion also returns to the first language.
    await expect(page.getByRole('status')).toHaveText('Data demo telah dihapus.');
    await expect(mark(page)).toHaveCount(0);
    const dialogs: Dialog[] = [];
    page.on('dialog', (next) => {
      dialogs.push(next);
      void next.accept();
    });
    await page.reload();
    await expect(page.locator('.introduction')).toBeVisible();
    await expect(messages(page)).toHaveCount(0);
    await expect(page.locator('.rail .conversation-list a')).toHaveCount(0);
    expect(dialogs).toEqual([]);
  });

  test(`a deletion that fails says so and keeps showing the data, in ${locale}`, async ({
    page,
  }) => {
    await page.goto('/');
    await chooseLanguage(page, locale);
    await runTask(page, locale, 'Rahasia');
    await page.evaluate(() => {
      const put = Reflect.get(IDBObjectStore.prototype, 'put') as unknown;
      Object.assign(globalThis, {
        repair: () => Reflect.set(IDBObjectStore.prototype, 'put', put),
      });
      Reflect.set(IDBObjectStore.prototype, 'put', () => {
        throw new DOMException('full', 'QuotaExceededError');
      });
    });
    await deleteData(page);
    await expect(page.getByRole('status')).toContainText(words.failed);
    // Nothing is on its way any more, and nothing looks deleted.
    await expect(mark(page)).toHaveCount(0);
    await expect(messages(page)).toHaveCount(2);

    await page.evaluate(() => (Reflect.get(globalThis, 'repair') as () => void)());
    await deleteData(page);
    await expect(page.getByRole('status')).toHaveText('Data demo telah dihapus.');
    await page.reload();
    await expect(messages(page)).toHaveCount(0);
  });
}
