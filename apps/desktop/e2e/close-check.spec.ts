// TEMPORARY, for QA-G4-01 (P4-05). Removed before the review. It measures and prints, and a hang is
// a number in its log, not a failed test.
import { createTranslator } from '@ai-hub/i18n';
import { expect, test, type Page } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  allowInspection,
  closeHiddenWindow,
  closeHiddenWindowWhile,
  closeMainWindow,
  describeOpenApp,
  install,
  powershell,
  runningCount,
  start,
  uninstall,
  windowTitle,
  type App,
} from './windows.ts';

const id = createTranslator('id');
const title = id('app.documentTitle');

const holdStorage = (page: Page) =>
  page.evaluate(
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
/** Lets the storage go by itself, because a paused program answers no test. */
const releaseAfter = (page: Page, milliseconds: number) =>
  page.evaluate((ms) => {
    setTimeout(() => Object.assign(globalThis, { isHeld: false }), ms);
  }, milliseconds);

interface Stored {
  readonly credits: number;
  readonly draft: string;
  readonly questions: number;
  readonly answers: readonly { readonly ending: string; readonly letters: number }[];
}

/** What the program has stored, without any text except the test words of the draft. */
const readStored = (page: Page): Promise<Stored> =>
  page.evaluate(
    () =>
      new Promise<never>((resolve, reject) => {
        const open = indexedDB.open('ai-hub-demo');
        open.onerror = () => reject(new Error('open'));
        open.onsuccess = () => {
          const get = open.result.transaction('state').objectStore('state').get('current');
          get.onsuccess = () => {
            open.result.close();
            const state = get.result as
              | {
                  readonly simulatedCreditBalance: number;
                  readonly draft?: { readonly text: string };
                  readonly messages: readonly {
                    readonly role: string;
                    readonly ending?: string;
                    readonly contentParts: readonly { readonly text?: string }[];
                  }[];
                }
              | undefined;
            const messages = state?.messages ?? [];
            resolve({
              credits: state?.simulatedCreditBalance,
              draft: state?.draft?.text ?? '',
              questions: messages.filter(({ role }) => role === 'user').length,
              answers: messages
                .filter(({ role }) => role === 'assistant')
                .map(({ ending, contentParts }) => ({
                  ending: ending ?? 'complete',
                  letters: contentParts.reduce((sum, { text }) => sum + (text?.length ?? 0), 0),
                })),
            } as never);
          };
        };
      }),
  );

const field = (page: Page) => page.getByRole('textbox', { name: id('composer.promptLabel') });
const isBusy = (page: Page) => page.getByRole('button', { name: id('run.stop'), exact: true });

/** Starts a task whose steps take eight times as long, so that it surely runs during the close. */
const startSlowTask = async (page: Page): Promise<void> => {
  await page.evaluate(() => {
    const real = globalThis.setTimeout.bind(globalThis);
    Object.assign(globalThis, {
      setTimeout: (work: () => void, ms = 0) => real(work, ms === 120 ? 960 : ms),
    });
  });
  await field(page).fill('Tugas berjalan');
  await expect(page.locator('.composer .estimate')).toContainText(/\d/);
  await page.getByRole('button', { name: id('run.start') }).click();
  await expect(isBusy(page)).toBeVisible();
  // Some words have arrived.
  await expect(page.locator('.live .message-text').first()).not.toBeEmpty();
};

const runTask = async (page: Page): Promise<void> => {
  await field(page).fill('Rahasia');
  await expect(page.locator('.composer .estimate')).toContainText(/\d/);
  await page.getByRole('button', { name: id('run.start') }).click();
  await expect(page.getByRole('status')).toHaveText(/^Simulasi selesai\./);
  await expect(page.locator('html[data-unsaved]')).toHaveCount(0);
};
const requestDeletion = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: id('reset.action'), exact: true }).click();
  await page.getByRole('button', { name: id('reset.confirm'), exact: true }).click();
};

const webviews = () =>
  powershell(
    `@(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like '*aihub.desktop.demo*' }).Count`,
  );

