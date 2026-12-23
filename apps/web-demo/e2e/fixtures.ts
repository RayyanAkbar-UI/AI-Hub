import { test as base, expect, type Page } from '@playwright/test';

/** Every test fails if the page tries to reach any other host or logs an error. */
export const test = base.extend<{ guardedPage: Page }>({
  guardedPage: [
    async ({ page, context }, use) => {
      const outbound: string[] = [];
      const errors: string[] = [];
      await context.route(
        (url) => /^(https?|wss?):$/.test(url.protocol) && url.hostname !== '127.0.0.1',
        async (route) => {
          outbound.push(new URL(route.request().url()).hostname);
          await route.abort();
        },
      );
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await use(page);
      expect(outbound, 'outbound requests').toEqual([]);
      expect(errors, 'page errors').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export const text = {
  id: {
    title: 'Apa yang ingin Anda kerjakan?',
    prompt: 'Instruksi Anda',
    run: 'Jalankan tugas',
    stop: 'Hentikan',
    completed: 'Simulasi selesai. 5 kredit demo digunakan.',
    balance: (n: string) => `${n} kredit demo`,
  },
  en: {
    title: 'What would you like to work on?',
    prompt: 'Your instructions',
    run: 'Run task',
    stop: 'Stop',
    completed: 'Simulation complete. 5 demo credits used.',
    balance: (n: string) => `${n} demo credits`,
  },
} as const;

export type Locale = keyof typeof text;

export const chooseLanguage = (page: Page, locale: Locale) =>
  page.getByRole('radio', { name: locale === 'id' ? 'Bahasa Indonesia' : 'English' }).check();

export const chooseTheme = (page: Page, name: 'Gelap' | 'Terang' | 'Dark' | 'Light') =>
  page.getByRole('radio', { name }).check();

export const runTask = async (page: Page, locale: Locale, prompt: string) => {
  await page.getByRole('textbox', { name: text[locale].prompt }).fill(prompt);
  await page.getByRole('button', { name: text[locale].run }).click();
  await expect(page.getByRole('status')).toHaveText(text[locale].completed);
};

/** Addresses of all views that need no stored data. */
export const VIEWS = [
  '#chat/new',
  '#research',
  '#documents',
  '#studio',
  '#developer',
  '#agent',
  '#voice',
  '#automation',
  '#conversations',
  '#projects',
  '#settings',
] as const;

/** Leaves the introduction, which a first visit shows above the workspace. */
export const skipIntroduction = async (page: Page, locale: Locale = 'id') => {
  const [next, skip] = locale === 'id' ? ['Lanjutkan', 'Lewati'] : ['Continue', 'Skip'];
  await page.getByRole('button', { name: next, exact: true }).click();
  await page.getByRole('button', { name: skip, exact: true }).click();
  await expect(page.locator('.introduction')).toHaveCount(0);
};
