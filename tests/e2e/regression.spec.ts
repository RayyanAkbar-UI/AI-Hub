import { deleteData, expect, openApp, runTask, startTask, status, test } from './support.ts';

const setBalance = (credits: number) =>
  new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('ai-hub-demo', 1);
    open.onsuccess = () => {
      const transaction = open.result.transaction('state', 'readwrite');
      const store = transaction.objectStore('state');
      const saved = store.get('current');
      saved.onsuccess = () => {
        store.put({ ...(saved.result as object), simulatedCreditBalance: credits }, 'current');
      };
      transaction.oncomplete = () => {
        open.result.close();
        resolve();
      };
      transaction.onabort = () => reject(new Error('aborted'));
    };
  });

test('refuses a task without enough credits, in both languages, and keeps the prompt', async ({
  page,
}) => {
  await openApp(page);
  await runTask(page, 'Tugas pertama');
  await page.evaluate(setBalance, 4);
  await page.reload();
  await startTask(page, 'Tugas kedua');
  await expect(status(page)).toHaveText('Kredit tidak mencukupi.');
  await page.getByRole('radio', { name: 'English' }).check();
  await expect(status(page)).toHaveText('Insufficient credits.');
  await expect(page.getByRole('textbox')).toHaveValue('Tugas kedua');
  await expect(page.locator('.message-user')).toHaveCount(1);
  await expect(page.getByText('4 demo credits', { exact: true })).toBeVisible();
});

// A 1440 x 900 window at 200% zoom, and a 1280 px window at 400% (WCAG 1.4.10).
for (const [name, width, height, deviceScaleFactor] of [
  ['200%', 720, 450, 2],
  ['400%', 320, 256, 4],
] as const) {
  test.describe(`at ${name} zoom`, () => {
    test.use({ viewport: { width, height }, deviceScaleFactor });

    for (const language of ['Bahasa Indonesia', 'English']) {
      test(`needs no sideways scrolling in ${language}`, async ({ page }) => {
        await openApp(page);
        await page.getByRole('radio', { name: language }).check();
        await runTask(page, 'Kata'.repeat(60));
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBe(0);
        await expect(page.getByRole('radio', { name: language })).toBeChecked();
        await page.locator('form button[type=submit]').scrollIntoViewIfNeeded();
        await expect(page.locator('form button[type=submit]')).toBeInViewport({ ratio: 1 });
      });
    }
  });
}

/*
 * Known defects. Only the line after `test.fail` is expected to fail, so an earlier
 * problem still fails the suite, and so does fixing the defect. Then remove the marker.
 */
test('opens the third-party licenses after the offline worker is installed', async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.getByRole('link', { name: 'Lisensi pihak ketiga' }).click();
  await expect(page).toHaveURL(/third-party-notices\.txt$/);
  test.fail(true, 'QA-01: the offline worker answers every page address with the app');
  await expect(page.locator('body')).toContainText('Third-party software and fonts', {
    timeout: 2_000,
  });
});

test('deleted messages stay deleted when another tab is open', async ({ page, context }) => {
  await openApp(page);
  await runTask(page, 'Pesan yang akan dihapus');
  const other = await context.newPage();
  await openApp(other);
  await deleteData(page);
  await runTask(other, 'Pesan dari tab lain');
  await page.reload();
  await expect(page.locator('.message-user').first()).toBeVisible();
  test.fail(true, 'QA-02: a reset does not reach other tabs (ADR-007)');
  await expect(page.getByText('Pesan yang akan dihapus')).toHaveCount(0, { timeout: 2_000 });
});

test('keeps the messages of both tabs', async ({ page, context }) => {
  await openApp(page);
  const other = await context.newPage();
  await openApp(other);
  await runTask(page, 'Pesan dari tab pertama');
  await runTask(other, 'Pesan dari tab kedua');
  await page.reload();
  await expect(page.getByText('Pesan dari tab kedua')).toBeVisible();
  test.fail(true, 'QA-02: the last tab to save wins (ADR-007)');
  await expect(page.getByText('Pesan dari tab pertama')).toBeVisible({ timeout: 2_000 });
});
