import AxeBuilder from '@axe-core/playwright';
import type { BrowserContext, Page } from '@playwright/test';
import { deleteData, expect, openApp, runTask, startTask, status, test } from './support.ts';
import {
  allMessages,
  credits,
  expectDefaults,
  expectEmpty,
  expectStoredConversations,
  openWithHeldRuns,
  prompt,
  readDatabase,
  resume,
  sendToBackground,
  setBalance,
  switchSignalOff,
  userMessages,
} from './tabs-support.ts';

/* QA-02. The numbers are the acceptance criteria in planning/P1-REMEDIATION-PLAN.md. */

const DELETED = 'Data demo telah dihapus di tab lain.';
const DELETED_AND_STOPPED = `${DELETED} Tugas yang sedang berjalan telah dihentikan.`;
const DELETED_EN = 'Demo data was deleted in another tab.';
const COMPLETED = /^(?:Simulasi selesai|Simulation complete)/;

const openSecondTab = async (context: BrowserContext): Promise<Page> => {
  const page = await context.newPage();
  await openApp(page);
  return page;
};

const chooseEnglishAndLight = async (page: Page): Promise<void> => {
  await page.getByRole('radio', { name: 'English' }).check();
  await page.getByRole('radio', { name: 'Light' }).check();
};

/** How a tab finds out about a reset in another one. */
const WAYS = ['signal', 'signal off', 'background tab'] as const;

for (const way of WAYS) {
  test.describe(`after a reset elsewhere, ${way}`, () => {
    test.beforeEach(async ({ context }) => {
      if (way !== 'signal') await switchSignalOff(context);
    });

    /** Deletes the data in `page` and makes `other` find out in the way under test. */
    const resetElsewhere = async (page: Page, other: Page): Promise<void> => {
      if (way === 'background tab') await sendToBackground(other);
      await deleteData(page);
      if (way === 'signal off') {
        // Nothing tells this tab, until its own next edit is refused.
        await expect(allMessages(other)).not.toHaveCount(0);
        await prompt(other).press('End');
        await prompt(other).pressSequentially('x');
      }
      if (way === 'background tab') await resume(other);
    };

    test('R2-1, R2-2: old messages and drafts never return', async ({ page, context }) => {
      await openApp(page);
      await runTask(page, 'Pesan yang akan dihapus');
      const other = await openSecondTab(context);
      await prompt(other).fill('Draf yang akan dihapus');
      await resetElsewhere(page, other);
      await expect(status(other)).toHaveText(DELETED);
      await expectEmpty(other);

      await runTask(other, 'Pesan dari tab lain');
      for (const tab of [page, other]) {
        await tab.reload();
        await expect(userMessages(tab)).toHaveText(['Pesan dari tab lain']);
        await expect(allMessages(tab)).toHaveCount(2);
        await expect(prompt(tab)).toHaveValue('');
        await expect(credits(tab)).toHaveText('995 kredit demo');
      }
    });

    for (const english of [true, false]) {
      const look = english ? 'English and light' : 'Bahasa Indonesia and dark';
      test(`R2-19, R2-21: a tab in ${look} shows the new state only`, async ({ page, context }) => {
        await openApp(page);
        const other = await openSecondTab(context);
        if (english) await chooseEnglishAndLight(other);
        await runTask(other, 'Old question');
        await prompt(other).fill('Old draft');
        await prompt(other).focus();
        await other.evaluate(() => {
          const changes: string[] = [];
          Object.assign(globalThis, { changes });
          new MutationObserver((records) => {
            for (const { type, target } of records) {
              if (type === 'attributes') changes.push('lang');
              else if (target.parentElement?.closest('[role=status]') ?? target === statusRegion) {
                changes.push('notice');
              }
            }
          }).observe(document, {
            attributeFilter: ['lang'],
            subtree: true,
            childList: true,
            characterData: true,
          });
          const statusRegion = document.querySelector('[role=status]');
        });

        await resetElsewhere(page, other);
        await expect(status(other)).toHaveText(DELETED);
        await expectDefaults(other);
        await expectEmpty(other);
        await expect(other).toHaveTitle('AI Hub · Demo simulasi');
        await expect(other.locator('body')).not.toContainText(/Old|Simulation complete/);
        await expect(prompt(other)).toBeFocused();
        const changes = await other.evaluate(
          () => (globalThis as unknown as { changes: string[] }).changes,
        );
        expect(changes).toContain('notice');
        if (english) expect(changes[0]).toBe('lang');
        expect((await new AxeBuilder({ page: other }).analyze()).violations).toEqual([]);

        await other.getByRole('radio', { name: 'English' }).check();
        await expect(status(other)).toHaveText(DELETED_EN);
        await expect(other.locator('html')).toHaveAttribute('lang', 'en');
      });
    }

    test('R2-29: a choice made before the reset has no effect after it', async ({
      page,
      context,
    }) => {
      await openApp(page);
      await runTask(page, 'Pesan');
      const other = await openSecondTab(context);
      await chooseEnglishAndLight(other);
      await resetElsewhere(page, other);
      await expect(status(other)).toHaveText(DELETED);
      for (const tab of [page, other]) {
        await expectDefaults(tab);
        await tab.reload();
        await expect(prompt(tab)).toBeVisible();
        await expectDefaults(tab);
      }
    });

    test('R2-22, R2-29: a choice made after the reset is kept', async ({ page, context }) => {
      await openApp(page);
      await runTask(page, 'Pesan');
      const other = await openSecondTab(context);
      await resetElsewhere(page, other);
      await expect(status(other)).toHaveText(DELETED);
      await chooseEnglishAndLight(other);
      if (way === 'background tab') await sendToBackground(other);
      await resume(other);
      await other.reload();
      await expect(prompt(other)).toBeVisible();
      await expect(other.locator('html')).toHaveAttribute('lang', 'en');
      await expect(other.locator('html')).toHaveAttribute('data-theme', 'light');
    });
  });
}

