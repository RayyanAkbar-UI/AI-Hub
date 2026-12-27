import { createTranslator } from '@ai-hub/i18n';
import type { Page } from '@playwright/test';
import {
  chooseLanguage,
  enter,
  expect,
  expectAccessible,
  newPerson,
  notice,
  redeem,
  signIn,
  signOut,
  startTask,
  test,
  text,
  type Locale,
} from './fixtures.ts';

const LOCALES: readonly Locale[] = ['id', 'en'];

/** Lets a test end the event streams of a page, as a lost connection does. */
const canCutStreams = (page: Page) =>
  page.addInitScript(() => {
    const original = globalThis.fetch.bind(globalThis);
    let cut = new AbortController();
    globalThis.fetch = (input, init) => {
      if (typeof input !== 'string' || !input.endsWith('/events')) return original(input, init);
      const signals = [cut.signal, ...(init?.signal ? [init.signal] : [])];
      return original(input, { ...init, signal: AbortSignal.any(signals) });
    };
    Object.assign(globalThis, {
      cutStreams: () => {
        cut.abort();
        cut = new AbortController();
      },
    });
  });
const cutStream = (page: Page) =>
  page.evaluate(() => (Reflect.get(globalThis, 'cutStreams') as () => void)());

const fact = (page: Page, index: number) => page.locator('.facts dd').nth(index);

