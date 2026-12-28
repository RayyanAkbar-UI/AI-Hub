import {
  alertPercentOf,
  budgetIntegrityOf,
  simulatedCredits,
  type BudgetStatus,
  type InviteList,
} from '@ai-hub/contracts';
import type { Page } from '@playwright/test';
import { start, taskRequest, type TestServer } from '../../api/test/support.ts';
import { findBrokenWords, findClipped } from '../e2e/layout-checks.ts';
import { asOwner } from './access.ts';
import {
  chooseLanguage,
  enter,
  expect,
  expectAccessible,
  signIn,
  test,
  type Locale,
} from './fixtures.ts';
import { wordsOf } from './library.ts';

const openAsAdmin = async (page: Page, server: TestServer, locale: Locale): Promise<void> => {
  await page.goto('/');
  await chooseLanguage(page, locale);
  await signIn(page, { ...server.admin, invite: '' }, locale);
  await page
    .getByRole('navigation')
    .getByRole('link', { name: wordsOf(locale).t('nav.admin') })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(wordsOf(locale).t('nav.admin'));
};

/** Shows another budget than the one that is stored, in the form that the server gives it. */
const showBudget = (page: Page, changes: Partial<BudgetStatus>) =>
  page.route('**/api/v1/admin/beta/budget', async (route) => {
    const response = await route.fetch();
    const budget = { ...((await response.json()) as BudgetStatus), ...changes };
    await route.fulfill({
      response,
      json: {
        ...budget,
        integrity: budgetIntegrityOf(budget),
        alertPercent: alertPercentOf(budget),
      },
    });
  });

const amounts = (limit: number, settled: number, reserved: number, held = 0) => ({
  limit: simulatedCredits(limit),
  settled: simulatedCredits(settled),
  reserved: simulatedCredits(reserved),
  held: { count: held > 0 ? 1 : 0, credits: simulatedCredits(held) },
});

