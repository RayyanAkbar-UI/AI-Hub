import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {
  enter,
  expect,
  expectAccessible,
  newPerson,
  notice,
  startTask,
  test,
  text,
} from './fixtures.ts';

const focused = (page: Page) => page.locator(':focus');

/** Presses Tab until this control has the focus, as somebody without a mouse does. */
const tabTo = async (
  page: Page,
  role: 'button' | 'textbox' | 'checkbox' | 'link',
  name: string,
) => {
  const target = page.getByRole(role, { name, exact: true });
  for (let presses = 0; presses < 80; presses += 1) {
    if (await target.evaluateAll((all) => all.includes(document.activeElement as HTMLElement))) {
      return;
    }
    await page.keyboard.press('Tab');
  }
  throw new Error(`No key press leads to ${name}`);
};
const press = async (page: Page, role: 'button' | 'link', name: string) => {
  await tabTo(page, role, name);
  await page.keyboard.press('Enter');
};
/** Radio buttons are one stop, and the arrow keys choose. */
const switchToEnglish = async (page: Page) => {
  const current = page.getByRole('radio', { name: 'Bahasa Indonesia' });
  for (let presses = 0; presses < 80; presses += 1) {
    if (await current.evaluate((radio) => radio === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
};

test('the whole way with the keyboard, first in Indonesian and then in English', async ({
  page,
  server,
}) => {
  test.setTimeout(120_000);
  const person = await newPerson(server);
  const { id, en } = text;

  // Redeem an invite.
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(id.gate);
  await expect(page.getByText(id.simulated)).toBeVisible();
  await expectAccessible(page, 'entrance');
  for (const [name, value] of [
    [id.invite, person.invite],
    [id.name, 'Peserta Contoh'],
  ] as const) {
    const field = page.getByLabel(name);
    for (let presses = 0; presses < 40; presses += 1) {
      if (await field.evaluate((input) => input === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    await expect(field).toBeFocused();
    await page.keyboard.type(value);
  }
  await page.keyboard.press('Tab');
  await page.keyboard.type(person.email);
  await page.keyboard.press('Tab');
  await page.keyboard.type(person.password);
  await tabTo(page, 'checkbox', id.agree);
  await page.keyboard.press('Space');
  await press(page, 'button', id.redeem);

  // The workspace, with the credits of the server and an estimate.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(id.title);
  await expect(focused(page)).toHaveText(id.title);
  await expect(page.locator('.credits')).toHaveText(id.balance(100));
  await expect(page.getByText(id.simulated)).toBeVisible();
  await press(page, 'button', 'Lanjutkan');
  await press(page, 'button', 'Lewati');
  await expect(page.locator('.composer .estimate')).toContainText(id.balance(5));
  await expectAccessible(page, 'workspace');

  // A task, and another language in the middle of it.
  await tabTo(page, 'textbox', id.prompt);
  await page.keyboard.type('hang');
  await page.keyboard.press('Enter');
  await expect(page.locator('.live .message-text')).not.toBeEmpty();
  const written = await page.locator('.live .message-text').textContent();
  await switchToEnglish(page);
  await expect(page.locator('.live .message-text')).toHaveText(written ?? '');
  await expect(page.getByText(en.simulated)).toBeVisible();
  // Its credits are held for as long as it runs.
  await expect(page.locator('.credits')).toHaveText(en.balance(95));
  await page.keyboard.press('Escape');
  await expect(notice(page)).toHaveText(en.stopped);
  await expect(page.locator('.credits')).toHaveText(en.balance(100));

  // An action that is approved, and one that is denied. The first one has a report about the page
  // behind the form.
  for (const [button, outcome] of [
    [en.approve, 'AR-2701'],
    [en.deny, 'Action not carried out'],
  ] as const) {
    await press(page, 'link', 'AI agent');
    await tabTo(page, 'textbox', en.prompt);
    await page.keyboard.type('Isi formulir contoh');
    await expect(page.locator('.composer .estimate')).toContainText(/\d/);
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Simulated');
    await expectAccessible(page, 'approval');
    await press(page, 'button', button);
    await expect(notice(page)).toContainText('Simulation complete.');
    await expect(page.getByText(outcome).first()).toBeVisible();
  }

  // Credits.
  await press(page, 'link', en.credits);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.credits);
  await expect(page.locator('.facts')).toContainText('Used20 demo credits');
  await expect(page.locator('.facts')).toContainText('Held0 demo credits');
  await expect(page.getByText(en.simulated)).toBeVisible();
  await expectAccessible(page, 'credits');

  // Export and deletion.
  await press(page, 'link', en.account);
  await expectAccessible(page, 'account');
  const downloading = page.waitForEvent('download');
  await press(page, 'button', en.exportData);
  const data = JSON.parse(readFileSync(await (await downloading).path(), 'utf8')) as {
    server: { email: string; runs: unknown[] };
    browser: { messages: unknown[] };
  };
  expect(data.server.email).toBe(person.email);
  expect(data.server.runs).toHaveLength(3);
  expect(data.browser.messages).toHaveLength(6);
  expect(JSON.stringify(data)).not.toMatch(/simulatedCreditBalance/);

  await press(page, 'button', en.deleteAccount);
  await expectAccessible(page, 'deletion');
  await page.keyboard.press('Tab');
  await expect(focused(page)).toHaveText(en.deleteAccount);
  await page.keyboard.press('Enter');
  await expect(page.getByText(en.deleted)).toBeVisible();
  await expect(focused(page)).toHaveText(en.gate);
  await expectAccessible(page, 'after the deletion');
  expect(new URL(page.url()).hash).toBe('');
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
  expect(await page.evaluate(() => Object.keys(localStorage).sort())).toEqual([
    'ai-hub.locale.sign-in',
    'ai-hub.theme.sign-in',
  ]);
});

test('no secret reaches the storage, the address or the log', async ({ page, server }) => {
  const addresses: string[] = [];
  page.on('request', (request) => addresses.push(request.url()));
  const person = await enter(page, server);
  await startTask(page, 'id', 'Halo');
  await expect(notice(page)).toHaveText(text.id.completed);
  const cookies = await page.context().cookies();
  expect(cookies.length).toBeGreaterThan(0);
  for (const cookie of cookies)
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict' });
  const stored = await page.evaluate(async () => {
    const found: unknown[] = [
      Object.entries(localStorage),
      Object.entries(sessionStorage),
      document.cookie,
    ];
    for (const { name = '' } of await indexedDB.databases()) {
      found.push(
        name,
        await new Promise((resolve) => {
          const open = indexedDB.open(name);
          open.onsuccess = () => {
            const read = open.result.transaction('state').objectStore('state').getAll();
            read.onsuccess = () => {
              resolve(read.result);
              open.result.close();
            };
          };
        }),
      );
    }
    return JSON.stringify(found);
  });
  // The check looks where the conversation is.
  expect(stored).toContain('Halo');
  const places = { stored, addresses: addresses.join('\n'), log: server.log.join('\n') };
  for (const secret of [person.password, person.invite, ...cookies.map(({ value }) => value)]) {
    for (const [place, content] of Object.entries(places)) {
      expect(content.includes(secret), place).toBe(false);
      expect(content.includes(encodeURIComponent(secret)), place).toBe(false);
    }
  }
});
