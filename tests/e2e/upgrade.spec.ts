import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { deleteData, expect, openApp, runTask, status, test } from './support.ts';
import {
  allMessages,
  credits,
  expectDefaults,
  prompt,
  readDatabase,
  resume,
  sendToBackground,
  switchSignalOff,
  userMessages,
} from './tabs-support.ts';

/*
 * Old code next to new code. The old client is the real one from G0, see fixtures/README.md.
 * It runs on a page of the same address that does not contain the app.
 */
const V1_SHA256 = '320431d1b8258ed7c37c131c5f0a74ee5d101582b0ff75f13f900b63c2d1747f';
const v1Source = readFileSync(
  new URL('./fixtures/mock-client-v1.bundle.txt', import.meta.url),
  'utf8',
).replaceAll('\r\n', '\n');

// The old page must come from the server, not from the offline copy of the app.
test.use({ serviceWorkers: 'block' });

interface V1Client {
  estimate(request: unknown): Promise<{ estimateId: string }>;
  startRun(input: unknown): Promise<{ id: string }>;
  subscribe(runId: string): AsyncIterable<{ kind: string }>;
  loadState(): Promise<unknown>;
  saveState(patch: unknown): Promise<unknown>;
  resetState(): Promise<unknown>;
}
interface V1Globals {
  AiHubV1: {
    createMockClient(options: unknown): V1Client;
    createIndexedDbStateStore(factory: IDBFactory): unknown;
  };
  v1: V1Client;
  releaseV1Run: () => void;
}

const openV1 = async (page: Page): Promise<void> => {
  await page.goto('/third-party-notices.txt');
  await page.evaluate(v1Source);
  await page.evaluate(() => {
    const old = globalThis as unknown as V1Globals;
    const gate = Promise.withResolvers<undefined>();
    old.releaseV1Run = () => gate.resolve(undefined);
    old.v1 = old.AiHubV1.createMockClient({
      store: old.AiHubV1.createIndexedDbStateStore(indexedDB),
      pause: () => gate.promise,
    });
  });
};

const at = '2026-12-23T04:00:00.000Z';
const conversationId = '10000000-0000-4000-8000-000000000001';
const v1Draft = { text: 'Draf versi 1', taskType: 'ask', modelId: 'mock-model-b' };
const v1Patch = {
  conversations: [
    {
      id: conversationId,
      projectId: null,
      title: 'Halo',
      mode: 'mock',
      createdAt: at,
      updatedAt: at,
    },
  ],
  messages: [
    {
      id: '10000000-0000-4000-8000-000000000002',
      conversationId,
      role: 'user',
      contentParts: [{ type: 'text', text: 'Pesan versi 1' }],
      createdAt: at,
      parentId: null,
      modelId: null,
      mode: 'mock',
    },
  ],
  draft: v1Draft,
};

const v1Request = (n: number) => ({
  clientRequestId: `20000000-0000-4000-8000-00000000000${n}`,
  modelId: 'mock-model-a',
  mode: 'mock',
  taskType: 'ask',
  prompt: 'Tugas versi 1',
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'simulated', simulatedCredits: 100 },
  maxOutputTokens: 100,
  toolPolicy: { allowedCapabilities: [], requireApproval: true },
  language: { uiLocale: 'id', responseLanguage: 'auto' },
});

const seedV1 = async (page: Page, choices = false): Promise<void> => {
  await openV1(page);
  await page.evaluate(
    async ([patch, request, saveChoices]) => {
      const { v1, releaseV1Run } = globalThis as unknown as V1Globals;
      const { estimateId } = await v1.estimate(request);
      const { id } = await v1.startRun({ request, estimateId });
      releaseV1Run();
      const kinds: string[] = [];
      for await (const { kind } of v1.subscribe(id)) kinds.push(kind);
      if (kinds.at(-1) !== 'run.completed') throw new Error(`Seeding ended with ${kinds.at(-1)}`);
      await v1.saveState(patch);
      if (!saveChoices) return;
      localStorage.setItem('ai-hub.locale', 'en');
      localStorage.setItem('ai-hub.theme', 'light');
    },
    [v1Patch, v1Request(1), choices] as const,
  );
};

test('uses the unchanged version 1 client', () => {
  expect(createHash('sha256').update(v1Source).digest('hex')).toBe(V1_SHA256);
});

