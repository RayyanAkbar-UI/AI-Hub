import { createTranslator } from '@ai-hub/i18n';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './support.ts';

/* G5, R14: a planned time asks, and starts exactly once and only after a yes to its cost. */

/** 07:50 in New York, where the browser of the tests is. The schedule is due at 08:00. */
const START = Date.parse('2026-12-28T12:50:00.000Z');
const DUE = Date.parse('2026-12-28T13:00:00.000Z');
const DAY_MS = 86_400_000;
const RUN_TIMEOUT = { timeout: 20_000 };

interface Stored {
  readonly schedules: readonly { readonly id: string }[];
  readonly occurrences: readonly { readonly dueAt: string; readonly outcome: string }[];
  readonly workflowRuns: readonly unknown[];
}

const stored = (page: Page): Promise<Stored> =>
  page.evaluate(
    () =>
      new Promise<Stored>((resolve, reject) => {
        const open = indexedDB.open('ai-hub-demo');
        open.onerror = () => reject(new Error('open failed'));
        open.onsuccess = () => {
          const read = open.result.transaction('state').objectStore('state').get('current');
          read.onerror = () => reject(new Error('read failed'));
          read.onsuccess = () => {
            resolve(read.result as Stored);
            open.result.close();
          };
        };
      }),
  );

/** The page gives its database five seconds to open. A clock that jumps meanwhile ends that. */
const settle = async (page: Page): Promise<void> => {
  await expect(page.locator('.credits')).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-unsaved');
  await stored(page);
};

const openAt = async (context: BrowserContext, time: number): Promise<Page> => {
  const page = await context.newPage();
  await page.clock.install({ time });
  await page.goto('/#settings');
  await settle(page);
  return page;
};

const tabTo = async (page: Page, name: string): Promise<void> => {
  const isThere = (): Promise<boolean> =>
    page.evaluate((wanted) => {
      const { activeElement } = document;
      const labels = (activeElement as HTMLInputElement | null)?.labels?.[0]?.textContent;
      return [activeElement?.getAttribute('aria-label'), labels, activeElement?.textContent].some(
        (text) => text?.trim().startsWith(wanted),
      );
    }, name);
  for (let count = 0; count < 80; count += 1) {
    await page.keyboard.press('Tab');
    if (await isThere()) return;
  }
  throw new Error(`The keyboard does not reach "${name}".`);
};

/** The page moves the focus to its heading just after it is shown. A key pressed before is lost. */
const arrive = (page: Page, title: string): Promise<void> =>
  expect(page.getByRole('heading', { level: 1, name: title })).toBeFocused();

