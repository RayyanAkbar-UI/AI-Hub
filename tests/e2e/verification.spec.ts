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
  switchSignalOff,
  userMessages,
} from './tabs-support.ts';
import { openUnmanagedTabs } from './unmanaged-tabs.ts';

/* P1-R3: independent checks of QA-01 and QA-02 on the commit that contains both fixes. */

const DELETED = 'Data demo telah dihapus di tab lain.';
const COMPLETED = /^(?:Simulasi selesai|Simulation complete)/;

const openTabs = async (context: BrowserContext, count: number): Promise<Page[]> => {
  const pages = await Promise.all(Array.from({ length: count }, () => context.newPage()));
  await Promise.all(pages.map(openApp));
  return pages;
};

test('three tabs that run at the same time keep every message and charge', async ({ context }) => {
  const tabs = await openTabs(context, 3);
  await Promise.all(tabs.map((tab, index) => startTask(tab, `Tugas ${index}`)));
  for (const tab of tabs) await expect(status(tab)).toHaveText(COMPLETED);
  for (const tab of tabs) {
    await expectStoredConversations(tab);
    await expect(credits(tab)).toHaveText('985 kredit demo');
  }
  const { state } = await readDatabase(tabs[0] as Page);
  expect(state.messages.map(({ role }) => role)).toEqual(
    Array.from({ length: 3 }, () => ['user', 'assistant']).flat(),
  );
});

for (const signal of ['on', 'off'] as const) {
  test(`resets in two tabs at once leave one empty state while a third tab runs, signal ${signal}`, async ({
    page,
    context,
  }) => {
    if (signal === 'off') await switchSignalOff(context);
    const held = await openWithHeldRuns(page);
    const [first, second] = (await openTabs(context, 2)) as [Page, Page];
    await runTask(first, 'Pesan lama');
    await startTask(page, 'Tugas lama');
    await expect(userMessages(page).last()).toHaveText('Tugas lama');
    await held.stream(2);

    const confirm = (tab: Page) => tab.getByRole('button', { name: 'Hapus data', exact: true });
    for (const tab of [first, second]) {
      await tab.getByRole('button', { name: 'Hapus data demo' }).click();
      await expect(confirm(tab)).toBeVisible();
    }
    await Promise.all([confirm(first).click(), confirm(second).click()]);
    for (const tab of [first, second]) await expect(status(tab)).toContainText('telah dihapus');

    await held.finish();
    await expect(status(page)).toHaveText(new RegExp(`^${DELETED}`));
    await expectEmpty(page);
    const { state } = await readDatabase(page);
    expect(state).toMatchObject({ messages: [], simulatedCreditBalance: 1_000 });
    // The tab whose reset came first follows the second one on its next action at the latest.
    for (const tab of [first, second]) {
      await tab.reload();
      await expect(prompt(tab)).toBeVisible();
      await expectEmpty(tab);
    }
    expect((await readDatabase(page)).state).toEqual(state);
  });
}