test('R2-23: upgrades version 1 data once, also when two tabs load at the same time', async ({
  page,
  context,
}) => {
  await seedV1(page);
  const before = await readDatabase(page);
  expect(before).toMatchObject({ version: 1, state: { simulatedCreditBalance: 995 } });
  const tabs = [await context.newPage(), await context.newPage()];
  await Promise.all(tabs.map(openApp));
  for (const tab of tabs) {
    await expect(allMessages(tab)).toHaveText(['Pesan versi 1']);
    await expect(prompt(tab)).toHaveValue('Draf versi 1');
    await expect(tab.getByLabel('Model')).toHaveValue('mock-model-b');
    await expect(credits(tab)).toHaveText('995 kredit demo');
  }
  const { version, state } = await readDatabase(page);
  expect(version).toBe(2);
  expect(state).toMatchObject({ schemaVersion: 2, origin: 'upgraded' });
  expect(state.messages).toEqual(before.state.messages);
  // A second upgrade would have made another epoch.
  await page.goto('/');
  await expect(allMessages(page)).toHaveCount(1);
  expect((await readDatabase(page)).state).toEqual(state);
});

test('R2-23: reports unreadable version 1 data and leaves it unchanged', async ({
  page,
  context,
}) => {
  await seedV1(page);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('ai-hub-demo');
        open.onsuccess = () => {
          const transaction = open.result.transaction('state', 'readwrite');
          transaction.objectStore('state').put({ schemaVersion: 1, broken: true }, 'current');
          transaction.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
  );
  const app = await context.newPage();
  await app.goto('/');
  await expect(status(app)).toContainText('tidak dapat dibaca');
  expect((await readDatabase(page)).state).toEqual({ schemaVersion: 1, broken: true });
  await deleteData(app);
  await expect(prompt(app)).toBeVisible();
});

test('R2-24: a version 1 client can neither read nor change version 2 data', async ({
  page,
  context,
}) => {
  await seedV1(page);
  // A new old tab, with an estimate for a later start and a run that waits before its answer.
  await openV1(page);
  const { runId, unusedEstimateId } = await page.evaluate(
    async ([request, laterRequest]) => {
      const { v1 } = globalThis as unknown as V1Globals;
      const unused = await v1.estimate(laterRequest);
      const { estimateId } = await v1.estimate(request);
      const run = await v1.startRun({ request, estimateId });
      return { runId: run.id, unusedEstimateId: unused.estimateId };
    },
    [v1Request(2), v1Request(4)] as const,
  );

  const app = await context.newPage();
  await openApp(app);
  await runTask(app, 'Tugas versi 2');
  const before = await readDatabase(app);

  const useV1 = () =>
    page.evaluate(
      async ([request, patch, draft]) => {
        const { v1 } = globalThis as unknown as V1Globals;
        const outcome = (action: Promise<unknown>) =>
          action.then(
            () => 'allowed',
            (error: unknown) => (error as Error).name,
          );
        return {
          load: await outcome(v1.loadState()),
          draft: await outcome(v1.saveState({ draft })),
          messages: await outcome(v1.saveState(patch)),
          estimate: await outcome(v1.estimate(request)),
          reset: await outcome(v1.resetState()),
        };
      },
      [v1Request(3), v1Patch, { ...v1Draft, text: 'Tertulis oleh versi 1' }] as const,
    );
  const refused = {
    load: 'VersionError',
    draft: 'VersionError',
    messages: 'VersionError',
    estimate: 'VersionError',
    reset: 'VersionError',
  };

  const completion = await page.evaluate(async (id) => {
    const { v1, releaseV1Run } = globalThis as unknown as V1Globals;
    releaseV1Run();
    const kinds: string[] = [];
    for await (const { kind } of v1.subscribe(id)) kinds.push(kind);
    return kinds.at(-1);
  }, runId);
  expect(completion).toBe('run.failed');

  // Its estimate is from before the upgrade, so only the start itself can be refused.
  const start = await page.evaluate(
    ([request, estimateId]) => {
      const { v1 } = globalThis as unknown as V1Globals;
      return v1.startRun({ request, estimateId }).then(
        () => 'allowed',
        (error: unknown) => (error as Error).name,
      );
    },
    [v1Request(4), unusedEstimateId] as const,
  );
  expect(start).toBe('VersionError');
  expect(await readDatabase(app)).toEqual(before);

  expect(await useV1()).toEqual(refused);
  await openV1(page);
  expect(await useV1()).toEqual(refused);

  expect(await readDatabase(app)).toEqual(before);
  await app.reload();
  await expect(userMessages(app)).toHaveText(['Pesan versi 1', 'Tugas versi 2']);
  await expect(credits(app)).toHaveText('990 kredit demo');
});

