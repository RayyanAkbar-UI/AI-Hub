import { expect, openApp, runTask, startTask, status, test } from './support.ts';

const setBalance = (credits: number) =>
  new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('ai-hub-demo');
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
 * Known defects, described as they behave today. Fixing one turns its last check red. Then
 * replace that check with the correct behavior named in the comment above it.
 */
test('known defect QA-01: the license link opens the app once the offline worker is ready', async ({
  page,
}) => {
  await openApp(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.getByRole('link', { name: 'Lisensi pihak ketiga' }).click();
  await expect(page).toHaveURL(/third-party-notices\.txt$/);
  // Correct: the page shows "Third-party software and fonts included in AI Hub".
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Apa yang ingin Anda kerjakan?');
});
