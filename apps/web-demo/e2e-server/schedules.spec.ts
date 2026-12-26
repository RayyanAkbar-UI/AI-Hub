import { createTranslator } from '@ai-hub/i18n';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  enter,
  expect,
  expectAccessible,
  notice,
  signIn,
  signOut,
  test,
  text,
} from './fixtures.ts';

const RUN_TIMEOUT = { timeout: 20_000 };

/** The wall-clock time in New York, where the browser of the tests is, some minutes from now. */
const soon = (minutes: number): { date: string; time: string } => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    dateStyle: 'short',
    timeStyle: 'short',
    hourCycle: 'h23',
  }).format(Date.now() + minutes * 60_000);
  const [date = '', time = ''] = parts.split(', ');
  return { date, time };
};

for (const locale of ['id', 'en'] as const) {
  const t = createTranslator(locale);
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
  const question = (page: Page) => page.locator('.schedule-questions');
  const entries = (page: Page) => page.evaluate(() => Object.keys(sessionStorage));

  const addSchedule = async (page: Page): Promise<void> => {
    await page.goto('/#workflows/new');
    await page.getByRole('textbox', { name: t('workflow.name') }).fill('Laporan');
    await page.getByRole('textbox', { name: t('workflow.stepTitle') }).fill('L1');
    await page.getByRole('textbox', { name: t('workflow.partText', { number: 1 }) }).fill('Tugas');
    await button(page, t('workflow.save')).click();
    await page.getByRole('link', { name: t('schedule.new') }).click();
    const { date, time } = soon(2);
    await page.getByRole('radio', { name: t('schedule.repeatOnce') }).check();
    await page.getByLabel(t('schedule.date')).fill(date);
    await page.getByLabel(t('schedule.time'), { exact: true }).fill(time);
    await button(page, t('schedule.save')).click();
    await expect(notice(page)).toHaveText(t('schedule.savedNotice'));
  };

  test.describe(`schedules on the server page, ${locale}`, () => {
    test('ask, start one run after a yes, and are in the export with their times', async ({
      page,
      server,
    }) => {
      await page.clock.install();
      await enter(page, server, { locale });
      await addSchedule(page);
      await page.goto('/#chat/new');
      await page.clock.fastForward('02:30');
      await question(page).getByRole('link').click();
      await button(page, t('workflow.check')).click();
      await expectAccessible(page, 'the cost of a planned time');
      await button(page, t('workflow.accept', { credits: 5 })).click();
      await expect(page.getByText(t('workflow.progress', { done: 1, total: 1 }))).toBeVisible(
        RUN_TIMEOUT,
      );
      await expect(page.locator('.credits')).toContainText('95');
      await page.goto('/#schedules');
      await expect(page.locator('.schedule-past')).toContainText(t('schedule.outcomeStarted'));

      await page.goto('/#account');
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        button(page, text[locale].exportData).click(),
      ]);
      const exported = await readFile(await download.path(), 'utf8');
      const found = JSON.parse(exported) as {
        browser: { schedules: unknown[]; occurrences: unknown[] };
      };
      expect(found.browser.schedules).toMatchObject([{ recurrence: { type: 'once' } }]);
      expect(found.browser.occurrences).toMatchObject([{ outcome: 'started' }]);

      const name = text[locale].deleteAccount;
      await button(page, name).click();
      await page.getByRole('dialog').getByRole('button', { name }).click();
      await expect(page.getByText(text[locale].deleted)).toBeVisible();
      expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
      expect(await entries(page)).toEqual([]);
    });

    test('miss a time while nobody was signed in, and leave nothing in the tab', async ({
      page,
      server,
    }) => {
      await page.clock.install();
      const person = await enter(page, server, { locale });
      await addSchedule(page);
      expect(await entries(page)).toEqual([]);
      await signOut(page, locale);
      expect(await entries(page)).toEqual([]);
      await page.clock.fastForward('02:30');
      await signIn(page, person, locale);
      await page.goto('/#schedules');
      await expect(page.locator('.schedule-past')).toContainText(t('schedule.outcomeMissed'));
      await page.goto('/#settings');
      await expect(question(page)).toBeEmpty();
    });
  });
}