test('R2-25: a version 1 write during the upgrade is converted completely or refused', async ({
  page,
  context,
}) => {
  await seedV1(page);
  const writing = page.evaluate(async (draft) => {
    const { v1 } = globalThis as unknown as V1Globals;
    let stored = 0;
    for (;;) {
      try {
        await v1.saveState({ draft: { ...draft, text: `Tulisan ${stored + 1}` } });
        stored += 1;
      } catch (error) {
        return { stored, error: (error as Error).name };
      }
    }
  }, v1Draft);
  const app = await context.newPage();
  await openApp(app);
  const { stored, error } = await writing;
  expect(stored).toBeGreaterThan(0);
  expect(error).toBe('VersionError');
  expect((await readDatabase(app)).state).toMatchObject({
    schemaVersion: 2,
    draft: { text: `Tulisan ${stored}` },
    simulatedCreditBalance: 995,
  });
});

test('R2-32: an upgrade that waited too long is given up and never happens later', async ({
  page,
  context,
}) => {
  await seedV1(page);
  const before = await readDatabase(page);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('ai-hub-demo');
        // Unlike the real old client, this one ignores the request to close.
        open.onsuccess = () => {
          Object.assign(globalThis, { blocking: open.result });
          resolve();
        };
      }),
  );
  const app = await context.newPage();
  await app.goto('/');
  await expect(status(app)).toContainText('tidak dapat disimpan', { timeout: 10_000 });

  await page.evaluate(() => {
    (globalThis as unknown as { blocking: IDBDatabase }).blocking.close();
    new BroadcastChannel('ai-hub-demo').postMessage(null);
  });
  await sendToBackground(app);
  await resume(app);
  // Longer than the abandoned request needs once nothing blocks it.
  await app.waitForTimeout(500);
  await expect(status(app)).toContainText('tidak dapat disimpan');
  expect(await readDatabase(page)).toEqual(before);

  await openApp(app);
  await expect(allMessages(app)).toHaveText(['Pesan versi 1']);
  expect(await readDatabase(page)).toMatchObject({ version: 2, state: { origin: 'upgraded' } });
});

for (const locale of ['id', 'en'] as const) {
  test(`P1-R3-A: a tab that sleeps while saving only delays the upgrade, and the app says what to do, ${locale}`, async ({
    page,
    context,
  }) => {
    await seedV1(page);
    const before = await readDatabase(page);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const open = indexedDB.open('ai-hub-demo');
          open.onsuccess = () => {
            const database = open.result;
            database.onversionchange = () => database.close();
            const store = database.transaction('state', 'readwrite').objectStore('state');
            // Each read keeps the transaction open, so the page is always asleep in the middle.
            const keepOpen = () => {
              store.get('current').onsuccess = keepOpen;
              resolve();
            };
            keepOpen();
          };
        }),
    );
    const sleeping = await context.newCDPSession(page);
    await sleeping.send('Page.setWebLifecycleState', { state: 'frozen' });

    const app = await context.newPage();
    await app.goto('/');
    if (locale === 'en') await app.getByRole('radio', { name: 'English' }).check();
    const advice = {
      id: ['AI Hub tidak dapat membuka penyimpanan', /tutup tab AI Hub yang lain/, 'Muat ulang'],
      en: ['AI Hub cannot open its storage', /close other AI Hub tabs/, 'Reload'],
    } as const;
    const [title, body, reload] = advice[locale];
    const panel = app.getByRole('region', { name: title });
    await expect(panel).toContainText(body, { timeout: 10_000 });

    await page.close();
    await panel.getByRole('button', { name: reload }).click();
    await expect(prompt(app)).toBeVisible();
    await expect(allMessages(app)).toHaveText(['Pesan versi 1']);
    const { version, state } = await readDatabase(app);
    expect(version).toBe(2);
    expect(state.messages).toEqual(before.state.messages);
    expect(state.simulatedCreditBalance).toBe(995);
  });
}

