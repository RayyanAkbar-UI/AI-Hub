import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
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

const licenses = readFileSync(
  new URL('../../apps/web-demo/public/third-party-notices.txt', import.meta.url),
  'utf8',
);

/** From here on, the offline worker answers every navigation. */
const openAppWithWorker = async (page: Page): Promise<void> => {
  await openApp(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
};

const expectLicenses = async (page: Page): Promise<void> => {
  await expect(page).toHaveURL(/\/third-party-notices\.txt(?:[?#].*)?$/);
  await page.waitForLoadState();
  expect(await page.evaluate(() => document.body.textContent)).toBe(licenses);
};

// QA-01: the offline worker used to answer every navigation with the app.
for (const { language, link, title, theme } of [
  {
    language: 'Bahasa Indonesia',
    link: 'Lisensi pihak ketiga',
    title: 'Apa yang ingin Anda kerjakan?',
    theme: 'Terang',
  },
  {
    language: 'English',
    link: 'Third-party licenses',
    title: 'What would you like to work on?',
    theme: 'Light',
  },
]) {
  for (const offline of [false, true]) {
    test(`the license link shows the licenses and back restores the app, ${language}, ${offline ? 'offline' : 'online'}`, async ({
      page,
      context,
    }) => {
      await openAppWithWorker(page);
      await page.getByRole('radio', { name: language }).check();
      await page.getByRole('radio', { name: theme }).check();
      await runTask(page, 'Tugas pertama');
      const messages = await page.locator('.message-text').allTextContents();
      expect(messages).toHaveLength(2);
      await page.getByRole('textbox').fill('Draf berikutnya');
      await context.setOffline(offline);

      await page.getByRole('link', { name: link }).click();
      await expectLicenses(page);

      await page.goBack();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      await expect(page.getByRole('radio', { name: language })).toBeChecked();
      await expect(page.getByRole('radio', { name: theme })).toBeChecked();
      await expect(page.locator('.message-text')).toHaveText(messages);
      await expect(page.getByRole('textbox')).toHaveValue('Draf berikutnya');
    });
  }
}

test('the license address opens directly without a network, also with a query and a fragment', async ({
  page,
  context,
}) => {
  await openAppWithWorker(page);
  await context.setOffline(true);
  for (const suffix of ['', '?a=1', '#b', '?a=1#b']) {
    // A new page each time, because a change of fragment alone would not navigate.
    const direct = await context.newPage();
    const response = await direct.goto(`/third-party-notices.txt${suffix}`);
    expect(response?.fromServiceWorker()).toBe(true);
    await expectLicenses(direct);
    await direct.close();
  }
});

for (const address of ['/', '/?a=1#b', '/index.html', '/unknown', '/a/b/c', '/a/b/c/?d=1']) {
  test(`the app works without a network when opened at ${address}`, async ({ page, context }) => {
    await openAppWithWorker(page);
    await context.setOffline(true);
    await page.goto(address);
    expect(new URL(page.url()).pathname).toBe('/');
    await runTask(page, 'Tugas tanpa jaringan');
    await expect(page.locator('.message-text')).toHaveCount(2);
    const loaded = await page.evaluate(async () => ({
      fonts: (await document.fonts.load('16px "Inter Variable"')).length,
      // Reading the rules throws if a stylesheet did not load.
      styles: [...document.styleSheets].map((sheet) => sheet.cssRules.length > 0),
    }));
    expect(loaded.fonts).toBeGreaterThan(0);
    expect(loaded.styles).toContain(true);
    expect(loaded.styles).not.toContain(false);
  });
}

/*
 * Known defects, described as they behave today. Fixing one turns its last check red. Then
 * replace that check with the correct behavior named in the comment above it.
 */
test('known defect QA-02: another open tab brings deleted messages back', async ({
  page,
  context,
}) => {
  await openApp(page);
  await runTask(page, 'Pesan yang akan dihapus');
  const other = await context.newPage();
  await openApp(other);
  await deleteData(page);
  await page.reload();
  await expect(page.getByText('Belum ada percakapan.')).toBeVisible();
  await runTask(other, 'Pesan dari tab lain');
  await page.reload();
  // Correct: only "Pesan dari tab lain" is listed.
  await expect(page.locator('.message-user .message-text')).toHaveText([
    'Pesan yang akan dihapus',
    'Pesan dari tab lain',
  ]);
});

test('known defect QA-02: the last tab to save removes the messages of the first', async ({
  page,
  context,
}) => {
  await openApp(page);
  const other = await context.newPage();
  await openApp(other);
  await runTask(page, 'Pesan dari tab pertama');
  await runTask(other, 'Pesan dari tab kedua');
  await page.reload();
  // Correct: both messages are listed. Both tasks were charged.
  await expect(page.locator('.message-user .message-text')).toHaveText(['Pesan dari tab kedua']);
  await expect(page.getByText('990 kredit demo', { exact: true })).toBeVisible();
});
