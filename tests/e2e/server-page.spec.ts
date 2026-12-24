import type { Page } from '@playwright/test';
import {
  chooseLanguage,
  enter,
  expect,
  newPerson,
  notice,
  redeem,
  signOut,
  startTask,
  test,
  text,
  type Locale,
} from '../../apps/web-demo/e2e-server/fixtures.ts';
import { auditLedger, openAsOwner } from '../integration/ledger-audit.ts';

/** Checks of the page for the local server by the QA role (P2-04). */
const LOCALES: readonly Locale[] = ['id', 'en'];

/** The confirmation is always in Indonesian, because a reset brings the first language back. */
const resetText = {
  id: { action: 'Hapus data di peramban ini', confirm: 'Hapus data' },
  en: { action: 'Delete data in this browser', confirm: 'Delete data' },
} as const;

const storageText = {
  id: { blocked: 'AI Hub tidak dapat membuka penyimpanan', reload: 'Muat ulang' },
  en: { blocked: 'AI Hub cannot open its storage', reload: 'Reload' },
} as const;

const numberIn = (shown: string | null): number => Number(/\d+/.exec(shown ?? '')?.[0] ?? NaN);

/** Settings that belong to an account. Those of the entrance and the notes are left out. */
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

  test(`the numbers on the page are those of the ledger (${locale})`, async ({ page, server }) => {
    test.setTimeout(90_000);
    const owner = openAsOwner(server.cluster.ownerUrl);
    try {
      const person = await enter(page, server, { locale, credits: 60 });
      const { rows } = await owner.query<{ id: string }>(
        'SELECT id FROM auth."user" WHERE email = $1',
        [person.email],
      );
      const id = rows[0]?.id ?? '';
      const estimated: number[] = [];
      const run = async (view: string, prompt: string, end: () => Promise<void>) => {
        await page.goto(`/#${view}`);
        await page.getByRole('textbox', { name: t.prompt }).fill(prompt);
        const estimate = page.locator('.composer .estimate');
        await expect(estimate).toHaveText(/\d/);
        estimated.push(numberIn(await estimate.textContent()));
        await page.getByRole('button', { name: t.run }).click();
        await end();
      };
      const compare = async (): Promise<void> => {
        const audit = await auditLedger(owner);
        expect(audit.problems).toEqual([]);
        const { granted = 0, reserved = 0, settled = 0 } = audit.people.get(id) ?? {};
        const available = granted - reserved - settled;
        await expect(page.locator('.credits')).toHaveText(t.balance(available));
        await page.goto('/#credits');
        await expect(page.locator('.facts dd')).toHaveText(
          [available, reserved, settled, granted].map((credits) => t.balance(credits)),
        );
        // Every entry of this person, the newest first, with its amount.
        const { rows: entries } = await owner.query<{ amount: number }>(
          'SELECT amount FROM ledger_entries WHERE owner_id = $1 ORDER BY position DESC',
          [id],
        );
        await expect(page.locator('.amount')).toHaveText(
          entries.map(({ amount }) => t.balance(amount)),
        );
      };

      await run('chat', 'Halo', async () => {
        await expect(notice(page)).toHaveText(t.completed);
      });
      await compare();
      await run('chat', 'hang', async () => {
        await expect(page.locator('.live .message-text')).not.toBeEmpty();
        // Reserved, while it runs.
        await expect(page.locator('.credits')).toHaveText(t.balance(50));
        await page.getByRole('button', { name: t.stop }).click();
        await expect(notice(page)).toHaveText(t.stopped);
      });
      await compare();
      await run('chat', 'no-usage', async () => {
        await expect(notice(page)).toContainText(t.held);
      });
      await compare();
      await run('agent', 'Isi formulir', async () => {
        await page.getByRole('dialog').getByRole('button', { name: t.deny }).click();
        await expect(notice(page)).toContainText(/\d+ /);
        await expect(page.getByRole('button', { name: t.stop })).toHaveCount(0);
      });
      await compare();

      // What was announced before each task is what was reserved for it.
      const { rows: reservations } = await owner.query<{ amount: number }>(
        'SELECT amount FROM reservations WHERE owner_id = $1 ORDER BY created_at',
        [id],
      );
      expect(reservations.map(({ amount }) => amount)).toEqual(estimated);
    } finally {
      await owner.end();
    }
  });

  test(`nothing of the first person is in the page, address or export of the second (${locale})`, async ({
    page,
    context,
    server,
  }) => {
    const plantedText = 'Rahasia-orang-pertama-7741';
    const first = await enter(page, server, { locale });
    await startTask(page, locale, plantedText);
    await expect(notice(page)).toHaveText(t.completed);
    const address = new URL(page.url()).hash;
    const other = await context.newPage();
    await other.goto(`/${address}`);
    await expect(other.locator('main')).toContainText(plantedText);
    await signOut(page, locale);

    const shown: string[] = [];
    const look = async (where: Page): Promise<void> => {
      // The text, every name for a screen reader, the title and the address.
      shown.push(await where.content(), await where.title(), where.url());
    };
    // The box for a task is a form too, so the button of the entrance is what counts.
    await expect(other.getByRole('button', { name: t.redeem })).toBeVisible();
    await look(other);
    await look(page);
    await redeem(page, await newPerson(server), locale);
    await expect(other.locator('.credits')).toBeVisible();
    for (const view of ['chat', 'projects', 'conversations', 'credits', 'account', 'settings']) {
      await page.goto(`/#${view}`);
      await expect(page.locator('h1')).toBeVisible();
      await look(page);
      await look(other);
    }
    await page.goto('/#account');
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: t.exportData }).click();
    const stream = await (await downloading).createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    // As one text, because a word can lie across two chunks.
    const file = Buffer.concat(chunks).toString('utf8');
    expect(JSON.parse(file)).toBeTruthy();
    shown.push(file);
    for (const content of shown) {
      expect(content).not.toContain(plantedText);
      expect(content).not.toContain(first.email);
      expect(content).not.toContain(address.slice(1));
    }
  });

  /** QA-C3-04: nothing may stay behind unless the page says so. */
  const expectNothingUnsaid = async (page: Page): Promise<void> => {
    await expect(page.getByText(t.deleted)).toBeVisible();
    const left = { settings: await ownSettings(page), databases: await databases(page) };
    if ((await page.getByText(t.leftOver).count()) === 0) {
      expect(left).toEqual({ settings: [], databases: 0 });
    }
  };

  test(`a deletion leaves nothing unsaid if the stored state cannot be read (${locale})`, async ({
    page,
    server,
  }) => {
    await page.addInitScript(() => {
      const original = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, 'get')?.value as (
        key: string,
      ) => IDBRequest;
      IDBObjectStore.prototype.get = function (key) {
        if (Reflect.get(globalThis, 'isUnreadable')) {
          throw new DOMException('Broken for this test', 'UnknownError');
        }
        return original.call(this, key as string);
      };
    });
    await enter(page, server, { locale });
    await chooseLanguage(page, locale === 'id' ? 'en' : 'id');
    await chooseLanguage(page, locale);
    expect(await ownSettings(page)).not.toEqual([]);
    await page.goto('/#account');
    await page.evaluate(() => Object.assign(globalThis, { isUnreadable: true }));
    await askForDeletion(page, locale);
    await expectNothingUnsaid(page);
  });

  test(`a deletion leaves nothing unsaid if another tab resets the state (${locale})`, async ({
    page,
    context,
    server,
  }) => {
    // The database is deleted a little later than usual, as on a busy computer.
    await page.addInitScript(() => {
      const original = Object.getOwnPropertyDescriptor(IDBFactory.prototype, 'deleteDatabase')
        ?.value as (name: string) => IDBOpenDBRequest;
      IDBFactory.prototype.deleteDatabase = function (name) {
        // After the first one, every deletion goes on at once.
        if (Reflect.has(globalThis, 'hasGoneOn')) return original.call(this, name);
        const late: Partial<Pick<IDBOpenDBRequest, 'onsuccess' | 'onerror'>> = {};
        Object.assign(globalThis, {
          goOn: () => {
            Object.assign(globalThis, { hasGoneOn: true });
            const request = original.call(this, name);
            request.onsuccess = (event) => {
              late.onsuccess?.call(request, event);
            };
            request.onerror = (event) => {
              late.onerror?.call(request, event);
            };
          },
        });
        return late as IDBOpenDBRequest;
      };
    });
    await enter(page, server, { locale });
    const other = await context.newPage();
    await other.goto('/#settings');
    await expect(other.locator('.credits')).toBeVisible();
    await askForDeletion(page, locale);
    await expect.poll(() => page.evaluate(() => Reflect.has(globalThis, 'goOn'))).toBe(true);
    // Either the other tab has closed the account by now, or somebody can still reset it there.
    const reset = other.getByRole('button', { name: resetText[locale].action });
    await other.waitForTimeout(500);
    if (await reset.isVisible()) {
      await reset.click();
      await other
        .getByRole('dialog')
        .getByRole('button', { name: resetText[locale].confirm, exact: true })
        .click();
      await expect(notice(other)).toContainText('Data di peramban ini telah dihapus.');
      await chooseLanguage(other, 'en');
      await expect.poll(() => ownSettings(other)).not.toEqual([]);
    }
    await page.evaluate(() => (Reflect.get(globalThis, 'goOn') as () => void)());
    await expectNothingUnsaid(page);
  });

  test(`another open tab cannot bring back a deleted account (${locale})`, async ({
    page,
    context,
    server,
  }) => {
    // The database is gone at once, but this tab hears of it a little later.
    await page.addInitScript(() => {
      const original = Object.getOwnPropertyDescriptor(IDBFactory.prototype, 'deleteDatabase')
        ?.value as (name: string) => IDBOpenDBRequest;
      IDBFactory.prototype.deleteDatabase = function (name) {
        // After the first one, every deletion goes on at once.
        if (Reflect.has(globalThis, 'hasGoneOn')) return original.call(this, name);
        const late: Partial<Pick<IDBOpenDBRequest, 'onsuccess' | 'onerror'>> = {};
        const request = original.call(this, name);
        request.onsuccess = (event) => {
          Object.assign(globalThis, {
            goOn: () => {
              Object.assign(globalThis, { hasGoneOn: true });
              late.onsuccess?.call(request, event);
            },
          });
        };
        return late as IDBOpenDBRequest;
      };
    });
    await enter(page, server, { locale });
    const other = await context.newPage();
    await other.goto('/#chat');
    await expect(other.locator('.credits')).toBeVisible();
    await askForDeletion(page, locale);
    await expect.poll(() => page.evaluate(() => Reflect.has(globalThis, 'goOn'))).toBe(true);
    const prompt = other.getByRole('textbox', { name: t.prompt });
    if (await prompt.isVisible()) {
      await prompt.fill('Ditulis-setelah-dihapus');
      await other
        .getByRole('button', { name: t.run })
        .click({ timeout: 2_000 })
        .catch(() => null);
      await other.waitForTimeout(1_000);
    }
    await page.evaluate(() => (Reflect.get(globalThis, 'goOn') as () => void)());
    // The entrance has a language of its own.
    await expect(
      other.getByRole('button', { name: new RegExp(`${text.id.redeem}|${text.en.redeem}`) }),
    ).toBeVisible();
    await expectNothingUnsaid(page);
  });

  test(`a tab that does not answer is never passed over (${locale})`, async ({
    page,
    context,
    server,
  }) => {
    test.setTimeout(60_000);
    await enter(page, server, { locale });
    const other = await context.newPage();
    await other.goto('/#chat');
    await expect(other.locator('.credits')).toBeVisible();
    await other.getByRole('textbox', { name: t.prompt }).fill('Ditulis-sebelum-dihapus');
    await page.goto('/#account');
    // Stopped as by a debugger: it holds what it has and hears nothing.
    const debug = await context.newCDPSession(other);
    await debug.send('Debugger.enable');
    const isPaused = new Promise((resolve) => debug.once('Debugger.paused', resolve));
    await debug.send('Debugger.pause');
    void other.evaluate(() => 0).catch(() => undefined);
    await isPaused;

    await askForDeletion(page, locale);
    await expect(page.getByText(t.leftOver)).toBeVisible({ timeout: 20_000 });
    expect(await databases(page)).toBe(1);

    // Once it answers, the next try deletes the rest.
    await debug.send('Debugger.disable');
    await expect(other.getByRole('textbox', { name: t.prompt })).toHaveCount(0);
    await page.reload();
    await expect(page.getByText(t.leftOver)).toHaveCount(0);
    await expect.poll(() => databases(page)).toBe(0);
    expect(await ownSettings(page)).toEqual([]);
  });

  test(`storage that works too late takes no text and works after a reload (${locale})`, async ({
    page,
    server,
  }) => {
    const { blocked, reload } = storageText[locale];
    await page.addInitScript(() => {
      const original = Object.getOwnPropertyDescriptor(IDBFactory.prototype, 'open')?.value as (
        name: string,
        version?: number,
      ) => IDBOpenDBRequest;
      IDBFactory.prototype.open = function (name, version) {
        if (sessionStorage.getItem('isBroken')) {
          throw new DOMException('Broken for this test', 'UnknownError');
        }
        return original.call(this, name, version);
      };
    });
    // Signed in first, then opened again without a database and with a storage that fails.
    await enter(page, server, { locale });
    await page.goto('/#settings');
    await page.getByRole('button', { name: resetText[locale].action }).waitFor();
    await page.evaluate(async () => {
      sessionStorage.setItem('isBroken', 'yes');
      const all = await indexedDB.databases();
      for (const { name } of all) if (name) indexedDB.deleteDatabase(name);
    });
    await page.reload();
    await expect(page.getByRole('heading', { name: blocked })).toBeVisible();

    // The storage works again, but only the opening of a workspace may create the database.
    await page.evaluate(() => sessionStorage.removeItem('isBroken'));
    await page.goto('/#conversations');
    await page.goto('/#chat');
    await expect(page.getByRole('heading', { name: blocked })).toBeVisible();
    // Nobody can type a text that would be lost.
    await expect(page.getByRole('textbox')).toHaveCount(0);

    await page.getByRole('button', { name: reload }).click();
    await startTask(page, locale, 'Halo');
    await expect(notice(page)).toHaveText(t.completed);
    await page.reload();
    await expect(page.locator('main')).toContainText('Halo');
  });
}