test('a reset while the license text is open shows on the way back, also offline', async ({
  page,
  context,
}) => {
  await openApp(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.getByRole('radio', { name: 'English' }).check();
  await page.getByRole('radio', { name: 'Light' }).check();
  await runTask(page, 'Old question');
  await prompt(page).fill('Old draft');
  const [other] = (await openTabs(context, 1)) as [Page];
  await expect(userMessages(other)).toHaveText(['Old question']);

  await context.setOffline(true);
  await page.getByRole('link', { name: 'Third-party licenses' }).click();
  await expect(page).toHaveURL(/\/third-party-notices\.txt$/);
  await expect(page.locator('body')).toContainText('Permission is hereby granted');
  // The other tab uses the same language, because it opened after the choice.
  await other.getByRole('radio', { name: 'Bahasa Indonesia' }).check();
  await deleteData(other);

  await page.goBack();
  await expect(prompt(page)).toBeVisible();
  await expectEmpty(page);
  await expectDefaults(page);
  await expect(page.locator('body')).not.toContainText('Old');
  await runTask(page, 'Pesan baru');
  await expect(credits(other)).toHaveText('995 kredit demo');
});

test('a tab that the browser froze during its task stores and charges nothing after a reset', async ({
  browser,
  baseURL,
  outbound,
}) => {
  const { openTab, close } = await openUnmanagedTabs(browser, outbound);
  try {
    const sleeping = await openTab(`${baseURL}/`);
    const other = await openTab(`${baseURL}/`);
    for (const tab of [sleeping, other]) {
      await expect.poll(() => tab.texts('.credits')).toEqual(['1.000 kredit demo']);
    }
    await sleeping.evaluate(`
      globalThis.ticks = 0;
      globalThis.frozen = 0;
      setInterval(() => { ticks += 1; }, 10);
      document.addEventListener('freeze', () => { frozen += 1; });
    `);
    // A start before the cost is on the screen only shows the cost and asks for a second press.
    await expect
      .poll(() => sleeping.texts('.composer .estimate'))
      .toEqual([expect.stringMatching(/\d/)]);
    await sleeping.type('Tugas beku');
    await sleeping.press('form button[type=submit]');
    await expect.poll(() => sleeping.texts('.message-user .message-text')).toEqual(['Tugas beku']);
    await sleeping.setLifecycle('frozen');
    expect(await sleeping.evaluate('frozen')).toBe(1);
    const ticks = await sleeping.evaluate('ticks');

    await expect.poll(() => other.texts('.message-text')).toEqual(['Tugas beku']);
    await other.press('.about button');
    await other.press('dialog button:last-of-type');
    await expect.poll(() => other.texts('[role=status]')).toEqual(['Data demo telah dihapus.']);
    // Longer than the whole task takes in a tab that is awake.
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(await sleeping.evaluate('ticks'), 'no timer ran while frozen').toBe(ticks);
    expect(await sleeping.texts('.message-user .message-text')).toEqual(['Tugas beku']);

    await sleeping.setLifecycle('active');
    await expect
      .poll(() => sleeping.texts('[role=status]'))
      .toEqual([`${DELETED} Tugas yang sedang berjalan telah dihentikan.`]);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    for (const tab of [sleeping, other]) {
      expect(await tab.texts('.message-text')).toEqual([]);
      expect(await tab.texts('.credits')).toEqual(['1.000 kredit demo']);
    }
  } finally {
    await close();
  }
});

test('the outbound guard also refuses and records requests and sockets of unmanaged tabs', async ({
  browser,
  outbound,
}) => {
  const { openTab, close } = await openUnmanagedTabs(browser, outbound);
  try {
    // A blank page has neither the app's policy nor its script guard.
    const tab = await openTab('about:blank');
    const results = await tab.evaluate(`(async () => {
      const request = (url) =>
        fetch(url, { mode: 'no-cors' }).then(() => 'allowed', () => 'refused');
      const socket = await new Promise((resolve) => {
        const connection = new WebSocket('wss://socket.invalid/v1');
        connection.addEventListener('open', () => resolve('allowed'));
        connection.addEventListener('error', () => resolve('refused'));
      });
      return [await request('https://provider.invalid/v1'), await request('http://plain.invalid/v1'), socket];
    })()`);
    expect(results).toEqual(['refused', 'refused', 'refused']);
  } finally {
    await close();
  }
  // Emptied here, because anything left would rightly fail this test too.
  expect(new Set(outbound.splice(0))).toEqual(
    new Set(['provider.invalid', 'plain.invalid', 'socket.invalid']),
  );
});

interface Written {
  readonly epoch: string;
  readonly balance: number;
  readonly messages: readonly { readonly id: string; readonly text: string }[];
}

/** The composer has one button for both actions. Its text says whether this tab runs a task. */
const START = 'Jalankan tugas';
const STOP = 'Hentikan';

/** What the test keeps in each page about its own actions. */
interface OwnActions {
  written: Written[];
  clicksOnTheirWay?: number;
}

/**
 * The start button is there, no click of this test is on its way, and every edit and deletion is
 * stored.
 */
const isQuiet = (tab: Page): Promise<boolean> =>
  tab.evaluate((start) => {
    const page = globalThis as unknown as OwnActions;
    return (
      document.querySelector('form button[type=submit]')?.textContent === start &&
      !document.documentElement.hasAttribute('data-unsaved') &&
      !page.clicksOnTheirWay
    );
  }, START);

/** All tabs at the same moment, because a task in one of them still writes. */
const expectAllQuiet = (tabs: readonly Page[]): Promise<void> =>
  expect
    .poll(async () => (await Promise.all(tabs.map(isQuiet))).every(Boolean), {
      message: 'every tab has finished',
      timeout: 20_000,
    })
    .toBe(true);

const countCommits = (tabs: readonly Page[]): Promise<number[]> =>
  Promise.all(
    tabs.map((tab) => tab.evaluate(() => (globalThis as unknown as OwnActions).written.length)),
  );

/**
 * How many writes each tab commits while this waits. It counts them where they happen, so it also
 * sees a write that another one undoes. It says nothing about a write after the wait.
 */
const commitsDuring = async (tabs: readonly Page[], milliseconds: number): Promise<number[]> => {
  const before = await countCommits(tabs);
  await (tabs[0] as Page).waitForTimeout(milliseconds);
  return (await countCommits(tabs)).map((count, index) => count - (before[index] ?? 0));
};

/** Keeps a copy of every state that this tab has committed. */
const recordCommits = async (context: BrowserContext): Promise<void> => {
  await context.addInitScript(() => {
    const written: Written[] = [];
    Object.assign(globalThis, { written });
    const put = Reflect.get(IDBObjectStore.prototype, 'put') as (
      ...args: unknown[]
    ) => IDBRequest<IDBValidKey>;
    const recordingPut = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      const state = value as {
        epoch: string;
        simulatedCreditBalance: number;
        draft: { text: string };
        messages: { id: string; contentParts: { text: string }[] }[];
      };
      this.transaction.addEventListener('complete', () => {
        written.push({
          epoch: state.epoch,
          balance: state.simulatedCreditBalance,
          messages: state.messages.map(({ id, contentParts }) => ({
            id,
            text: contentParts[0]?.text ?? '',
          })),
        });
      });
      return put.call(this, value, key);
    };
    Reflect.set(IDBObjectStore.prototype, 'put', recordingPut);
  });
};

