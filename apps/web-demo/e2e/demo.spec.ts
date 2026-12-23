import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { chooseLanguage, chooseTheme, expect, runTask, test, text } from './fixtures.ts';

test('shows one simulated answer that is labeled as simulated', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Demo · simulasi')).toBeVisible();
  await expect(page.getByText(/Demo Interaktif – keluaran simulasi/)).toBeVisible();
  await runTask(page, 'id', 'Jelaskan fotosintesis');
  const answer = page.locator('.message-assistant');
  await expect(answer).toContainText('Mock Model A');
  await expect(answer.getByText('Simulasi', { exact: true })).toBeVisible();
  await expect(answer).toContainText('bukan keluaran model AI');
  await expect(page.getByText(text.id.balance('995'), { exact: true })).toBeVisible();
});

test('works with the keyboard alone', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('textbox')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Langsung ke konten utama' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('radio', { name: 'Bahasa Indonesia' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(text.en.title);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const prompt = page.getByRole('textbox', { name: text.en.prompt });
  await expect(prompt).toBeFocused();

  await page.keyboard.type('First line');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('second line');
  await expect(prompt).toHaveValue('First line\nsecond line');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: text.en.stop })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('status')).toHaveText(
    'Simulation stopped. No demo credits were used.',
  );
  await expect(page.getByText(text.en.balance('1,000'), { exact: true })).toBeVisible();
});

test('explains an empty prompt in both languages', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: text.id.run }).click();
  await expect(page.getByRole('status')).toHaveText('Masukkan tugas untuk menjalankan demo.');
  await chooseLanguage(page, 'en');
  await expect(page.getByRole('status')).toHaveText('Enter a task to run the demo.');
});

test('shows unreadable saved data as an error and recovers after a reset', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('textbox')).toBeVisible();
  await page.getByRole('textbox').fill('x');
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('ai-hub-demo', 1);
        open.onsuccess = () => {
          const transaction = open.result.transaction('state', 'readwrite');
          transaction.objectStore('state').put({ schemaVersion: 99 }, 'current');
          transaction.oncomplete = () => resolve();
          transaction.onabort = () => reject(new Error('aborted'));
        };
      }),
  );
  await page.reload();
  await expect(page.getByRole('status')).toContainText('tidak dapat dibaca');
  await page.getByRole('button', { name: 'Hapus data demo' }).click();
  await page.getByRole('button', { name: 'Hapus data', exact: true }).click();
  await expect(page.getByRole('textbox')).toBeVisible();
});

test('downloads a readable sample file', async ({ page }) => {
  await page.goto('/');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Unduh ai-hub-contoh-sample.md' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('ai-hub-contoh-sample.md');
  expect(await readFile(await file.path(), 'utf8')).toContain('Contoh simulasi, bukan hasil AI.');
  await expect(page.getByRole('status')).toHaveText('ai-hub-contoh-sample.md diunduh.');
});

test('blocks provider calls from page scripts', async ({ page }) => {
  await page.goto('/');
  const results = await page.evaluate(async () => {
    const outcome = async (action: () => unknown) => {
      try {
        await action();
        return 'allowed';
      } catch (error) {
        return (error as Error).name;
      }
    };
    return {
      fetch: await outcome(() => fetch('https://api.openai.com/v1/models')),
      xhr: await outcome(() => new XMLHttpRequest().open('GET', 'https://api.anthropic.com/')),
      socket: await outcome(() => new WebSocket('wss://api.openai.com/v1/realtime')),
      events: await outcome(() => new EventSource('https://openrouter.ai/api')),
      beacon: await outcome(() => navigator.sendBeacon('https://openrouter.ai/api', 'x')),
    };
  });
  expect(results).toEqual({
    fetch: 'NetworkBlockedError',
    xhr: 'NetworkBlockedError',
    socket: 'NetworkBlockedError',
    events: 'NetworkBlockedError',
    beacon: 'NetworkBlockedError',
  });
  const policy = await page
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute('content');
  expect(policy).toContain("connect-src 'none'");
});

test('uses the bundled Design System fonts', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCSS(
    'font-family',
    /^"Space Grotesk Variable"/,
  );
  await expect(page.locator('html')).toHaveCSS('font-family', /^"Inter Variable"/);
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family);
  });
  expect(loaded.join()).toContain('Space Grotesk Variable');
});

test('keeps the logo in proportion and above its minimum width', async ({ page }) => {
  await page.goto('/');
  for (const theme of ['Gelap', 'Terang'] as const) {
    await chooseTheme(page, theme);
    const box = await page.getByRole('img', { name: 'Logo AI Hub' }).boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(120);
    expect((box?.width ?? 0) / (box?.height ?? 1)).toBeCloseTo(1472 / 798, 1);
  }
});

for (const locale of ['id', 'en'] as const) {
  // 720 px is what a 1440 px window gives at 200% zoom.
  for (const width of [1440, 1280, 1024, 768, 720, 390]) {
    test(`fits ${width} px in ${locale}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await chooseLanguage(page, locale);
      await runTask(page, locale, 'Kata'.repeat(60));
      const clipped = await page.evaluate(() => {
        const tooWide = [...document.querySelectorAll('body *')].filter(
          (element) =>
            !element.closest('.visually-hidden, .skip-link, dialog') &&
            (element.getBoundingClientRect().right > innerWidth + 1 ||
              (element.scrollWidth > element.clientWidth + 1 && element.matches('button, span'))),
        );
        return tooWide.map((element) => element.outerHTML.slice(0, 80));
      });
      expect(clipped).toEqual([]);
    });
  }

  for (const theme of ['dark', 'light'] as const) {
    test(`has no automatic accessibility findings in ${locale}, ${theme}`, async ({ page }) => {
      await page.addInitScript(
        ([savedLocale, savedTheme]) => {
          localStorage.setItem('ai-hub.locale', savedLocale);
          localStorage.setItem('ai-hub.theme', savedTheme);
        },
        [locale, theme] as const,
      );
      await page.goto('/');
      await runTask(page, locale, 'Halo');
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page
        .getByRole('button', { name: locale === 'id' ? 'Hapus data demo' : 'Delete demo data' })
        .click();
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    });
  }
}
