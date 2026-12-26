import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';

/**
 * Watches every page of a browser. The returned check fails if one tried to reach any other
 * host or logged an error.
 */
export const guardContext = async (context: BrowserContext): Promise<() => void> => {
  const outbound: string[] = [];
  const errors: string[] = [];
  await context.route(
    (url) => /^(https?|wss?):$/.test(url.protocol) && url.hostname !== '127.0.0.1',
    async (route) => {
      outbound.push(new URL(route.request().url()).hostname);
      await route.abort();
    },
  );
  context.on('weberror', (error) => errors.push(error.error().message));
  context.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return () => {
    expect(outbound, 'outbound requests').toEqual([]);
    expect(errors, 'page errors').toEqual([]);
  };
};

/** Every test fails if the page tries to reach any other host or logs an error. */
export const test = base.extend<{ guardedPage: Page }>({
  guardedPage: [
    async ({ page, context }, use) => {
      const check = await guardContext(context);
      await use(page);
      check();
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

/**
 * Waits until the cost of the task is on the screen, or the reason why there is none. A start
 * before that shows the cost and asks for a second one, so on a slow computer a test would wait
 * for a task that never began.
 */
export const expectCost = (page: Page) =>
  expect(page.locator('.composer .estimate')).toHaveText(/^[^…]+$/);

export const runTask = async (page: Page, locale: Locale, prompt: string) => {
  await page.getByRole('textbox', { name: text[locale].prompt }).fill(prompt);
  await expectCost(page);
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
  '#workflows',
  '#workflows/new',
  '#workflows/example',
  '#schedules',
  '#schedules/new',
  '#instructions',
  '#temporary',
  '#settings',
] as const;

/**
 * Opens a view with a new page load and waits until the stored data is shown. A change of the
 * address alone returns before the app has drawn the new view, so a check right after it could
 * still read the view before.
 */
export const openView = async (page: Page, view: string) => {
  await page.goto(`/${view}`);
  await page.reload();
  await expect(page.locator('.credits')).toBeVisible();
};

/** The unsent text in the database, which can be a moment behind the screen. */
export const storedDraft = (page: Page): Promise<string> =>
  page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const open = indexedDB.open('ai-hub-demo');
        open.onerror = () => reject(new Error('open failed'));
        open.onsuccess = () => {
          const read = open.result.transaction('state').objectStore('state').get('current');
          read.onerror = () => reject(new Error('read failed'));
          read.onsuccess = () => {
            resolve((read.result as { draft: { text: string } }).draft.text);
            open.result.close();
          };
        };
      }),
  );

/** Keeps the database busy, so that every write waits until the returned function runs. */
export const holdStorage = async (page: Page): Promise<() => Promise<void>> => {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('ai-hub-demo');
        open.onsuccess = () => {
          const store = open.result.transaction('state', 'readwrite').objectStore('state');
          Object.assign(globalThis, { isHeld: true });
          const next = () => {
            if (Reflect.get(globalThis, 'isHeld')) store.get('current').onsuccess = next;
            else open.result.close();
          };
          store.get('current').onsuccess = () => {
            resolve();
            next();
          };
        };
      }),
  );
  return () => page.evaluate(() => void Object.assign(globalThis, { isHeld: false }));
};

/** Leaves the introduction, which a first visit shows above the workspace. */
export const skipIntroduction = async (page: Page, locale: Locale = 'id') => {
  const [next, skip] = locale === 'id' ? ['Lanjutkan', 'Lewati'] : ['Continue', 'Skip'];
  await page.getByRole('button', { name: next, exact: true }).click();
  await page.getByRole('button', { name: skip, exact: true }).click();
  await expect(page.locator('.introduction')).toHaveCount(0);
};

/** Makes every answer wait before each chunk until the test lets it go on. */
export const holdAnswers = (page: Page) =>
  page.addInitScript(() => {
    const original = globalThis.setTimeout.bind(globalThis);
    const waiting: (() => void)[] = [];
    let holding = true;
    Object.assign(globalThis, {
      setTimeout: (callback: () => void, delay?: number, ...rest: unknown[]) => {
        // The pause of the mock service before each chunk.
        if (delay !== 120 || !holding) return original(callback, delay, ...rest);
        waiting.push(callback);
        return 0;
      },
      releaseOne: () => {
        const next = waiting.shift();
        next?.();
        return next !== undefined;
      },
      releaseAll: () => {
        holding = false;
        for (const next of waiting.splice(0)) next();
      },
    });
  });
export const release = (page: Page, all = false) =>
  page.waitForFunction((everything) => {
    const { releaseOne, releaseAll } = globalThis as unknown as {
      releaseOne: () => boolean;
      releaseAll: () => void;
    };
    if (!everything) return releaseOne();
    releaseAll();
    return true;
  }, all);