test('the end of the random test notices a running task, a missing button and a late write', async ({
  page,
  context,
}) => {
  await recordCommits(context);
  const held = await openWithHeldRuns(page);
  const [other] = (await openTabs(context, 1)) as [Page];
  const tabs = [page, other];
  await expectAllQuiet(tabs);

  await page.getByRole('textbox').fill('Tugas yang berjalan');
  await expect(page.locator('.estimate')).toContainText('5 kredit demo');
  await page.getByRole('textbox').press('Enter');
  await held.stream(1);
  await expect(page.getByRole('button', { name: STOP, exact: true })).toBeVisible();
  expect(await isQuiet(page), 'a task runs').toBe(false);
  await held.finish();
  await expectAllQuiet(tabs);

  await other.goto('/#settings');
  await expect(other.locator('form button[type=submit]')).toHaveCount(0);
  expect(await isQuiet(other), 'the button is missing').toBe(false);
  await other.goto('/#chat/new');
  await expectAllQuiet(tabs);

  // Undone at once, so that the stored text is the same before and after.
  await other.evaluate(() => {
    const field = document.querySelector('textarea') as HTMLTextAreaElement;
    const value = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    ) as PropertyDescriptor;
    const write = (text: string) => {
      value.set?.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const before = field.value;
    setTimeout(() => write('Terlambat'), 100);
    setTimeout(() => write(before), 250);
  });
  const [none, late] = await commitsDuring(tabs, 500);
  expect(none).toBe(0);
  expect(late, 'late writes').toBeGreaterThan(0);
});