for (const locale of ['id', 'en'] as const) {
  const { t } = wordsOf(locale);
  const section = (page: Page, key: Parameters<typeof t>[0]) =>
    page.getByRole('region', { name: t(key as 'admin.budgetTitle'), exact: true });
  const credits = (count: number): string => t('server.creditsAmount', { credits: count });
  /** The part of a text before its first value. */
  const untilTime = (text: string): string => text.split('|')[0] ?? '';

  test(`a tester finds no administration, not even with its address (${locale})`, async ({
    page,
    server,
  }) => {
    await enter(page, server, { locale });
    await expect(page.getByRole('link', { name: t('nav.admin') })).toHaveCount(0);
    const asked: string[] = [];
    page.on('request', (request) => asked.push(request.url()));
    const seen: (string | null)[] = [];
    for (const address of ['#admin', '#unknown-page']) {
      await page.goto(`/${address}`);
      await page.reload();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('home.title'));
      await expect(page.locator('.composer .estimate')).toHaveText(/^[^…]+$/);
      seen.push(await page.locator('main').textContent());
    }
    expect(seen[0]).toBe(seen[1]);
    expect(asked.filter((url) => url.includes('/admin/'))).toEqual([]);
  });

  test(`shows the budget and pauses new tasks (${locale})`, async ({ page, server }) => {
    await openAsAdmin(page, server, locale);
    const budget = section(page, 'admin.budgetTitle');
    await expect(budget).toContainText(credits(100_000));
    await expect(budget).toContainText(t('admin.limitFixed'));
    await expect(budget).toContainText(untilTime(t('admin.checked', { time: '|' })));
    const tasks = section(page, 'admin.tasksTitle');
    await expect(tasks).toContainText(t('admin.canStart'));
    await expectAccessible(page, 'administration');
    try {
      await tasks.getByRole('button', { name: t('admin.pause') }).click();
      await expect(tasks).toContainText(t('admin.pauseDone'));
      await expect(tasks).toContainText(t('admin.pausedByAdmin'));
      await expect(page.locator('.service-state')).toContainText(t('server.paused'));
      await tasks.getByRole('button', { name: t('admin.resume') }).click();
      await expect(tasks).toContainText(t('admin.resumeDone'));
      await expect(page.locator('.service-state')).toBeEmpty();
    } finally {
      await server.admin.json('POST', '/admin/beta/pause', { isPaused: false });
    }
  });

  test(`stops the tasks of everybody after a question, with the keyboard (${locale})`, async ({
    page,
    server,
  }) => {
    const person = await server.addPerson(100);
    const job = await start(person, taskRequest('hang', { modelId: 'mock-model-a' }));
    await openAsAdmin(page, server, locale);
    const tasks = section(page, 'admin.tasksTitle');
    const stop = tasks.getByRole('button', { name: t('admin.stopAll') });
    const dialog = page.getByRole('dialog', { name: t('admin.stopAsk') });
    try {
      await stop.focus();
      await page.keyboard.press('Enter');
      // The safe choice has the focus.
      await expect(dialog.getByRole('button', { name: t('reset.cancel') })).toBeFocused();
      await expectAccessible(page, 'question');
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(stop).toBeFocused();
      const { status } = await person.json<{ status: string }>('GET', `/runs/${job.id}`);
      expect(status).toBe('running');

      // The first answer does not come, so the page does not claim that anything has stopped.
      await page.route('**/api/v1/admin/beta/stop', (route) => route.abort());
      await page.keyboard.press('Enter');
      await dialog.getByRole('button', { name: t('admin.stopAll') }).click();
      await expect(tasks.getByRole('alert')).toHaveText(t('admin.stopUnsure'));
      await page.unroute('**/api/v1/admin/beta/stop');

      await stop.press('Enter');
      await dialog.getByRole('button', { name: t('admin.stopAll') }).press('Enter');
      await expect(tasks).toContainText(t('admin.stopDone'));
      await expect(tasks.locator('.field-error')).toHaveCount(0);
      expect(await person.json('GET', `/runs/${job.id}`)).toMatchObject({ status: 'cancelled' });
    } finally {
      await server.admin.json('POST', '/admin/beta/pause', { isPaused: false });
    }
  });

  test(`books credits with unknown usage (${locale})`, async ({ page, server }) => {
    const person = await server.addPerson(100);
    await start(person, taskRequest('no-usage', { modelId: 'mock-model-a' }));
    const readHeld = async () =>
      (await server.admin.json<{ reservations: unknown[] }>('GET', '/admin/beta/held')).reservations
        .length;
    await expect.poll(readHeld).toBe(1);
    await openAsAdmin(page, server, locale);
    const held = section(page, 'admin.heldTitle');
    const field = held.getByLabel(t('admin.heldUsed'));
    const book = held.getByRole('button', { name: t('admin.settle') });
    const range = { min: 0, max: 5 };
    await expect(held).toContainText(t('admin.numberRange', range));
    await expect(section(page, 'admin.budgetTitle')).toContainText(credits(5));
    for (const wrong of ['', '6', '-1', '1.5', 'dua']) {
      await field.fill(wrong);
      await book.click();
      await expect(held).toContainText(t('admin.numberInvalid', range));
      await expect(field).toBeFocused();
    }
    await expectAccessible(page, 'wrong number');
    await field.fill('2');
    await field.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(
      t('admin.settleWhat', { used: credits(2), left: credits(3) }),
    );
    await dialog.getByRole('button', { name: t('admin.settle') }).click();
    await expect(held).toContainText(t('admin.settleDone'));
    await expect(held).toContainText(t('admin.heldNone'));
    await expect(held.getByRole('heading')).toBeFocused();
    expect(await person.json('GET', '/credits')).toMatchObject({
      balance: { available: 98, reserved: 0, settled: 2 },
    });
  });

  test(`stays accessible with two held amounts that look the same (${locale})`, async ({
    page,
    server,
  }) => {
    const heldSince = '2026-12-27T04:00:00.000Z';
    const reservations = [1, 2].map((n) => ({
      id: `00000000-0000-4000-8000-00000000000${n}`,
      credits: 5,
      heldSince,
    }));
    await page.route('**/api/v1/admin/beta/held', (route) =>
      route.fulfill({ json: { reservations } }),
    );
    await openAsAdmin(page, server, locale);
    await expect(section(page, 'admin.heldTitle').getByRole('listitem')).toHaveCount(2);
    await expectAccessible(page, 'two equal amounts');
  });

  test(`says that held credits were booked by somebody else (${locale})`, async ({
    page,
    server,
  }) => {
    const person = await server.addPerson(100);
    await start(person, taskRequest('no-usage', { modelId: 'mock-model-a' }));
    const readHeld = async () =>
      (await server.admin.json<{ reservations: { id: string }[] }>('GET', '/admin/beta/held'))
        .reservations;
    await expect.poll(async () => (await readHeld()).length).toBe(1);
    await openAsAdmin(page, server, locale);
    const held = section(page, 'admin.heldTitle');
    await held.getByLabel(t('admin.heldUsed')).fill('5');
    const [item] = await readHeld();
    await server.admin.json('POST', `/admin/beta/held/${item?.id}/settle`, { usedCredits: 1 });
    await held.getByRole('button', { name: t('admin.settle') }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: t('admin.settle') })
      .click();
    await expect(held.getByRole('alert')).toHaveText(t('admin.settleGone'));
    await expect(held).toContainText(t('admin.heldNone'));
  });

  test(`creates an invite, shows its code once and cancels it (${locale})`, async ({
    page,
    context,
    server,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openAsAdmin(page, server, locale);
    const invites = section(page, 'admin.invitesTitle');
    const create = invites.getByRole('button', { name: t('admin.inviteCreate') });
    await expect(create).toBeVisible();
    await invites.getByLabel(t('admin.inviteDays')).fill('31');
    await create.click();
    await expect(invites).toContainText(t('admin.numberInvalid', { min: 1, max: 30 }));
    await expect(invites.getByLabel(t('admin.inviteCredits'))).toBeFocused();
    await invites.getByLabel(t('admin.inviteCredits')).fill('40');
    await invites.getByLabel(t('admin.inviteDays')).fill('30');
    await create.click();
    const code = (await invites.locator('.invite-code').textContent()) ?? '';
    expect(code).toMatch(/^[\w-]{43}$/);
    // The number tells invites apart and says nothing about the code.
    const { invites: stored } = await server.admin.json<InviteList>('GET', '/admin/beta/invites');
    const id = stored[0]?.id.toUpperCase() ?? '';
    const number = t('admin.inviteNumber', { number: `${id.slice(0, 4)}-${id.slice(4, 8)}` });
    expect(code.toUpperCase()).not.toContain(id.slice(0, 8));
    const shown = invites.getByRole('group').filter({ hasText: code });
    await expect(shown).toContainText(number);
    await expect(shown).toContainText(t('admin.inviteNumberHint'));
    await expectAccessible(page, 'code');
    await invites.getByRole('button', { name: t('admin.inviteCopy') }).click();
    await expect(invites).toContainText(t('admin.inviteCopied'));
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code);
    // Another language keeps it on the screen, and nothing keeps it in the browser.
    const kept = await page.evaluate(async () => {
      const names = (await indexedDB.databases()).map(({ name }) => name);
      const texts = [localStorage, sessionStorage].flatMap((storage) =>
        Object.keys(storage).map((key) => storage.getItem(key)),
      );
      return JSON.stringify([texts, location.href, names]);
    });
    expect(kept).not.toContain(code);
    await invites.getByRole('button', { name: t('admin.inviteHide') }).click();
    await expect(page.locator('body')).not.toContainText(code);

    const newest = invites.getByRole('listitem').first();
    await expect(newest).toContainText(t('admin.stateOpen'));
    await expect(newest).toContainText(credits(40));
    await expect(newest).toContainText(number);
    const name = `${t('admin.cancelInvite')} ${number}`;
    await newest.getByRole('button', { name, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: t('admin.cancelAsk') });
    await expect(dialog).toContainText(number);
    await dialog.getByRole('button', { name: t('admin.cancelInvite') }).click();
    await expect(invites).toContainText(t('admin.cancelDone'));
    await expect(newest).toContainText(t('admin.stateRevoked'));
    await expect(newest.getByRole('button')).toHaveCount(0);
  });

  test(`does not hide an invite that may exist without an answer (${locale})`, async ({
    page,
    server,
  }) => {
    await openAsAdmin(page, server, locale);
    const invites = section(page, 'admin.invitesTitle');
    const items = invites.getByRole('listitem');
    await expect(items.first()).toBeVisible();
    const count = await items.count();
    let sent = 0;
    await page.route('**/api/v1/admin/beta/invites', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      sent += 1;
      await route.fetch();
      return route.abort();
    });
    await invites.getByLabel(t('admin.inviteCredits')).fill('1');
    await invites.getByRole('button', { name: t('admin.inviteCreate') }).click();
    await expect(invites.getByRole('alert')).toHaveText(t('admin.inviteUnsure'));
    await expect(items).toHaveCount(count + 1);
    expect(sent).toBe(1);
  });

  test(`ends the access of a person, but never the own one (${locale})`, async ({
    page,
    server,
  }) => {
    const person = await server.addPerson(100);
    const job = await start(person, taskRequest('hang', { modelId: 'mock-model-a' }));
    await openAsAdmin(page, server, locale);
    const invites = section(page, 'admin.invitesTitle');
    const own = invites.getByRole('listitem').filter({ hasText: t('admin.accessNoEnd') });
    await expect(own).toHaveCount(1);
    await expect(own.getByRole('button')).toHaveCount(0);

    const used = invites.getByRole('listitem').first();
    await expect(used).toContainText(t('admin.stateUsed'));
    const number = (await used.locator('p').first().textContent()) ?? '';
    expect(number).toMatch(/: [\dA-F]{4}-[\dA-F]{4}$/);
    const name = `${t('admin.endAccess')} ${number}`;
    await used.getByRole('button', { name, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: t('admin.endAsk') });
    await expect(dialog).toContainText(number);
    await expect(dialog).toContainText(t('admin.endWhat', { days: 30 }));
    await dialog.getByRole('button', { name: t('admin.endAccess') }).click();
    await expect(invites).toContainText(t('admin.endDone'));
    await expect(used).toContainText(t('admin.stateEnded'));
    await expect(invites.getByRole('heading')).toBeFocused();
    expect((await person.send('GET', '/me')).status).toBe(401);
    const [run] = await asOwner(server, 'SELECT status AS id FROM runs WHERE id = $1', [job.id]);
    expect(run?.id).toBe('cancelled');
  });

  test(`shows wrong amounts and why the pause stays (${locale})`, async ({ page, server }) => {
    const checkedAt = new Date().toISOString();
    await showBudget(page, {
      ...amounts(1_000, 900, 180, 20),
      pauseReason: 'ledger_mismatch',
      reconciliation: { checkedAt, differences: { periods: 1, allowances: 2, reservations: 3 } },
    });
    await openAsAdmin(page, server, locale);
    const budget = section(page, 'admin.budgetTitle');
    await expect(budget.getByRole('heading', { level: 3 })).toHaveText(t('admin.mismatchTitle'));
    await expect(budget).toContainText(credits(-80));
    await expect(budget).toContainText(t('admin.share', { percent: 108 }));
    await expect(budget).toContainText(t('admin.mismatch'));
    const tasks = section(page, 'admin.tasksTitle');
    await expect(tasks).toContainText(t('admin.pausedByMismatch'));
    await expect(tasks).toContainText(t('reason.ledgerMismatch'));
    const resume = tasks.getByRole('button', { name: t('admin.resume') });
    await expect(resume).toHaveAttribute('aria-disabled', 'true');
    await expect(resume).toHaveAccessibleDescription(t('reason.ledgerMismatch'));
    await expectAccessible(page, 'mismatch');

    // Found by the numbers themselves, before the next check.
    await page.unrouteAll();
    await showBudget(page, {
      ...amounts(1_000, 900, 180),
      pauseReason: 'administrator',
      reconciliation: { checkedAt, differences: { periods: 0, allowances: 0, reservations: 0 } },
    });
    await page.getByRole('button', { name: t('server.creditsRefresh') }).click();
    await expect(budget).toContainText(untilTime(t('admin.checkedBefore', { time: '|' })));
    await expect(tasks).toContainText(t('admin.pausedByAdmin'));
    await expect(resume).toHaveAttribute('aria-disabled', 'true');
  });

  test(`warns near the limit, after the period and after a high charge (${locale})`, async ({
    page,
    server,
  }) => {
    const past = new Date(Date.now() - 86_400_000).toISOString();
    await showBudget(page, { ...amounts(1_000, 850, 60), pauseReason: 'charge_above_reservation' });
    await openAsAdmin(page, server, locale);
    const budget = section(page, 'admin.budgetTitle');
    await expect(budget).toContainText(t('admin.alert', { percent: 90 }));
    await expect(budget).toContainText(t('admin.share', { percent: 91 }));
    const tasks = section(page, 'admin.tasksTitle');
    await expect(tasks).toContainText(t('admin.pausedByCharge'));
    await expectAccessible(page, 'warning');

    await page.unrouteAll();
    await showBudget(page, { endsAt: past, reconciliation: null });
    await page.getByRole('button', { name: t('server.creditsRefresh') }).click();
    await expect(budget).toContainText(untilTime(t('admin.periodOver', { end: '|' })));
    await expect(budget).toContainText(t('admin.neverChecked'));
    // Nothing can start then, so the page does not say so.
    await expect(tasks).not.toContainText(t('admin.canStart'));
  });

  test(`says what it could not read, and keeps the emergency buttons (${locale})`, async ({
    page,
    server,
  }) => {
    await page.route('**/api/v1/admin/beta/budget', (route) => route.abort());
    await openAsAdmin(page, server, locale);
    const budget = section(page, 'admin.budgetTitle');
    await expect(budget).toContainText(t('admin.loadFailed'), { timeout: 15_000 });
    const tasks = section(page, 'admin.tasksTitle');
    await expect(tasks.getByRole('button', { name: t('admin.pause') })).toBeEnabled();
    await expect(tasks.getByRole('button', { name: t('admin.stopAll') })).toBeEnabled();
    await page.unrouteAll();
    const refresh = page.getByRole('button', { name: t('server.creditsRefresh') });
    await refresh.click();
    await expect(budget).toContainText(untilTime(t('admin.asOf', { time: '|' })));
    // Old data is called old.
    await page.route('**/api/v1/admin/beta/**', (route) => route.abort());
    await refresh.click();
    await expect(budget).toContainText(untilTime(t('admin.stale', { time: '|' })), {
      timeout: 15_000,
    });
    await expect(budget).toContainText(credits(100_000));
  });

  test(`fits small windows in both themes and keeps its state (${locale})`, async ({
    page,
    server,
  }) => {
    test.setTimeout(60_000);
    const person = await server.addPerson(100);
    await start(person, taskRequest('no-usage', { modelId: 'mock-model-a' }));
    await showBudget(page, {
      ...amounts(100_000_000, 90_000_000, 20_000_000, 5),
      pauseReason: 'ledger_mismatch',
      reconciliation: {
        checkedAt: new Date().toISOString(),
        differences: { periods: 1, allowances: 20, reservations: 300 },
      },
    });
    await openAsAdmin(page, server, locale);
    const invites = section(page, 'admin.invitesTitle');
    await invites.getByLabel(t('admin.inviteCredits')).fill('7');
    await invites.getByRole('button', { name: t('admin.inviteCreate') }).click();
    await expect(invites.locator('.invite-code')).toBeVisible();
    const code = await invites.locator('.invite-code').textContent();
    // A window of 1280 px has 640 px at 200% and 320 px at 400% zoom. The others are phones.
    for (const width of [800, 720, 640, 480, 390, 320]) {
      await page.setViewportSize({ width, height: 640 });
      expect(await findClipped(page), `${width}`).toEqual([]);
      expect(await findBrokenWords(page), `${width}`).toEqual([]);
    }
    for (const theme of ['light', 'dark']) {
      await page.locator('.header-settings').locator(`input[value="${theme}"]`).check();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      // Colors in transition are not what the person reads.
      await page.waitForTimeout(300);
      await expectAccessible(page, theme);
    }
    await page
      .getByRole('button', { name: t('admin.stopAll') })
      .first()
      .click();
    expect(await findClipped(page), 'question').toEqual([]);
    await page.keyboard.press('Escape');
    await chooseLanguage(page, locale === 'id' ? 'en' : 'id');
    await expect(page.locator('.invite-code')).toHaveText(code ?? '');
    const { reservations } = await server.admin.json<{ reservations: { id: string }[] }>(
      'GET',
      '/admin/beta/held',
    );
    for (const { id } of reservations) {
      await server.admin.json('POST', `/admin/beta/held/${id}/settle`, { usedCredits: 0 });
    }
  });
}
