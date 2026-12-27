import type { Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { start, taskRequest, type Person, type TestServer } from '../../api/test/support.ts';
import { findClipped } from '../e2e/layout-checks.ts';
import { asOwner, endAccess } from './access.ts';
import {
  chooseLanguage,
  expect,
  expectAccessible,
  signIn,
  signOut,
  startTask,
  test,
  type Locale,
} from './fixtures.ts';
import { wordsOf } from './library.ts';

const open = async (
  page: Page,
  person: { readonly email: string; readonly password: string },
  locale: Locale,
): Promise<void> => {
  await page.goto('/');
  await chooseLanguage(page, locale);
  await signIn(page, { ...person, invite: '' }, locale);
};

/** What the page sends to the server that is not only reading. */
const watchChanges = (page: Page): string[] => {
  const sent: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (request.method() !== 'GET' && /feedback|consents/.test(pathname)) {
      sent.push(`${request.method()} ${pathname}`);
    }
  });
  return sent;
};

const consent = { consentVersion: 'statistics-1', displayedLocale: 'id' } as const;
const feedbackOf = (person: Person, rating: number, text: string) =>
  person.json('POST', '/feedback', {
    id: randomUUID(),
    rating,
    text,
    consentVersion: 'feedback-1',
    displayedLocale: 'id',
    epoch: person.account.epoch,
  });
/** Three testers who agreed, with one finished task each, on a day that is over. */
const addGroup = async (server: TestServer): Promise<readonly Person[]> => {
  const people = await Promise.all(Array.from({ length: 3 }, () => server.addPerson(100)));
  for (const person of people) {
    const { epoch } = person.account;
    await person.json('PUT', '/consents/usage-statistics', { ...consent, granted: true, epoch });
    const { id } = await start(person, taskRequest('Halo', { modelId: 'mock-model-a' }));
    await person.events(id);
  }
  await asOwner(server, 'UPDATE usage_statistics SET day = day - 1');
  return people;
};