test('two people on one browser never see each other', async ({ page, server }) => {
  const first = await enter(page, server);
  await chooseLanguage(page, 'en');
  await startTask(page, 'en', 'Rahasia orang pertama');
  await expect(notice(page)).toHaveText(text.en.completed);
  const address = page.url();
  await signOut(page, 'en');
  // The language on the screen stays, and nothing else.
  await expect(page.locator('body')).not.toContainText('Rahasia');

  await redeem(page, await newPerson(server), 'en');
  await expect(page.locator('.credits')).toHaveText(text.en.balance(100));
  await expect(page.locator('body')).not.toContainText('Rahasia');
  // Not even with the address of the conversation.
  await page.goto(address);
  await page.reload();
  await expect(page.locator('.credits')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Rahasia');
  await signOut(page, 'en');

  await signIn(page, first, 'en');
  await expect(page.locator('.message-user')).toContainText('Rahasia orang pertama');
  await expect(page.locator('.credits')).toHaveText(text.en.balance(95));
});

test('every tab follows the person who is signed in', async ({ page, context, server }) => {
  await enter(page, server);
  const second = await context.newPage();
  await second.goto('/');
  await expect(second.locator('.credits')).toHaveText(text.id.balance(100));
  await startTask(page, 'id', 'Dari tab pertama');
  await expect(notice(page)).toHaveText(text.id.completed);
  await expect(second.locator('.credits')).toHaveText(text.id.balance(95));
  await expect(second.locator('main')).toContainText('Dari tab pertama');

  await signOut(page);
  await expect(second.getByText('Sesi Anda telah berakhir.')).toBeVisible();
  await expect(second.locator('body')).not.toContainText('Dari tab pertama');
});

for (const locale of LOCALES) {
  const t = text[locale];

  test(`tells the credits of every ending (${locale})`, async ({ page, server }) => {
    await enter(page, server, { locale });
    await startTask(page, locale, 'hang');
    await expect(page.locator('.live .message-text')).not.toBeEmpty();
    await page.getByRole('button', { name: t.stop }).click();
    await expect(notice(page)).toHaveText(t.stopped);

    await startTask(page, locale, 'no-usage');
    await expect(notice(page)).toContainText(t.held);
    await page.goto('/#credits');
    await expect(fact(page, 0)).toHaveText(t.balance(95));
    await expect(fact(page, 1)).toHaveText(t.balance(5));
    await expect(page.getByText(locale === 'id' ? 'Masih ditahan' : 'Still held')).toHaveCount(1);

    await page.goto('/#agent');
    await startTask(page, locale, 'stuck');
    await page.getByRole('dialog').getByRole('button', { name: t.approve }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.locator('.stop-bar').getByRole('button', { name: t.stop }).click();
    await expect(notice(page)).toContainText(t.missed);
    // The conversation says it as well, for whoever reads it later.
    await expect(page.locator('.message-assistant')).toContainText(t.missed);
  });

  test(`does not claim that a form was not sent, if it was just being sent (${locale})`, async ({
    page,
    server,
  }) => {
    const unknown = createTranslator(locale)('server.actionUnknown');
    await enter(page, server, { locale });
    await page.goto('/#agent');
    await startTask(page, locale, 'slow-form');
    await page.getByRole('dialog').getByRole('button', { name: t.approve }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.live')).toContainText(
      createTranslator(locale)('stage.submitting_form'),
    );
    await page.reload();
    await page.locator('.stop-bar').getByRole('button', { name: t.stop }).click();
    await expect(notice(page)).toContainText(unknown);
    await expect(notice(page)).not.toContainText(t.missed);
    await expect(page.locator('.message-assistant')).toContainText(unknown);
    await expect(page.locator('.message-assistant')).not.toContainText(t.missed);
  });

  test(`does not call credits held while their end is unknown (${locale})`, async ({
    page,
    server,
  }) => {
    await enter(page, server, { locale });
    // The server learns late that the conversation is gone.
    await page.route('**/cancel', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.continue();
    });
    await startTask(page, locale, 'hang');
    await expect(page.locator('.live .message-text')).not.toBeEmpty();
    // Every text that the notice shows, also for a moment.
    await notice(page).evaluate((element) => {
      const notices: string[] = [];
      Object.assign(globalThis, { notices });
      new MutationObserver(() => notices.push(element.textContent)).observe(element, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    });
    await page.getByRole('button', { name: t.deleteConversation }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: t.deleteConversation }).click();
    await expect(notice(page)).toContainText(t.returned);
    await expect(page.locator('.credits')).toHaveText(t.balance(100));

    // The task completes, but the credits cannot be read.
    // The address is blocked before the page knows that the task has started, because its text is
    // there for a moment only.
    await page.route('**/api/v1/runs', async (route) => {
      const response = await route.fetch();
      await page.route('**/api/v1/credits', (credits) => credits.abort());
      await route.fulfill({ response });
    });
    await startTask(page, locale, 'Halo');
    await expect(notice(page)).toContainText(t.creditsUnknown);
    const notices = await page.evaluate(() => Reflect.get(globalThis, 'notices') as string[]);
    expect(notices.length).toBeGreaterThan(1);
    expect(notices.filter((shown) => shown.includes(t.held))).toEqual([]);
    await page.unroute('**/api/v1/credits');
    await page.goto('/#credits');
    await expect(fact(page, 2)).toHaveText(t.balance(5));
  });

  test(`gives too few credits and a pause their own message (${locale})`, async ({
    page,
    server,
  }) => {
    await enter(page, server, { locale, credits: 4 });
    // The server does not say whose limit it was.
    const refused = createTranslator(locale)('server.limitReached');
    await expect(page.locator('.composer .estimate')).toHaveText(refused);
    await startTask(page, locale, 'Halo');
    await expect(notice(page)).toHaveText(refused);
    await expect(page.getByRole('textbox', { name: t.prompt })).toHaveValue('Halo');

    await server.admin.json('POST', '/admin/beta/pause', { isPaused: true });
    try {
      await page.reload();
      await expect(page.locator('.service-state')).toContainText(t.paused);
    } finally {
      await server.admin.json('POST', '/admin/beta/pause', { isPaused: false });
    }
  });

  test(`goes on after a lost connection (${locale})`, async ({ page, context, server }) => {
    await canCutStreams(page);
    await enter(page, server, { locale });
    const reads: string[] = [];
    page.on('request', (request) => {
      if (request.url().endsWith('/events')) reads.push(request.headers()['last-event-id'] ?? '');
    });
    await page.goto('/#agent');
    await startTask(page, locale, 'Isi formulir');
    await expect(page.getByRole('dialog')).toBeVisible();
    await context.setOffline(true);
    // Ends the open stream. The run waits for a decision and would be stopped by a restart.
    await cutStream(page);
    await expect(page.locator('.service-state')).toContainText(t.lost);
    await context.setOffline(false);
    await expect(page.locator('.service-state')).toBeEmpty();
    await page.getByRole('dialog').getByRole('button', { name: t.approve }).click();
    await expect(notice(page)).toContainText(
      locale === 'id' ? 'Simulasi selesai.' : 'Simulation complete.',
    );
    expect(reads[0]).toBe('0');
    expect(Number(reads.at(-1))).toBeGreaterThan(1);
    await expect(page.locator('.credits')).toHaveText(t.balance(90));
  });

  test(`starts a task once although its answer is lost (${locale})`, async ({ page, server }) => {
    await enter(page, server, { locale });
    let starts = 0;
    await page.route('**/api/v1/runs', async (route) => {
      starts += 1;
      if (starts > 1) return route.continue();
      await route.fetch();
      return route.abort();
    });
    await startTask(page, locale, 'Halo');
    await expect(notice(page)).toHaveText(t.completed);
    expect(starts).toBe(2);
    await expect(page.locator('.credits')).toHaveText(t.balance(95));
    await expect(page.locator('.message-user')).toHaveCount(1);
  });
}

test('shows a running task again after a reload', async ({ page, server }) => {
  await enter(page, server);
  await page.goto('/#agent');
  await startTask(page, 'id', 'Isi formulir');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.reload();
  await page.getByRole('dialog').getByRole('button', { name: text.id.approve }).click();
  await expect(notice(page)).toContainText('Simulasi selesai.');
  await expect(page.locator('.message-user')).toHaveCount(1);
});

test('says after a reload that a task never reached the server', async ({ page, server }) => {
  await enter(page, server);
  await page.route('**/api/v1/runs', (route) => route.abort());
  await startTask(page, 'id', 'Halo');
  await expect(notice(page)).toContainText('Anda dapat mencoba lagi dengan aman');
  await page.unroute('**/api/v1/runs');
  await page.reload();
  await expect(notice(page)).toContainText('Tugas terakhir tidak sampai ke server');
  await expect(page.locator('.credits')).toHaveText(text.id.balance(100));
});

/** Lets a test decide when this browser can delete a database. */
const breakDeletion = (page: Page) =>
  page.addInitScript(() => {
    const original = indexedDB.deleteDatabase.bind(indexedDB);
    IDBFactory.prototype.deleteDatabase = (name) => {
      if (Reflect.get(globalThis, 'isRepaired')) return original(name);
      throw new DOMException('Broken for this test');
    };
  });
/** Blocks one kind of access to the settings whose names begin like this. */
const breakSettings = (page: Page, method: 'setItem' | 'removeItem', prefix: string) =>
  page.addInitScript(
    ([name, start]) => {
      const original = Object.getOwnPropertyDescriptor(Storage.prototype, name)?.value as (
        ...input: string[]
      ) => void;
      Object.assign(Storage.prototype, {
        [name](this: Storage, key: string, ...rest: string[]) {
          if (key.startsWith(start) && !Reflect.get(globalThis, 'isRepaired')) {
            throw new DOMException('Broken for this test', 'QuotaExceededError');
          }
          original.call(this, key, ...rest);
        },
      });
    },
    [method, prefix] as const,
  );
const repairDeletion = (page: Page) =>
  page.evaluate(() => Object.assign(globalThis, { isRepaired: true }));
/** The settings of accounts, without those of the entrance and the notes about deletions. */
const ownSettings = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage).filter((key) => /^ai-hub\.(?!server).*-.*-/.test(key)),
  );
