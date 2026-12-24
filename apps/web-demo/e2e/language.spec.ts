import {
  chooseLanguage,
  chooseTheme,
  expect,
  expectCost,
  runTask,
  storedDraft,
  test,
  text,
} from './fixtures.ts';

test('opens in Indonesian and dark on an English, light-mode device', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(text.id.title);
  await expect(page).toHaveTitle('AI Hub · Demo simulasi');
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('radio', { name: 'Bahasa Indonesia' })).toBeChecked();
});

test('switches language without a reload or losing any user data', async ({ page }) => {
  await page.goto('/');
  await runTask(page, 'id', 'Jelaskan fotosintesis untuk saya');
  await chooseTheme(page, 'Terang');
  await page.getByLabel('Model').selectOption({ label: 'Mock Model B' });
  await page.getByRole('textbox', { name: text.id.prompt }).fill('Draf yang belum dikirim');
  const answers = page.locator('.message-text');
  const before = await answers.allTextContents();
  await page.evaluate(() => Object.assign(globalThis, { sameDocument: true }));

  await chooseLanguage(page, 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(text.en.title);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveTitle('AI Hub · Simulated demo');
  await expect(page.getByRole('textbox', { name: text.en.prompt })).toHaveValue(
    'Draf yang belum dikirim',
  );
  await expect(page.getByLabel('Model')).toHaveValue('mock-model-b');
  await expect(page.getByText(text.en.balance('995'), { exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  // The status is translated too, but messages stay as they were written.
  await expect(page.getByRole('status')).toHaveText(text.en.completed);
  expect(await answers.allTextContents()).toEqual(before);
  expect(before).toHaveLength(2);
  expect(await page.evaluate(() => 'sameDocument' in globalThis)).toBe(true);
});

test('can switch while an answer is streaming', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('textbox', { name: text.id.prompt }).fill('Apa itu AI?');
  await expectCost(page);
  await page.getByRole('button', { name: text.id.run }).click();
  await chooseLanguage(page, 'en');
  await expect(page.getByRole('status')).toHaveText(text.en.completed);
  await expect(page.locator('.message-text').last()).toContainText(
    'contoh jawaban yang telah disiapkan',
  );
});

test('keeps language, theme, draft, history and credits after a reload', async ({ page }) => {
  await page.goto('/');
  await chooseLanguage(page, 'en');
  await chooseTheme(page, 'Light');
  await runTask(page, 'en', 'What is the plan?');
  await page.getByRole('textbox', { name: text.en.prompt }).fill('Unsent draft');
  // Text typed in the last moment before a reload can be lost, so wait until it is stored.
  await expect.poll(() => storedDraft(page), { timeout: 5_000 }).toBe('Unsent draft');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(text.en.title);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByRole('textbox', { name: text.en.prompt })).toHaveValue('Unsent draft');
  await expect(page.locator('.message-text')).toHaveCount(2);
  await expect(page.getByText(text.en.balance('995'), { exact: true })).toBeVisible();
});

test('falls back to Indonesian when the saved preference is invalid', async ({ page }) => {
  await page.goto('/');
  await chooseLanguage(page, 'en');
  const changed = await page.evaluate(() => {
    const keys = Object.keys(localStorage).filter((key) => key.startsWith('ai-hub.locale.'));
    for (const key of keys) localStorage.setItem(key, 'fr');
    return keys.length;
  });
  expect(changed).toBe(1);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(text.id.title);
});

test('works offline after the first visit, including reload and language', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(text.id.title);
  await chooseLanguage(page, 'en');
  await runTask(page, 'en', 'Explain this to me');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(text.en.title);
  expect(
    await page.evaluate(() =>
      document.fonts.load('16px "Inter Variable"').then((faces) => faces.length > 0),
    ),
  ).toBe(true);
});

test('deleting demo data restores the Indonesian default after confirmation', async ({ page }) => {
  await page.goto('/');
  await chooseLanguage(page, 'en');
  await chooseTheme(page, 'Light');
  await runTask(page, 'en', 'What is this?');

  const open = page.getByRole('button', { name: 'Delete demo data' });
  await open.click();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await expect(page.locator('.message-text')).toHaveCount(2);

  await open.click();
  await page.getByRole('button', { name: 'Delete data', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Data demo telah dihapus.');
  await expect(page.getByText('Belum ada percakapan.')).toBeVisible();
  await expect(page.getByText(text.id.balance('1.000'), { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  // Nothing from before the reset comes back with the next task.
  await runTask(page, 'id', 'Tugas pertama setelah penghapusan');
  await page.reload();
  await expect(page.locator('.message-text')).toHaveCount(2);
  await expect(page.locator('.message-text').first()).toHaveText(
    'Tugas pertama setelah penghapusan',
  );
  await expect(page.getByText(text.id.balance('995'), { exact: true })).toBeVisible();
});