test('R2-22, R2-29: a sleeping tab writes its old choice last, and the new one stays', async ({
  page,
  context,
}) => {
  await switchSignalOff(context);
  await openApp(page);
  const sleeping = await openSecondTab(context);
  await deleteData(page);
  await chooseEnglishAndLight(page);
  // Still in the old state, because nothing told it about the reset.
  await sleeping.getByRole('radio', { name: 'English' }).check();
  await sleeping.getByRole('radio', { name: 'Bahasa Indonesia' }).check();
  await sleeping.getByRole('radio', { name: 'Terang' }).check();
  await sleeping.getByRole('radio', { name: 'Gelap' }).check();
  await sendToBackground(sleeping);
  await resume(sleeping);
  await expect(status(sleeping)).toHaveText(DELETED_EN);
  for (const tab of [page, sleeping]) {
    await tab.reload();
    await expect(prompt(tab)).toBeVisible();
    await expect(tab.locator('html')).toHaveAttribute('lang', 'en');
    await expect(tab.locator('html')).toHaveAttribute('data-theme', 'light');
  }
});

test('R2-22: language and theme are kept independently of each other after a reset', async ({
  page,
}) => {
  await openApp(page);
  await deleteData(page);
  await page.getByRole('radio', { name: 'Terang' }).check();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  await deleteData(page);
  await page.getByRole('radio', { name: 'English' }).check();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('R2-30: a reset that is interrupted right after its commit is complete', async ({
  page,
  context,
}) => {
  await switchSignalOff(context);
  await page.addInitScript(() => {
    // The page never learns that its transaction finished, as if it had been closed there.
    const original = Reflect.get(IDBDatabase.prototype, 'transaction') as (
      ...args: unknown[]
    ) => IDBTransaction;
    Reflect.set(
      IDBDatabase.prototype,
      'transaction',
      function (this: IDBDatabase, ...args: unknown[]) {
        const transaction = original.apply(this, args);
        if ('interrupt' in globalThis && args[1] === 'readwrite') {
          transaction.addEventListener('complete', (event) => {
            event.stopImmediatePropagation();
            Object.assign(globalThis, { interrupted: true });
          });
        }
        return transaction;
      },
    );
  });
  await openApp(page);
  const other = await openSecondTab(context);
  await chooseEnglishAndLight(page);
  await runTask(page, 'Old question');
  await page.evaluate(() => Object.assign(globalThis, { interrupt: true }));
  await page.getByRole('button', { name: 'Delete demo data' }).click();
  await page.getByRole('button', { name: 'Delete data', exact: true }).click();
  await page.waitForFunction(() => 'interrupted' in globalThis);
  // Nothing after the commit has happened in this tab.
  await expect(userMessages(page)).toHaveText(['Old question']);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.close();

  await sendToBackground(other);
  await resume(other);
  await expect(status(other)).toHaveText(DELETED);
  const reopened = await openSecondTab(context);
  for (const tab of [other, reopened]) {
    await expectEmpty(tab);
    await expectDefaults(tab);
  }
});

test('R2-5, R2-14, R2-16: keeps and shows the messages of both tabs, one after another', async ({
  page,
  context,
}) => {
  await openApp(page);
  const other = await openSecondTab(context);
  await prompt(other).fill('Draf di layar');
  await runTask(page, 'Pesan dari tab pertama');
  // Without a reload, and without touching the text on this screen.
  await expect(userMessages(other)).toHaveText(['Pesan dari tab pertama']);
  await expect(allMessages(other)).toHaveCount(2);
  await expect(credits(other)).toHaveText('995 kredit demo');
  await expect(prompt(other)).toHaveValue('Draf di layar');

  await runTask(other, 'Pesan dari tab kedua');
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(userMessages(page)).toHaveText(['Pesan dari tab pertama', 'Pesan dari tab kedua']);
    await expect(allMessages(page)).toHaveCount(4);
    await expect(credits(page)).toHaveText('990 kredit demo');
  }
});

test('R2-5, R2-6, R2-14: keeps the messages of two tasks that run at the same time', async ({
  page,
  context,
}) => {
  const first = await openWithHeldRuns(page);
  const other = await context.newPage();
  const second = await openWithHeldRuns(other);
  await startTask(page, 'Tugas pertama');
  await expect(userMessages(page)).toHaveCount(1);
  await startTask(other, 'Tugas kedua');
  await expect(userMessages(page)).toHaveCount(2);
  await second.finish();
  await expect(status(other)).toHaveText(COMPLETED);
  await expect(allMessages(page).nth(2)).toContainText('contoh jawaban');
  await first.finish();
  await expect(status(page)).toHaveText(COMPLETED);
  await page.reload();
  await expect(allMessages(page)).toHaveText([
    'Tugas pertama',
    /contoh jawaban/,
    'Tugas kedua',
    /contoh jawaban/,
  ]);
  await expect(credits(page)).toHaveText('990 kredit demo');
});

test('R2-7: a run clears only the text it was started with', async ({ page, context }) => {
  const held = await openWithHeldRuns(page);
  const other = await openSecondTab(context);
  await startTask(page, 'Tugas pertama');
  await expect(userMessages(page)).toHaveCount(1);
  await expect(prompt(page)).toHaveValue('');
  await prompt(page).fill('Diketik saat berjalan');
  await prompt(other).fill('Diketik di tab lain');
  await held.finish();
  await expect(status(page)).toHaveText(COMPLETED);
  await expect(prompt(page)).toHaveValue('Diketik saat berjalan');
  await expect(prompt(other)).toHaveValue('Diketik di tab lain');
  // The stored draft is shared, and the last edit wins.
  await page.reload();
  await expect(prompt(page)).toHaveValue('Diketik di tab lain');
});

test('R2-8: closing a tab during a run keeps the question and charges nothing', async ({
  page,
  context,
}) => {
  const held = await openWithHeldRuns(page);
  await startTask(page, 'Tugas yang terputus');
  await expect(userMessages(page)).toHaveCount(1);
  await held.stream(2);
  await expect(allMessages(page).last()).toContainText('contoh jawaban');
  await page.close();
  const next = await openSecondTab(context);
  await expect(allMessages(next)).toHaveText(['Tugas yang terputus']);
  await expect(credits(next)).toHaveText('1.000 kredit demo');

  await runTask(next, 'Tugas yang selesai');
  await next.close();
  const last = await openSecondTab(context);
  await expect(allMessages(last)).toHaveText([
    'Tugas yang terputus',
    'Tugas yang selesai',
    /contoh jawaban/,
  ]);
  await expect(credits(last)).toHaveText('995 kredit demo');
});

for (const signal of ['on', 'off'] as const) {
  test(`R2-9, R2-18, R2-20: a reset elsewhere ends a running task, signal ${signal}`, async ({
    page,
    context,
  }) => {
    if (signal === 'off') await switchSignalOff(context);
    const held = await openWithHeldRuns(page);
    await startTask(page, 'Tugas lama');
    await expect(userMessages(page)).toHaveCount(1);
    await held.stream(2);
    await expect(allMessages(page).last()).toContainText('contoh jawaban');
    const other = await openSecondTab(context);
    await deleteData(other);
    // Without the signal, the refused charge at the end tells this tab.
    if (signal === 'off') await held.stream(3);
    await expect(status(page)).toHaveText(DELETED_AND_STOPPED);
    await expectEmpty(page);
    expect((await readDatabase(page)).state).toMatchObject({
      messages: [],
      simulatedCreditBalance: 1_000,
    });

    // What is left of the old task must not disturb the next one.
    await startTask(page, 'Tugas baru');
    await expect(userMessages(page)).toHaveText(['Tugas baru']);
    await held.stream(1);
    await expect(page.getByRole('button', { name: 'Hentikan' })).toBeVisible();
    await expect(allMessages(page)).toHaveCount(2);
    await held.finish();
    await expect(status(page)).toHaveText(COMPLETED);
    await expect(allMessages(page)).toHaveText(['Tugas baru', /contoh jawaban/]);
    await expect(credits(page)).toHaveText('995 kredit demo');
  });
}

for (const language of ['Bahasa Indonesia', 'English']) {
  test(`R2-15: two tabs compete for the last credits, refusal in ${language}`, async ({
    page,
    context,
  }) => {
    await openApp(page);
    await setBalance(page, 5);
    const winner = await openWithHeldRuns(page);
    const other = await context.newPage();
    const loser = await openWithHeldRuns(other);
    await other.getByRole('radio', { name: language }).check();
    await startTask(page, 'Tugas pertama');
    await startTask(other, 'Tugas kedua');
    // Both questions are stored, maybe in two conversations, and both tabs show both.
    await expect
      .poll(async () => (await readDatabase(page)).state.messages.map(({ role }) => role))
      .toEqual(['user', 'user']);
    await expectStoredConversations(page);
    await expectStoredConversations(other);
    await winner.finish();
    await expect(status(page)).toHaveText(COMPLETED);
    await loser.finish();
    await expect(status(other)).toHaveText(
      language === 'English' ? 'Insufficient credits.' : 'Kredit tidak mencukupi.',
    );
    const { state } = await readDatabase(page);
    expect(state.simulatedCreditBalance).toBe(0);
    expect(state.messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'user']);
  });
}