const databases = (page: Page) => page.evaluate(async () => (await indexedDB.databases()).length);

const askForDeletion = async (page: Page, locale: Locale): Promise<void> => {
  const name = text[locale].deleteAccount;
  await page.goto('/#account');
  await page.getByRole('button', { name }).click();
  await page.getByRole('dialog').getByRole('button', { name }).click();
};

for (const locale of LOCALES) {
  const t = text[locale];

  test(`finishes the deletions of two accounts later (${locale})`, async ({ page, server }) => {
    await breakDeletion(page);
    await enter(page, server, { locale });
    await askForDeletion(page, locale);
    await expect(page.getByText(t.deleted)).toBeVisible();
    const retry = page.getByRole('button', { name: t.deleteHere });
    // The button has another name while it works, so the text shows what is left.
    const left = page.getByText(t.leftOver);
    await expect(left).toHaveCount(1);

    // The next person sees it as well, and deletes their own account.
    await redeem(page, await newPerson(server), locale);
    await page.goto('/#account');
    await expect(left).toHaveCount(1);
    await expectAccessible(page, 'account with leftovers');
    await askForDeletion(page, locale);
    await expect(left).toHaveCount(2);
    await page.reload();
    await expect(left).toHaveCount(2);
    await retry.first().click();
    await expect(page.getByText(t.deleteHereFailed)).toBeVisible();
    await expect(left).toHaveCount(2);

    // Both can be finished, and a third account keeps its data.
    await redeem(page, await newPerson(server), locale);
    await startTask(page, locale, 'Halo');
    await expect(notice(page)).toHaveText(t.completed);
    await page.goto('/#account');
    await expect(left).toHaveCount(2);
    await repairDeletion(page);
    await retry.first().click();
    await expect(left).toHaveCount(1);
    await retry.click();
    await expect(left).toHaveCount(0);
    expect(await databases(page)).toBe(1);
    await page.reload();
    await expect(left).toHaveCount(0);
    await page.goto('/#chat');
    await expect(page.locator('main')).toContainText('Halo');
  });

  test(`deletes nothing if the browser cannot note it (${locale})`, async ({ page, server }) => {
    await breakSettings(page, 'setItem', 'ai-hub.server.deletion.');
    const deletions: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'DELETE') deletions.push(request.url());
    });
    await enter(page, server, { locale });
    await startTask(page, locale, 'Halo');
    await expect(notice(page)).toHaveText(t.completed);
    await askForDeletion(page, locale);
    await expect(page.getByText(t.notStorable)).toBeVisible();
    await expectAccessible(page, 'refused deletion');
    expect(deletions).toEqual([]);
    // The account and the conversation are still there, also after a reload.
    await page.reload();
    await expect(page.locator('.credits')).toHaveText(t.balance(95));
    await page.goto('/#chat');
    await expect(page.locator('main')).toContainText('Halo');

    await repairDeletion(page);
    await askForDeletion(page, locale);
    await expect(page.getByText(t.deleted)).toBeVisible();
    expect(await databases(page)).toBe(0);
  });

  test(`deletes the conversations although the settings stay (${locale})`, async ({
    page,
    server,
  }) => {
    await breakSettings(page, 'removeItem', 'ai-hub.locale.');
    await enter(page, server, { locale });
    await chooseLanguage(page, locale === 'id' ? 'en' : 'id');
    await chooseLanguage(page, locale);
    expect(await ownSettings(page)).not.toEqual([]);
    await askForDeletion(page, locale);
    await expect(page.getByText(t.leftOver)).toBeVisible();
    expect(await databases(page)).toBe(0);
    await page.reload();
    await expect(page.getByText(t.leftOver)).toBeVisible();
    expect(await ownSettings(page)).not.toEqual([]);

    await repairDeletion(page);
    await page.getByRole('button', { name: t.deleteHere }).click();
    await expect(page.getByText(t.leftOver)).toHaveCount(0);
    expect(await ownSettings(page)).toEqual([]);
    expect(await databases(page)).toBe(0);
  });

  test(`deletes the settings although the state cannot be read (${locale})`, async ({
    page,
    server,
  }) => {
    await page.addInitScript(() => {
      const original = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, 'get')?.value as (
        key: string,
      ) => IDBRequest;
      Object.assign(IDBObjectStore.prototype, {
        get(this: IDBObjectStore, key: string) {
          if (Reflect.get(globalThis, 'isUnreadable')) {
            throw new DOMException('Broken for this test', 'UnknownError');
          }
          return original.call(this, key);
        },
      });
    });
    await enter(page, server, { locale });
    await chooseLanguage(page, locale === 'id' ? 'en' : 'id');
    await chooseLanguage(page, locale);
    expect(await ownSettings(page)).not.toEqual([]);
    await page.evaluate(() => Object.assign(globalThis, { isUnreadable: true }));
    await askForDeletion(page, locale);
    await expect(page.getByText(t.deleted)).toBeVisible();
    await expect(page.getByText(t.leftOver)).toHaveCount(0);
    expect(await ownSettings(page)).toEqual([]);
    expect(await databases(page)).toBe(0);
  });

  test(`no other tab brings a deleted account back (${locale})`, async ({
    page,
    context,
    server,
  }) => {
    await enter(page, server, { locale });
    const other = await context.newPage();
    await other.goto('/#chat');
    const prompt = other.getByRole('textbox', { name: t.prompt });
    await expect(prompt).toBeVisible();
    // Types without a pause, as long as there is something to type into.
    const stop = new AbortController();
    const typing = (async () => {
      while (!stop.signal.aborted) await prompt.press('a', { timeout: 200 }).catch(() => undefined);
    })();
    await expect(prompt).toHaveValue(/a{3}/);
    await askForDeletion(page, locale);
    await expect(page.getByText(t.deleted)).toBeVisible();
    await expect(page.getByText(t.leftOver)).toHaveCount(0);
    stop.abort();
    await typing;
    await expect(prompt).toHaveCount(0);
    await expect(other.locator('form').first()).toBeVisible();
    expect(await ownSettings(page)).toEqual([]);
    expect(await databases(page)).toBe(0);
  });

  test(`says what is left while a tab that hears nothing shows the account (${locale})`, async ({
    page,
    context,
    server,
  }) => {
    await enter(page, server, { locale });
    const other = await context.newPage();
    await other.addInitScript(() => {
      Object.assign(globalThis, { BroadcastChannel: undefined });
      addEventListener('storage', (event) => event.stopImmediatePropagation());
    });
    await other.goto('/#chat');
    await expect(other.locator('.credits')).toBeVisible();
    await askForDeletion(page, locale);
    await expect(page.getByText(t.leftOver)).toBeVisible({ timeout: 10_000 });
    await expectAccessible(page, 'account that another tab shows');
    // It can still store something, and the note about it stays.
    await chooseLanguage(other, locale === 'id' ? 'en' : 'id');
    expect(await ownSettings(page)).not.toEqual([]);
    await other.close();
    await page.getByRole('button', { name: t.deleteHere }).click();
    await expect(page.getByText(t.leftOver)).toHaveCount(0);
    expect(await ownSettings(page)).toEqual([]);
    expect(await databases(page)).toBe(0);
  });

  test(`starts again after the data was cleared by hand (${locale})`, async ({ page, server }) => {
    await enter(page, server, { locale });
    await startTask(page, locale, 'Halo');
    await expect(notice(page)).toHaveText(t.completed);
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          void indexedDB.databases().then(([database]) => {
            const request = indexedDB.deleteDatabase(database?.name ?? '');
            request.onsuccess = () => resolve();
            request.onerror = () => reject(new Error('Not deleted'));
          });
        }),
    );
    await page.getByRole('textbox', { name: t.prompt }).fill('Lagi');
    await expect(page.locator('main')).not.toContainText('Halo');
    // The account is open again, with a new and empty state that works.
    await startTask(page, locale, 'Baru');
    await expect(notice(page)).toHaveText(t.completed);
    expect(await databases(page)).toBe(1);
  });

  test(`keeps the data here while a deletion is not confirmed (${locale})`, async ({
    page,
    context,
    server,
  }) => {
    const person = await enter(page, server, { locale });
    await startTask(page, locale, 'Halo');
    await expect(notice(page)).toHaveText(t.completed);
    // The first request never arrives, and then the session is over.
    let isFirst = true;
    await page.route('**/api/v1/me/data', async (route) => {
      if (!isFirst) return route.continue();
      isFirst = false;
      await context.clearCookies();
      return route.abort();
    });
    await askForDeletion(page, locale);
    await expect(page.getByText(t.unconfirmed, { exact: true })).toBeVisible();
    await expect(page.getByText(t.deleted)).toHaveCount(0);
    await expect(page.getByText(t.unconfirmedHere)).toBeVisible();
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await expectAccessible(page, 'unconfirmed deletion');

    // It still exists, so nothing is lost.
    await page.reload();
    await expect(page.getByText(t.unconfirmedHere)).toBeVisible();
    await signIn(page, person, locale);
    await page.goto('/#chat');
    await expect(page.locator('main')).toContainText('Halo');
    await page.unroute('**/api/v1/me/data');

    // This time the server deletes the account, but its answer is lost.
    isFirst = true;
    await page.route('**/api/v1/me/data', async (route) => {
      if (!isFirst) return route.continue();
      isFirst = false;
      await route.fetch();
      return route.abort();
    });
    await askForDeletion(page, locale);
    await expect(page.getByText(t.unconfirmed, { exact: true })).toBeVisible();
    expect(await databases(page)).toBe(1);

    // Only the person can delete the last copy, after a question.
    await page.getByRole('button', { name: t.deleteHere }).click();
    const dialog = page.getByRole('dialog');
    await expectAccessible(page, 'question about the last copy');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(await databases(page)).toBe(1);
    await page.getByRole('button', { name: t.deleteHere }).click();
    await dialog.getByRole('button', { name: t.deleteHere }).click();
    await expect(page.getByText(t.deletedHereOnly)).toBeVisible();
    await expect(page.getByText(t.unconfirmedHere)).toHaveCount(0);
    expect(await databases(page)).toBe(0);
  });
}

test('keeps the account when the server refuses its deletion', async ({ page, server }) => {
  await enter(page, server);
  await startTask(page, 'id', 'hang');
  await expect(page.locator('.live .message-text')).not.toBeEmpty();
  await page.goto('/#account');
  await page.getByRole('button', { name: text.id.deleteAccount }).click();
  await page.getByRole('dialog').getByRole('button', { name: text.id.deleteAccount }).click();
  await expect(page.getByText('Masih ada tugas yang berjalan.')).toBeVisible();
  await page.getByRole('button', { name: text.id.stop }).click();
  await expect(notice(page)).toHaveText(text.id.stopped);
});

test('names every field that is not filled in', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: text.id.redeem }).click();
  await expect(page.getByLabel(text.id.invite)).toBeFocused();
  await expect(page.locator('.field-error')).toHaveCount(5);
  await chooseLanguage(page, 'en');
  await expect(page.locator('.field-error').first()).toHaveText(
    'The invite code is not complete. Copy the whole code.',
  );
});