for (const signal of ['on', 'off'] as const) {
  for (const seed of [1, 2, 3]) {
    test(`random use of three tabs keeps messages and charges right, signal ${signal}, seed ${seed}`, async ({
      context,
    }) => {
      if (signal === 'off') await switchSignalOff(context);
      await recordCommits(context);
      const tabs = await openTabs(context, 3);
      let state = seed * 7_919;
      const below = (limit: number): number => {
        state = (Math.imul(state, 48_271) >>> 0) % 2_147_483_647;
        return state % limit;
      };

      for (let step = 1; step <= 45; step += 1) {
        const tab = tabs[below(tabs.length)] as Page;
        const choice = below(100);
        // Deleting is locked while this tab runs a task. On a slow machine every reset would
        // meet a locked button and do nothing. Tasks of the other tabs may still run.
        if (choice >= 92) {
          const button = tab.locator('.about button').first();
          await expect(button, 'this tab can delete the data').toBeEnabled({ timeout: 10_000 });
        }
        // In the page, so that a click hits whatever the screen shows at that moment.
        await tab.evaluate(
          ([kind, text, stop]) => {
            const page = globalThis as unknown as OwnActions;
            const field = document.querySelector('textarea');
            const button = document.querySelector<HTMLButtonElement>('form button:last-of-type');
            if (!field) return;
            const write = () => {
              const descriptor = Object.getOwnPropertyDescriptor(
                HTMLTextAreaElement.prototype,
                'value',
              ) as PropertyDescriptor;
              descriptor.set?.call(field, text);
              field.dispatchEvent(new Event('input', { bubbles: true }));
            };
            if (kind === 'reset') {
              const open = document.querySelector<HTMLButtonElement>('.about button');
              if (!open || open.disabled) return;
              open.click();
              document.querySelector<HTMLButtonElement>('dialog button:last-of-type')?.click();
            } else if (kind === 'stop') {
              if (button?.textContent === stop) button.click();
            } else {
              write();
              if (kind === 'start' && button?.type === 'submit') {
                // After React has shown the text.
                page.clicksOnTheirWay = (page.clicksOnTheirWay ?? 0) + 1;
                setTimeout(() => {
                  page.clicksOnTheirWay = (page.clicksOnTheirWay ?? 1) - 1;
                  button.click();
                }, 0);
              }
            }
          },
          [
            choice < 50 ? 'start' : choice < 65 ? 'stop' : choice < 92 ? 'edit' : 'reset',
            `Langkah ${step}`,
            STOP,
          ] as const,
        );
        await tab.waitForTimeout(below(160));
      }

      await expectAllQuiet(tabs);
      expect(await commitsDuring(tabs, 500), 'a tab that shows no task writes nothing').toEqual([
        0, 0, 0,
      ]);
      const stored = (await readDatabase(tabs[0] as Page)).state as unknown as {
        epoch: string;
        simulatedCreditBalance: number;
        messages: { id: string; role: string; contentParts: { text: string }[] }[];
      };
      const commits = (
        await Promise.all(
          tabs.map((tab) => tab.evaluate(() => (globalThis as unknown as OwnActions).written)),
        )
      ).flat();
      expect(
        new Set(commits.map(({ epoch }) => epoch)).size,
        'some reset happened',
      ).toBeGreaterThan(1);

      const inFinalEpoch = new Set<string>();
      const inOlderEpochs = new Set<string>();
      for (const { epoch, messages } of commits) {
        const target = epoch === stored.epoch ? inFinalEpoch : inOlderEpochs;
        for (const { id } of messages) target.add(id);
      }
      const ids = stored.messages.map(({ id }) => id);
      expect(new Set(ids), 'every message since the last reset, and no other').toEqual(
        inFinalEpoch,
      );
      expect(ids.filter((id) => inOlderEpochs.has(id))).toEqual([]);
      const answers = stored.messages.filter(
        ({ role, contentParts }) =>
          role === 'assistant' && contentParts[0]?.text.endsWith('yang Anda butuhkan.'),
      );
      expect(stored.simulatedCreditBalance).toBe(1_000 - 5 * answers.length);

      for (const tab of tabs) {
        // With the signal, every tab is up to date before the reload as well.
        if (signal === 'on') await expectStoredConversations(tab);
        await tab.reload();
        await expect(prompt(tab)).toBeVisible();
        await expectStoredConversations(tab);
      }
    });
  }
}