for (const locale of ['id', 'en'] as const) {
  const words = wordsOf(locale);
  const { t } = words;
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
  const section = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
  const before = (text: string): string => text.split('|')[0] ?? '';

  test(`statistics are off until the person says yes, and off again at once (${locale})`, async ({
    page,
    server,
  }) => {
    const person = await server.addPerson(100);
    const sent = watchChanges(page);
    await open(page, person, locale);
    await startTask(page, locale, 'Halo');
    await expect(page.locator('.status')).toContainText(words.completed);
    await page.goto('/#account');
    const panel = section(page, t('statistics.title'));
    await expect(panel).toContainText(t('statistics.isOff'));
    await expect(panel).toContainText(t('statistics.who', { count: 3 }));
    await expect(panel).toContainText(t('statistics.keep', { days: 60 }));
    await button(page, t('statistics.no')).click();
    await expect(button(page, t('statistics.no'))).toHaveCount(0);
    await page.goto('/#feedback');
    await expect(page.getByText(t('feedback.mineNone'))).toBeVisible();
    await page.goto('/#settings');
    // Reading, looking and saying no have sent nothing.
    expect(sent).toEqual([]);

    await page.goto('/#account');
    await button(page, t('statistics.yes')).click();
    await expect(panel).toContainText(t('statistics.onDone'));
    await expect(panel.getByRole('heading', { level: 2 })).toBeFocused();
    await expect(panel).toContainText(before(t('statistics.isOn', { time: '|' })));
    expect(sent).toEqual(['PUT /api/v1/consents/usage-statistics']);
    const account = await person.json<Person['account']>('GET', '/me');
    expect(account.statisticsConsent).toMatchObject({
      consentVersion: 'statistics-1',
      displayedLocale: locale,
    });
    await expectAccessible(page, 'statistics');
    // The language changes nothing about a decision.
    await chooseLanguage(page, locale === 'id' ? 'en' : 'id');
    await chooseLanguage(page, locale);
    expect(sent).toHaveLength(1);

    await page.reload();
    await button(page, t('statistics.stop')).click();
    await expect(panel).toContainText(t('statistics.offDone'));
    await expect(panel).toContainText(t('statistics.isOff'));
    expect((await person.json<Person['account']>('GET', '/me')).statisticsConsent).toBeNull();
  });

  test(`sends feedback, shows it and deletes it, with the keyboard (${locale})`, async ({
    page,
    server,
  }) => {
    const person = await server.addPerson(100);
    await open(page, person, locale);
    await page
      .getByRole('navigation')
      .getByRole('link', { name: t('nav.feedback') })
      .click();
    // The questionnaire of the demo is not here as well.
    await expect(page.getByRole('button', { name: t('feedback.open') })).toHaveCount(0);
    const send = section(page, t('feedback.sendTitle'));
    for (const key of ['sent', 'reader', 'careful', 'keep'] as const) {
      await expect(send).toContainText(t(`feedback.${key}`));
    }
    const submit = button(page, t('feedback.sendTitle'));
    const area = page.getByLabel(t('feedback.text'));
    await submit.click();
    await expect(page.getByText(t('feedback.noRating'))).toBeVisible();
    await expect(page.getByRole('radio', { name: t('feedback.rate1') })).toBeFocused();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('radio', { name: t('feedback.rate4') })).toBeChecked();
    await page.keyboard.press('Tab');
    await expect(area).toBeFocused();
    await area.fill('x'.repeat(2_001));
    await submit.click();
    await expect(page.getByText(t('feedback.tooLong', { limit: 2_000 }))).toBeVisible();
    await expect(area).toBeFocused();
    const text = '<b>Bagus</b>\nsekali';
    await area.fill(text);
    await expectAccessible(page, 'feedback');

    // The answers are lost, so the same feedback is sent again and stored once.
    await page.route('**/api/v1/feedback', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      await route.fetch();
      return route.abort();
    });
    await submit.click();
    await expect(page.getByText(t('feedback.sendUnsure'))).toBeVisible();
    await expect(area).toHaveValue(text);
    await page.unroute('**/api/v1/feedback');
    await submit.click();
    await expect(page.getByText(t('feedback.sendDone'))).toBeVisible();
    await expect(area).toHaveValue('');
    const mine = section(page, t('feedback.mineTitle'));
    await expect(mine.getByRole('listitem')).toHaveCount(1);
    await expect(mine.locator('.feedback-words')).toHaveText(text);
    await expect(mine.locator('b')).toHaveCount(0);
    expect(
      await asOwner(server, 'SELECT id FROM feedback WHERE owner_id = $1', [person.account.id]),
    ).toHaveLength(1);

    const label = before(t('feedback.delete', { time: '|' }));
    await mine.getByRole('button', { name: label }).click();
    await expect(page.getByRole('dialog')).toContainText(t('feedback.deleteWhat'));
    await button(page, t('feedback.deleteConfirm')).click();
    await expect(mine).toContainText(t('feedback.deleteDone'));
    await expect(mine).toContainText(t('feedback.mineNone'));
    await expect(mine.getByRole('heading', { level: 2 })).toBeFocused();
  });

  test(`says why no more feedback fits (${locale})`, async ({ page, server }) => {
    const person = await server.addPerson(100);
    await asOwner(
      server,
      `INSERT INTO feedback (owner_id, id, rating, text, consent_version, displayed_locale)
       SELECT $1, gen_random_uuid(), 3, '', 'feedback-1', 'id' FROM generate_series(1, 50)`,
      [person.account.id],
    );
    await open(page, person, locale);
    await page.goto('/#feedback');
    await page.getByRole('radio', { name: t('feedback.rate5') }).check();
    await button(page, t('feedback.sendTitle')).click();
    await expect(page.getByText(t('reason.feedbackFull'))).toBeVisible();
  });

  test(`after the end only withdrawing and deleting are left (${locale})`, async ({
    page,
    server,
  }) => {
    const person = await server.addPerson(100);
    const { epoch } = person.account;
    await person.json('PUT', '/consents/usage-statistics', { ...consent, granted: true, epoch });
    await feedbackOf(person, 2, '');
    await endAccess(server, person, '-1 day');
    await open(page, person, locale);
    await page.goto('/#feedback');
    await expect(section(page, t('feedback.sendTitle'))).toContainText(t('access.noAdding'));
    await expect(button(page, t('feedback.sendTitle'))).toHaveCount(0);
    await page.getByRole('button', { name: before(t('feedback.delete', { time: '|' })) }).click();
    await button(page, t('feedback.deleteConfirm')).click();
    await expect(page.getByText(t('feedback.deleteDone'))).toBeVisible();
    await page.goto('/#account');
    await expect(section(page, t('access.title'))).toContainText(t('access.browserKeeps'));
    await button(page, t('statistics.stop')).click();
    const panel = section(page, t('statistics.title'));
    await expect(panel).toContainText(t('statistics.offDone'));
    await expect(button(page, t('statistics.yes'))).toHaveCount(0);
    await expect(panel).not.toContainText(t('statistics.ask'));
  });

  test(`offers to delete what a deleted account has left in the browser (${locale})`, async ({
    page,
    server,
  }) => {
    test.setTimeout(90_000);
    const person = await server.addPerson(100);
    await open(page, person, locale);
    await startTask(page, locale, 'Halo');
    await expect(page.locator('.status')).toContainText(words.completed);
    await signOut(page, locale);
    const panel = page.getByText(before(t('server.localPast', { time: '|' })));
    await expect(panel).toHaveCount(0);
    // The server looks for it every 20 seconds. After that the day that this browser knows is over.
    await endAccess(server, person, '-31 days');
    await expect
      .poll(
        async () => {
          const sql = 'SELECT status AS id FROM accounts WHERE id = $1';
          return (await asOwner(server, sql, [person.account.id]))[0]?.id;
        },
        { timeout: 40_000 },
      )
      .toBe('deleted');
    await page.clock.setFixedTime(Date.now() + 61 * 86_400_000);
    await page.reload();
    await expect(panel).toBeVisible();
    await expectAccessible(page, 'entrance');
    await button(page, t('server.localRetry')).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: t('server.localRetry') })
      .click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByText(t('server.localOnlyDeleted'))).toBeVisible();
    expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
    expect(
      await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('access'))),
    ).toEqual([]);
  });

  test(`shows an administrator totals of groups and feedback without names (${locale})`, async ({
    page,
    server,
  }) => {
    // The other tests share this server.
    await asOwner(server, 'DELETE FROM feedback');
    await asOwner(server, 'DELETE FROM usage_statistics');
    await asOwner(server, 'DELETE FROM statistics_participants');
    await open(page, server.admin, locale);
    await page.goto('/#account');
    await expect(section(page, t('statistics.title'))).toContainText(t('statistics.admin'));
    await expect(button(page, t('statistics.yes'))).toHaveCount(0);
    await expect(page.getByRole('link', { name: t('nav.feedback'), exact: true })).toHaveCount(0);
    await page.goto('/#admin');
    const totals = section(page, t('admin.totalsTitle'));
    const feedback = section(page, t('admin.feedbackTitle'));
    await expect(totals).toContainText(t('admin.totalsNone'));
    await expect(totals).toContainText(t('admin.totalsPeople', { people: 0 }));
    await expect(feedback).toContainText(t('admin.feedbackNone'));

    const people = await addGroup(server);
    const written = '<img src=x onerror=alert(1)> ' + 'panjang'.repeat(60);
    await feedbackOf(people[0] as Person, 4, written);
    await feedbackOf(people[1] as Person, 1, '');
    await page.getByRole('button', { name: t('server.creditsRefresh') }).click();
    await expect(totals).toContainText(t('admin.totalsPeople', { people: 3 }));
    await expect(totals.getByRole('listitem')).toHaveCount(1);
    await expect(totals.getByRole('heading', { level: 3 })).toHaveText(
      `${t('nav.ask')}, ${t('workflow.statusCompleted')}`,
    );
    await expect(totals).toContainText(t('admin.totalsRules', { days: 60, count: 3 }));
    await expect(totals).toContainText(t('admin.totalsHeld'));
    await expect(totals).toContainText(t('admin.totalsHint'));
    await expect(feedback.getByRole('listitem')).toHaveCount(2);
    await expect(feedback).toContainText(written);
    await expect(feedback).toContainText(t('feedback.noWords'));
    await expect(feedback.locator('img')).toHaveCount(0);
    const shown = await page.locator('main').textContent();
    for (const { email, account } of people) {
      expect(shown).not.toContain(email);
      expect(shown).not.toContain(account.displayName);
    }
    await expectAccessible(page, 'administration');
    // 1280 px at 200% and 400%.
    for (const width of [640, 320]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await findClipped(page), String(width)).toEqual([]);
    }
  });

  test(`fits narrow windows (${locale})`, async ({ page, server }) => {
    const person = await server.addPerson(100);
    await feedbackOf(person, 5, 'panjang'.repeat(60));
    await open(page, person, locale);
    for (const width of [640, 320]) {
      await page.setViewportSize({ width, height: 800 });
      for (const [view, text] of [
        ['#feedback', 'feedback.mineTitle'],
        ['#account', 'statistics.ask'],
      ] as const) {
        await page.goto(`/${view}`);
        await expect(page.getByRole('heading', { name: t(text) })).toBeVisible();
        expect(await findClipped(page), `${view} ${width}`).toEqual([]);
      }
    }
  });
}
