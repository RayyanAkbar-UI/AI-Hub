import type { Browser, BrowserContext, Page } from '@playwright/test';
import { deleteData, expect, openApp, runTask, startTask, status, test } from './support.ts';
import {
  allMessages,
  credits,
  expectDefaults,
  expectEmpty,
  openWithHeldRuns,
  prompt,
  readDatabase,
  switchSignalOff,
  userMessages,
} from './tabs-support.ts';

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
    await expect(allMessages(tab)).toHaveCount(6);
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

/**
 * Tabs that Playwright does not manage. It keeps its own tabs visible, and a visible tab is
 * never frozen. The outbound guard of support.ts does not see these tabs, but the policy of
 * the page still blocks every connection.
 */
const openUnmanagedTabs = async (browser: Browser, url: string) => {
  const session = await browser.newBrowserCDPSession();
  const { browserContextId } = await session.send('Target.createBrowserContext');
  const openTab = async () => {
    const { targetId } = await session.send('Target.createTarget', { url, browserContextId });
    const { sessionId } = await session.send('Target.attachToTarget', { targetId, flatten: false });
    let lastId = 0;
    const waiting = new Map<number, (reply: { result?: unknown; error?: unknown }) => void>();
    session.on('Target.receivedMessageFromTarget', (event) => {
      if (event.sessionId !== sessionId) return;
      const reply = JSON.parse(event.message) as { id?: number; result?: unknown };
      if (reply.id !== undefined) waiting.get(reply.id)?.(reply);
    });
    const send = async (method: string, params: object = {}): Promise<unknown> => {
      lastId += 1;
      const id = lastId;
      const { promise, resolve } = Promise.withResolvers<{ result?: unknown; error?: unknown }>();
      waiting.set(id, resolve);
      const message = JSON.stringify({ id, method, params });
      await session.send('Target.sendMessageToTarget', { sessionId, message });
      const { result, error } = await promise;
      expect(error).toBeUndefined();
      return result;
    };
    const evaluate = async (expression: string): Promise<unknown> => {
      const reply = (await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      })) as { result: { value?: unknown }; exceptionDetails?: unknown };
      expect(reply.exceptionDetails).toBeUndefined();
      return reply.result.value;
    };
    const texts = (selector: string) =>
      evaluate(`[...document.querySelectorAll('${selector}')].map((item) => item.textContent)`);
    const press = (selector: string) => evaluate(`document.querySelector('${selector}').click()`);
    await expect.poll(() => texts('.credits')).toEqual(['1.000 kredit demo']);
    return {
      evaluate,
      texts,
      press,
      setLifecycle: (state: 'frozen' | 'active') => send('Page.setWebLifecycleState', { state }),
      type: async (text: string): Promise<void> => {
        await evaluate(`document.querySelector('textarea').focus()`);
        await send('Input.insertText', { text });
      },
    };
  };
  return {
    openTab,
    close: () => session.send('Target.disposeBrowserContext', { browserContextId }),
  };
};

test('a tab that the browser froze during its task stores and charges nothing after a reset', async ({
  browser,
  baseURL,
}) => {
  const { openTab, close } = await openUnmanagedTabs(browser, `${baseURL}/`);
  try {
    const sleeping = await openTab();
    const other = await openTab();
    await sleeping.evaluate(`
      globalThis.ticks = 0;
      globalThis.frozen = 0;
      setInterval(() => { ticks += 1; }, 10);
      document.addEventListener('freeze', () => { frozen += 1; });
    `);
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

interface Written {
  readonly epoch: string;
  readonly balance: number;
  readonly messages: readonly { readonly id: string; readonly text: string }[];
}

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
        // In the page, so that a click hits whatever the screen shows at that moment.
        await tab.evaluate(
          ([kind, text]) => {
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
              document.querySelector<HTMLButtonElement>('.about button')?.click();
              document.querySelector<HTMLButtonElement>('dialog button:last-of-type')?.click();
            } else if (kind === 'stop') {
              if (button?.type === 'button') button.click();
            } else {
              write();
              if (kind === 'start' && button?.type === 'submit') {
                // After React has shown the text.
                setTimeout(() => button.click(), 0);
              }
            }
          },
          [
            choice < 50 ? 'start' : choice < 65 ? 'stop' : choice < 92 ? 'edit' : 'reset',
            `Langkah ${step}`,
          ] as const,
        );
        await tab.waitForTimeout(below(160));
      }

      for (const tab of tabs) {
        await expect(tab.locator('form button[type=submit]')).toBeVisible();
        await tab.waitForTimeout(200);
      }
      const stored = (await readDatabase(tabs[0] as Page)).state as unknown as {
        epoch: string;
        simulatedCreditBalance: number;
        messages: { id: string; role: string; contentParts: { text: string }[] }[];
      };
      const commits = (
        await Promise.all(
          tabs.map((tab) =>
            tab.evaluate(() => (globalThis as unknown as { written: Written[] }).written),
          ),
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

      const texts = stored.messages.map(({ contentParts }) => contentParts[0]?.text ?? '');
      for (const tab of tabs) {
        await tab.reload();
        await expect(prompt(tab)).toBeVisible();
        await expect(allMessages(tab)).toHaveText(texts);
      }
    });
  }
}