test('measures how the app ends while something is under way', async () => {
  test.setTimeout(20 * 60_000);
  allowInspection();
  await install();
  const deadline = Date.now() + 16 * 60_000;

  const open = async (): Promise<App> => {
    const app = await start();
    await expect.poll(windowTitle).toBe(title);
    await expect(app.page.locator('.credits')).toBeVisible();
    if (await app.page.locator('.introduction').isVisible()) {
      await app.page.getByRole('button', { name: id('onboarding.next'), exact: true }).click();
      await app.page.getByRole('button', { name: id('onboarding.skip'), exact: true }).click();
      await expect(app.page.locator('.introduction')).toHaveCount(0);
    }
    return app;
  };

  const run = async (kind: string, rounds: number, act: (app: App) => Promise<boolean>) => {
    const total = { rounds: 0, stayed: 0, missed: 0, webviewsLeft: 0, failed: 0 };
    for (let round = 1; round <= rounds && Date.now() < deadline; round += 1) {
      try {
        const app = await open();
        const before = await readStored(app.page);
        total.rounds += 1;
        if (!(await act(app))) total.missed += 1;
        const begin = Date.now();
        while (runningCount() > 0 && Date.now() - begin < 15_000) await sleep(200);
        const seconds = ((Date.now() - begin) / 1000).toFixed(1);
        const hasStayed = runningCount() > 0;
        if (hasStayed) {
          total.stayed += 1;
          console.log(`${kind}: STAYED\n${describeOpenApp()}`);
          spawnSync('taskkill', ['/F', '/T', '/IM', 'ai-hub-demo.exe']);
        }
        await app.browser.close().catch(() => undefined);
        let left = webviews();
        for (let tries = 0; tries < 60 && left !== '0'; tries += 1) {
          await sleep(250);
          left = webviews();
        }
        if (left !== '0') {
          total.webviewsLeft += 1;
          spawnSync('taskkill', ['/F', '/IM', 'msedgewebview2.exe']);
        }
        const again = await open();
        await again.page.waitForTimeout(700);
        const after = await readStored(again.page);
        const shown = await again.page.locator('.credits').textContent();
        const alerts = await again.page.getByRole('status').allTextContents();
        console.log(
          `${kind}, round ${round}: ended after ${hasStayed ? 'never' : seconds} s; before ${JSON.stringify(before)}; after ${JSON.stringify(after)}; credits shown ${shown}; status ${JSON.stringify(alerts)}`,
        );
        // Every round begins without data.
        await again.page.getByRole('button', { name: id('reset.action'), exact: true }).click();
        await again.page.getByRole('button', { name: id('reset.confirm'), exact: true }).click();
        await expect(again.page.getByRole('status')).toHaveText(id('reset.done'));
        await expect(again.page.locator('html[data-unsaved]')).toHaveCount(0);
        await again.browser.close();
        closeMainWindow(title);
        for (let tries = 0; tries < 60 && (runningCount() > 0 || webviews() !== '0'); tries += 1)
          await sleep(250);
      } catch (error) {
        total.failed += 1;
        console.log(
          `${kind}, round ${round}: no result, ${error instanceof Error ? error.message.split('\n')[0] : typeof error}`,
        );
        spawnSync('taskkill', ['/F', '/T', '/IM', 'ai-hub-demo.exe']);
        await sleep(2_000);
      }
    }
    console.log(`TOTAL ${kind}: ${JSON.stringify(total)}`);
  };

  // (b) During a running simulated task.
  await run('task runs, helper closed directly after the window', 5, async ({ page }) => {
    await startSlowTask(page);
    return closeHiddenWindowWhile('closed', title);
  });
  await run('task runs, helper closed while the window thread is paused', 3, async ({ page }) => {
    await startSlowTask(page);
    return closeHiddenWindowWhile('waiting', title);
  });
  await run('task runs, helper closed before', 3, async ({ page }) => {
    await startSlowTask(page);
    await closeHiddenWindow();
    closeMainWindow(title);
    return true;
  });

  // (a) While storage is blocked.
  await run('text not stored, helper closed before', 3, async ({ page }) => {
    await runTask(page);
    await closeHiddenWindow();
    await holdStorage(page);
    await field(page).fill('belum tersimpan');
    closeMainWindow(title);
    return true;
  });
  await run('text not stored, warned, helper closed after the second close', 4, async (app) => {
    const { page } = app;
    await runTask(page);
    await holdStorage(page);
    await field(page).fill('belum tersimpan');
    closeMainWindow(title);
    await expect(page.getByRole('status')).toHaveText(id('error.storage'), { timeout: 10_000 });
    return closeHiddenWindowWhile('closed', title);
  });
  await run('text not stored, helper closed while the window thread is paused', 3, async (app) => {
    await runTask(app.page);
    await holdStorage(app.page);
    await field(app.page).fill('belum tersimpan');
    return closeHiddenWindowWhile('waiting', title);
  });

  // (a) While a deletion waits for the storage.
  await run('deletion pending, helper closed before', 3, async ({ page }) => {
    await runTask(page);
    await closeHiddenWindow();
    await holdStorage(page);
    await requestDeletion(page);
    closeMainWindow(title);
    return true;
  });
  await run('deletion done 1 s late, helper closed before', 3, async ({ page }) => {
    await runTask(page);
    await closeHiddenWindow();
    await holdStorage(page);
    await requestDeletion(page);
    await releaseAfter(page, 2_500);
    closeMainWindow(title);
    return true;
  });
  await run('deletion pending, warned, helper closed after the second close', 4, async (app) => {
    const { page } = app;
    await runTask(page);
    await holdStorage(page);
    await requestDeletion(page);
    closeMainWindow(title);
    await expect(page.getByRole('status')).toHaveText(id('error.storage'), { timeout: 10_000 });
    return closeHiddenWindowWhile('closed', title);
  });
  await run('deletion pending, helper closed while the window thread is paused', 3, async (app) => {
    await runTask(app.page);
    await holdStorage(app.page);
    await requestDeletion(app.page);
    return closeHiddenWindowWhile('waiting', title);
  });

  await uninstall('/DELETEAPPDATA');
});
