import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { findClipped } from '../e2e/layout-checks.ts';
import { asOwner } from './access.ts';
import {
  chooseLanguage,
  expect,
  expectAccessible,
  signIn,
  signOut,
  test,
  type Locale,
} from './fixtures.ts';
import { wordsOf } from './library.ts';

/* The new pages as two people use them together, and what the texts promise (P6-05). */

const SHOTS = process.env.QA_SHOTS;
const shoot = async (page: Page, name: string): Promise<void> => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

/** Names of controls that have the focus while they are covered or outside of the window. */
const walk = async (page: Page, presses: number): Promise<{ hidden: string[]; count: number }> => {
  const hidden = new Set<string>();
  const names = new Set<string>();
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let press = 0; press < presses; press += 1) {
      await page.keyboard.press(key);
      const found = await page.evaluate(() => {
        const element = document.activeElement;
        if (!element || element === document.body || element.matches('[tabindex="-1"]')) return;
        const { left, top, width, height } = element.getBoundingClientRect();
        const isSeen = [0.1, 0.5, 0.9].some((x) =>
          [0.1, 0.5, 0.9].some((y) => {
            const on = document.elementFromPoint(left + width * x, top + height * y);
            return on !== null && (element.contains(on) || on.contains(element));
          }),
        );
        return { name: element.outerHTML.slice(0, 120), isSeen };
      });
      if (!found) continue;
      names.add(found.name);
      if (!found.isSeen) hidden.add(found.name);
    }
  }
  return { hidden: [...hidden], count: names.size };
};