for (const signal of ['on', 'off'] as const) {
  test(`R2-31: version 1 choices count until the reset, and old code cannot change them, signal ${signal}`, async ({
    page,
    context,
  }) => {
    if (signal === 'off') await switchSignalOff(context);
    await seedV1(page, true);
    const app = await context.newPage();
    await openApp(app);
    const expectLook = async (lang: string, theme: string) => {
      await expect(prompt(app)).toBeVisible();
      await expect(app.locator('html')).toHaveAttribute('lang', lang);
      await expect(app.locator('html')).toHaveAttribute('data-theme', theme);
    };
    const writeAsV1 = (lang: string, theme: string) =>
      page.evaluate(
        ([savedLang, savedTheme]) => {
          localStorage.setItem('ai-hub.locale', savedLang);
          localStorage.setItem('ai-hub.theme', savedTheme);
        },
        [lang, theme] as const,
      );
    await expectLook('en', 'light');
    await writeAsV1('id', 'dark');
    await app.reload();
    await expectLook('en', 'light');

    await writeAsV1('en', 'light');
    await app.getByRole('button', { name: 'Delete demo data' }).click();
    await app.getByRole('button', { name: 'Delete data', exact: true }).click();
    await expect(status(app)).toHaveText('Data demo telah dihapus.');
    await expectDefaults(app);
    await writeAsV1('en', 'light');
    await app.reload();
    await expect(prompt(app)).toBeVisible();
    await expectDefaults(app);
  });
}

test('R2-31: old code cannot change the look when the browser refused to copy its choices', async ({
  page,
  context,
}) => {
  await seedV1(page, true);
  // Like full storage: existing keys can be read and replaced, new ones are refused.
  await context.addInitScript(() => {
    const setItem = localStorage.setItem.bind(localStorage);
    Storage.prototype.setItem = (key, value) => {
      if (localStorage.getItem(key) === null) throw new DOMException('full', 'QuotaExceededError');
      setItem(key, value);
    };
  });
  const app = await context.newPage();
  await openApp(app);
  await expectDefaults(app);
  await page.evaluate(() => {
    localStorage.setItem('ai-hub.locale', 'en');
    localStorage.setItem('ai-hub.theme', 'light');
  });
  await app.reload();
  await expect(prompt(app)).toBeVisible();
  await expectDefaults(app);
  const second = await context.newPage();
  await openApp(second);
  await expectDefaults(second);
  // The messages were upgraded all the same.
  await expect(allMessages(second)).toHaveText(['Pesan versi 1']);
});

test('R2-31: two first tabs keep a choice that one of them makes right after the upgrade', async ({
  page,
  context,
}) => {
  await seedV1(page, true);
  const tabs = [await context.newPage(), await context.newPage()] as const;
  await Promise.all(tabs.map(openApp));
  for (const tab of tabs) {
    await expect(tab.locator('html')).toHaveAttribute('lang', 'en');
    await expect(tab.locator('html')).toHaveAttribute('data-theme', 'light');
  }
  await tabs[0].getByRole('radio', { name: 'Bahasa Indonesia' }).check();
  await tabs[1].getByRole('radio', { name: 'Dark' }).check();
  for (const tab of tabs) {
    await tab.reload();
    await expect(prompt(tab)).toBeVisible();
    await expectDefaults(tab);
  }
});

test('asks to close all tabs once a newer version has upgraded the data', async ({
  page,
  context,
}) => {
  await openApp(page);
  await runTask(page, 'Tugas');
  const newer = await context.newPage();
  await newer.goto('/third-party-notices.txt');
  await newer.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('ai-hub-demo', 3);
        open.onerror = () => reject(new Error('open failed'));
        open.onsuccess = () => {
          open.result.close();
          new BroadcastChannel('ai-hub-demo').postMessage(null);
          resolve();
        };
      }),
  );
  const before = await readDatabase(newer);
  await expect(status(page)).toHaveText(
    'Versi AI Hub yang lebih baru sudah digunakan. Tutup semua tab AI Hub, lalu buka lagi.',
  );
  await page.getByRole('radio', { name: 'English' }).check();
  await expect(status(page)).toHaveText(
    'A newer version of AI Hub is already in use. Close all AI Hub tabs, then open it again.',
  );
  await prompt(page).fill('More text');
  await prompt(page).press('Enter');
  await expect(status(page)).toContainText('A newer version');
  await expect(prompt(page)).toHaveValue('More text');
  expect(await readDatabase(newer)).toEqual(before);
});