test('two tabs that continue one conversation at once keep both questions as versions', async ({
  context,
}) => {
  // Without the signal, no tab learns in time what the other one asks.
  await switchSignalOff(context);
  const first = await context.newPage();
  await openApp(first);
  await runTask(first, 'Pertanyaan bersama');
  const second = await context.newPage();
  await openApp(second);
  await second.locator('.rail .conversation-list a').click();
  await expect(allMessages(second)).toHaveCount(2);
  const asked = [
    [first, 'Lanjutan pertama'],
    [second, 'Lanjutan kedua'],
  ] as const;
  for (const [tab, text] of asked) {
    await prompt(tab).fill(text);
    await expect(tab.locator('.composer .estimate')).toContainText(/\d/);
  }
  for (const [tab] of asked) await prompt(tab).press('Enter');
  for (const tab of [first, second]) await expect(status(tab)).toHaveText(COMPLETED);

  for (const tab of [first, second]) {
    await tab.reload();
    await expect(prompt(tab)).toBeVisible();
    const { state } = await readDatabase(tab);
    expect(state.messages).toHaveLength(6);
    expect(state.conversations).toHaveLength(1);
    await tab.locator('.rail .conversation-list a').click();
    await expect(tab.getByRole('group', { name: 'Versi pertanyaan' })).toContainText('dari 2');
    await expectStoredConversations(tab);
    await expect(credits(tab)).toHaveText('985 kredit demo');
  }
});

/* QA-07 for answers with several parts. A single answer is covered in the web demo's own tests. */
const STOPPED = {
  id: {
    language: 'Bahasa Indonesia',
    compare: 'Berdampingan (AI Arena)',
    council: 'Jawaban bersama (AI Council)',
    stop: 'Hentikan',
    mark: 'Dihentikan, belum lengkap',
    credits: '1.000 kredit demo',
  },
  en: {
    language: 'English',
    compare: 'Side by side (AI Arena)',
    council: 'Joint answer (AI Council)',
    stop: 'Stop',
    mark: 'Stopped, not complete',
    credits: '1,000 demo credits',
  },
} as const;
for (const locale of ['id', 'en'] as const) {
  for (const kind of ['compare', 'council'] as const) {
    test(`a stopped ${kind} is marked and free, also after a reload, in ${locale}`, async ({
      page,
    }) => {
      const words = STOPPED[locale];
      const held = await openWithHeldRuns(page);
      await page.getByRole('radio', { name: words.language }).first().check();
      await page.getByRole('radio', { name: words[kind] }).check();
      await page.getByRole('textbox').fill('Halo');
      await expect(page.locator('.estimate')).toContainText(/\d/);
      await page.getByRole('textbox').press('Enter');
      await held.stream(2);
      await page.getByRole('button', { name: words.stop, exact: true }).click();
      await expect(page.locator('.message-assistant').first()).toContainText(words.mark);
      await page.reload();
      await expect(page.locator('.message-assistant').first()).toContainText(words.mark);
      await expect(credits(page)).toHaveText(words.credits);
    });
  }
}