for (const locale of ['id', 'en'] as const) {
  const { t } = wordsOf(locale);
  const other: Locale = locale === 'id' ? 'en' : 'id';
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
  const enterAs = async (page: Page, person: { email: string; password: string }) => {
    await page.goto('/');
    await chooseLanguage(page, locale);
    await signIn(page, { ...person, invite: '' }, locale);
  };

  test(`feedback keeps rating and words when the language and the theme change (${locale})`, async ({
    page,
    server,
  }) => {
    const person = await server.addPerson(100);
    await enterAs(page, person);
    await page.goto('/#feedback');
    await page.getByRole('radio', { name: t('feedback.rate2') }).check();
    await page.getByLabel(t('feedback.text')).fill('Belum selesai');
    await chooseLanguage(page, other);
    const theirs = wordsOf(other).t;
    await page.getByRole('radio', { name: theirs('settings.themeLight') }).check();
    // The colors of a button fade for a moment, and its contrast counts once they have arrived.
    await page.evaluate(() => Promise.all(document.getAnimations().map((one) => one.finished)));
    await expectAccessible(page, 'feedback in the light theme');
    await expect(page.getByLabel(theirs('feedback.text'))).toHaveValue('Belum selesai');
    await expect(page.getByRole('radio', { name: theirs('feedback.rate2') })).toBeChecked();
    await button(page, theirs('feedback.sendTitle')).click();
    await expect(page.getByText(theirs('feedback.sendDone'))).toBeVisible();
    // The explanation on the screen was the one in the other language.
    const stored = await asOwner(
      server,
      `SELECT displayed_locale || ' ' || consent_version || ' ' || rating AS id
       FROM feedback WHERE owner_id = $1`,
      [person.account.id],
    );
    expect(stored).toEqual([{ id: `${other} feedback-1 2` }]);
  });

  test(`an access that ends from the page keeps every promise (${locale})`, async ({
    page,
    browser,
    server,
  }) => {
    const person = await server.addPerson(100);
    const context = await browser.newContext({ baseURL: server.browser().origin });
    try {
      const theirs = await context.newPage();
      await enterAs(theirs, person);
      await theirs.goto('/#account');
      await expect(theirs.getByText(t('access.title'), { exact: true })).toBeVisible();
      await enterAs(page, server.admin);
      await page.goto('/#admin');
      const invites = page.getByRole('region', { name: t('admin.invitesTitle'), exact: true });
      // QA-G6-05: the number of the invite says whose access a row is. The others must stay.
      const [invite] = await asOwner(server, 'SELECT id FROM invites WHERE used_by = $1', [
        person.account.id,
      ]);
      const id = (invite?.id ?? '').toUpperCase();
      const number = t('admin.inviteNumber', { number: `${id.slice(0, 4)}-${id.slice(4, 8)}` });
      const active = async () =>
        (await asOwner(server, 'SELECT id FROM accounts WHERE access_revoked_at IS NULL')).length;
      const before = await active();
      await invites
        .getByRole('button', { name: `${t('admin.endAccess')} ${number}`, exact: true })
        .click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText(number);
      await expect(dialog).toContainText(t('admin.endWhat', { days: 30 }));
      await dialog.getByRole('button', { name: t('admin.endAccess') }).click();
      await expect(invites).toContainText(t('admin.endDone'));
      expect(await active()).toBe(before - 1);
      // Signed out on every device at once, but the person can come back, read and export.
      expect((await person.send('GET', '/me')).status).toBe(401);
      await theirs.reload();
      await expect(theirs.locator('form').first()).toBeVisible();
      await signIn(theirs, { ...person, invite: '' }, locale);
      await theirs.goto('/#account');
      const start = t('access.revoked', { time: '|' }).split('|')[0] ?? '';
      await expect(theirs.locator('main')).toContainText(start);
      await shoot(theirs, `revoked-account-${locale}`);
      const downloading = theirs.waitForEvent('download');
      await theirs.getByRole('button', { name: t('server.exportAction') }).click();
      const file = await readFile(await (await downloading).path(), 'utf8');
      expect(file).toContain(person.email);
      await expectAccessible(theirs, 'account after the end');
    } finally {
      await context.close();
    }
  });

  test(`the number beside a new code is the one in the list (${locale})`, async ({
    page,
    server,
  }) => {
    await enterAs(page, server.admin);
    await page.goto('/#admin');
    const invites = page.getByRole('region', { name: t('admin.invitesTitle'), exact: true });
    await invites.getByLabel(t('admin.inviteCredits')).fill('77');
    await invites.getByRole('button', { name: t('admin.inviteCreate') }).click();
    const box = invites.getByRole('group').filter({ hasText: t('admin.inviteReady') });
    const start = t('admin.inviteNumber', { number: '|' }).split('|')[0] ?? '';
    const shown = await box.getByText(start).innerText();
    expect(shown).toMatch(/[0-9A-F]{4}-[0-9A-F]{4}$/);
    const code = (await box.locator('.invite-code').innerText()).trim();
    expect(code.toUpperCase()).not.toContain(shown.slice(-9).replace('-', ''));
    await expect(invites.getByRole('listitem').filter({ hasText: shown })).toHaveCount(1);
    await expectAccessible(page, 'a new invite');
  });

  test(`nothing of the administrator stays for the next person (${locale})`, async ({
    page,
    server,
  }) => {
    const person = await server.addPerson(100);
    await enterAs(page, server.admin);
    await page.goto('/#admin');
    await expect(page.locator('main')).toContainText(t('admin.limitFixed'));
    await signOut(page, locale);
    const asked: string[] = [];
    page.on('request', (request) => asked.push(new URL(request.url()).pathname));
    await signIn(page, { ...person, invite: '' }, locale);
    await page.goto('/#admin');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('home.title'));
    await expect(page.locator('body')).not.toContainText(t('admin.limitFixed'));
    expect(asked.filter((path) => path.includes('/admin/'))).toEqual([]);
    const kept = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
    expect(kept).not.toMatch(/budget|invite|reserved/i);
  });

  test(`the new pages work with the keyboard in a very small window (${locale})`, async ({
    page,
    server,
  }) => {
    test.setTimeout(120_000);
    const person = await server.addPerson(100);
    for (const [who, views] of [
      [person, ['feedback', 'account', 'settings']],
      [server.admin, ['admin']],
    ] as const) {
      await page.setViewportSize({ width: 1280, height: 900 });
      await enterAs(page, who);
      for (const view of views) {
        await page.goto(`/#${view}`);
        await expect(page.locator('main h1')).toBeVisible();
        await page.waitForLoadState('networkidle');
        await shoot(page, `${view}-${locale}`);
        for (const [width, height] of [
          [320, 256],
          [320, 568],
        ] as const) {
          await page.setViewportSize({ width, height });
          const { hidden, count } = await walk(page, 40);
          expect(hidden, `${view} ${width}x${height}`).toEqual([]);
          expect(count).toBeGreaterThan(6);
          expect(await findClipped(page), `${view} ${width}`).toEqual([]);
        }
        await shoot(page, `${view}-320-${locale}`);
        await page.setViewportSize({ width: 1280, height: 900 });
      }
      await signOut(page, locale);
    }
  });
}