for (const locale of ['id', 'en'] as const) {
  const t = createTranslator(locale);

  const setUp = async (page: Page): Promise<void> => {
    await page.clock.install({ time: START });
    await page.goto('/#settings');
    await page
      .getByRole('banner')
      .getByRole('radio', { name: locale === 'id' ? 'Bahasa Indonesia' : 'English' })
      .check();
    await page.goto('/#workflows/new');
    await page.getByRole('textbox', { name: t('workflow.name') }).fill('Laporan');
    const step = page.locator('.workflow-step').first();
    await step.getByRole('textbox', { name: t('workflow.stepTitle') }).fill('L1');
    await step
      .getByRole('textbox', { name: t('workflow.partText', { number: 1 }) })
      .fill('Ringkas');
    await page.getByRole('button', { name: t('workflow.save'), exact: true }).click();
    await expect(page).toHaveURL(/#workflows\/start\//);
  };

  const addSchedule = async (page: Page): Promise<void> => {
    await page.goto('/#schedules/new');
    await page.getByRole('button', { name: t('schedule.save'), exact: true }).click();
    await expect(page.getByRole('status')).toHaveText(t('schedule.savedNotice'));
    await settle(page);
  };

  test.describe(`a planned time, ${locale}`, () => {
    test('is created, answered and run with the keyboard alone', async ({ page }) => {
      await setUp(page);
      await page.goto('/#schedules');
      await arrive(page, t('nav.schedules'));
      await tabTo(page, t('schedule.new'));
      await page.keyboard.press('Enter');
      await arrive(page, t('schedule.new'));
      await tabTo(page, t('schedule.save'));
      await page.keyboard.press('Enter');
      await expect(page.getByRole('status')).toHaveText(t('schedule.savedNotice'));
      await settle(page);
      await page.clock.fastForward('10:30');
      await expect(page.getByText(t('schedule.waiting')).first()).toBeVisible();
      await tabTo(page, t('schedule.run'));
      await page.keyboard.press('Enter');
      await arrive(page, t('workflow.startTitle', { title: 'Laporan' }));
      await tabTo(page, t('workflow.check'));
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { name: t('workflow.planTitle') })).toBeFocused();
      expect((await stored(page)).workflowRuns).toHaveLength(0);
      await tabTo(page, t('workflow.accept', { credits: 5 }));
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/#workflows\/run\//);
      await expect(page.locator('.credits')).toContainText('995', RUN_TIMEOUT);
    });

    test('starts nothing for a week without an answer', async ({ page }) => {
      await setUp(page);
      await addSchedule(page);
      await page.goto('/#settings');
      await page.clock.fastForward('10:30');
      await expect(page.locator('.schedule-questions').getByRole('link')).toBeVisible();
      for (let day = 1; day <= 7; day += 1) {
        await settle(page);
        await page.clock.fastForward(DAY_MS);
        await expect
          .poll(async () => (await stored(page)).occurrences.length)
          .toBeGreaterThanOrEqual(day);
      }
      const { occurrences, workflowRuns } = await stored(page);
      expect(new Set(occurrences.map(({ outcome }) => outcome))).toEqual(new Set(['missed']));
      expect(new Set(occurrences.map(({ dueAt }) => dueAt)).size).toBe(occurrences.length);
      expect(workflowRuns).toHaveLength(0);
      await expect(page.locator('.credits')).toContainText(locale === 'id' ? '1.000' : '1,000');
    });

    test('cannot be run before its time by its address', async ({ page }) => {
      await setUp(page);
      await addSchedule(page);
      const id = (await stored(page)).schedules[0]?.id ?? '';
      for (const time of [DUE, DUE + 1, DUE + DAY_MS, DUE - DAY_MS, 0, 99_999_999_999_999]) {
        await page.goto(`/#schedules/due/${id}/${time}`);
        await expect(page.getByText(t('schedule.dueClosed')), String(time)).toBeVisible();
        await expect(page.getByRole('button', { name: t('workflow.check') })).toHaveCount(0);
      }
      await page.goto(`/#schedules/due/unknown/${DUE}`);
      await expect(page.getByText(t('schedule.missing'))).toBeVisible();
      expect(await stored(page)).toMatchObject({ occurrences: [], workflowRuns: [] });
    });

    test('is decided once by six tabs, whose clocks differ', async ({ page, context }) => {
      test.setTimeout(90_000);
      await setUp(page);
      await addSchedule(page);
      await page.goto('/#settings');
      const others: Page[] = [];
      for (const offset of [0, 60, 120, 240, 480]) {
        others.push(await openAt(context, START + offset * 1_000));
      }
      const tabs = [page, ...others];
      for (const tab of tabs) {
        await settle(tab);
        await tab.clock.fastForward('10:30');
        await expect(tab.locator('.schedule-questions').getByRole('link')).toBeVisible();
      }
      // The last one skips, the others have seen the cost.
      const accepting = tabs.slice(0, -1);
      for (const tab of accepting) {
        await tab.locator('.schedule-questions').getByRole('link').click();
        await tab.getByRole('button', { name: t('workflow.check'), exact: true }).click();
        await expect(tab.getByRole('heading', { name: t('workflow.planTitle') })).toBeFocused();
      }
      const press = (tab: Page, name: string | RegExp): Promise<void> =>
        tab
          .getByRole('button', { name })
          .click({ timeout: 5_000 })
          .catch(() => undefined);
      await Promise.all([
        ...accepting.map((tab) => press(tab, t('workflow.accept', { credits: 5 }))),
        press(tabs.at(-1) ?? page, new RegExp(`^${t('schedule.skip')}`)),
      ]);
      await expect.poll(async () => (await stored(page)).occurrences.length).toBe(1);
      const { occurrences, workflowRuns } = await stored(page);
      const isStarted = occurrences[0]?.outcome === 'started';
      expect(workflowRuns).toHaveLength(isStarted ? 1 : 0);
      const left = isStarted ? '995' : locale === 'id' ? '1.000' : '1,000';
      for (const tab of tabs) {
        await expect(tab.locator('.credits')).toContainText(left, RUN_TIMEOUT);
      }
      expect((await stored(page)).occurrences).toHaveLength(1);
    });
  });
}
