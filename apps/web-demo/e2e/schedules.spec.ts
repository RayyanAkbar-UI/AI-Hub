import AxeBuilder from '@axe-core/playwright';
import { createTranslator } from '@ai-hub/i18n';
import type { Page } from '@playwright/test';
import { chooseLanguage, expect, skipIntroduction, test, type Locale } from './fixtures.ts';
import { findClipped } from './layout-checks.ts';

const RUN_TIMEOUT = { timeout: 20_000 };
/** 07:50 in New York, where the browser of the tests is. */
const START = new Date('2026-12-28T12:50:00.000Z');
/** 08:00 there. */
const DUE = Date.parse('2026-12-28T13:00:00.000Z');
const DAY_MS = 86_400_000;

type Stored = Record<string, unknown> & {
  readonly epoch: string;
  readonly schedules: Record<string, unknown>[];
  readonly occurrences: { readonly dueAt: string; readonly outcome: string }[];
  readonly workflowRuns: unknown[];
};

const storedState = (page: Page): Promise<Stored> =>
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

/** Changes the stored state, and no page hears of it. */
const changeStored = (page: Page, change: Record<string, unknown>): Promise<void> =>
  page.evaluate(
    (given) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('ai-hub-demo');
        open.onerror = () => reject(new Error('open failed'));
        open.onsuccess = () => {
          const write = open.result.transaction('state', 'readwrite');
          const store = write.objectStore('state');
          const read = store.get('current');
          read.onsuccess = () => store.put({ ...(read.result as object), ...given }, 'current');
          write.onerror = () => reject(new Error('write failed'));
          write.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
    change,
  );

const expectAccessible = async (page: Page, where: string) => {
  // A color that still changes to another theme has a contrast of its own.
  await page.evaluate(() => Promise.all(document.getAnimations().map((item) => item.finished)));
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html ?? ''}`),
    where,
  ).toEqual([]);
};

const actions = (page: Page, locale: Locale) => {
  const t = createTranslator(locale);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const question = page.locator('.schedule-questions');
  const past = page.locator('.schedule-past');
  return {
    t,
    button,
    question,
    past,
    items: page.locator('.schedule-item'),
    status: page.getByRole('status'),
    heading: page.getByRole('heading', { level: 1 }),
    seeCost: question.getByRole('link'),
    skip: page.getByRole('button', { name: new RegExp(`^${t('schedule.skip')}`) }),
    accept: button(t('workflow.accept', { credits: 5 })),
    addWorkflow: async (title: string, withInput = false) => {
      await page.goto('/#workflows/new');
      await page.getByRole('textbox', { name: t('workflow.name') }).fill(title);
      const step = page.locator('.workflow-step').first();
      await step.getByRole('textbox', { name: t('workflow.stepTitle') }).fill('L1');
      await step
        .getByRole('textbox', { name: t('workflow.partText', { number: 1 }) })
        .fill('Tugas');
      if (withInput) await step.getByRole('button', { name: t('workflow.addInput') }).click();
      await button(t('workflow.save')).click();
      await expect(page).toHaveURL(/#workflows\/start\//);
    },
    /** Every day at 08:00 in New York, unless `fill` chooses something else. */
    addSchedule: async (fill?: () => Promise<unknown>) => {
      await page.goto('/#schedules/new');
      await fill?.();
      await button(t('schedule.save')).click();
      await expect(page.getByRole('status')).toHaveText(t('schedule.savedNotice'));
    },
    comes: async () => {
      // The page gives the database five seconds to open. A clock that jumps meanwhile ends that.
      await expect(page.locator('html')).not.toHaveAttribute('data-unsaved');
      await storedState(page);
      await page.clock.fastForward('10:30');
      await expect(question.getByRole('link')).toBeVisible();
    },
    check: async () => {
      await button(t('workflow.check')).click();
      await expect(page.getByRole('heading', { name: t('workflow.planTitle') })).toBeFocused();
    },
  };
};

for (const locale of ['id', 'en'] as const) {
  test.describe(`schedules, ${locale}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.clock.install({ time: START });
      await page.goto('/');
      await skipIntroduction(page);
      await chooseLanguage(page, locale);
    });

    test('are created with a preview, changed, switched off and deleted', async ({ page }) => {
      const { t, button, items, status, heading, addWorkflow } = actions(page, locale);
      const summary = page.locator('.workflow-summary');
      const preview = page.locator('.schedule-preview');
      await page.goto('/#schedules');
      await expect(page.getByText(t('schedule.never'))).toBeVisible();
      await expect(page.getByText(t('schedule.needsWorkflow'))).toBeVisible();
      await addWorkflow('Laporan', true);

      await page.getByRole('link', { name: t('schedule.new') }).click();
      await expect(heading).toHaveText(t('schedule.new'));
      await expect(page.getByText(t('schedule.never'))).toBeVisible();
      await expect(preview.getByRole('listitem')).toHaveCount(5);
      await expect(preview).toContainText('America/New_York');
      await expect(preview.locator('li .helper')).toHaveCount(0);
      const zone = page.getByRole('combobox', { name: t('schedule.timeZone') });
      await zone.selectOption('Asia/Jakarta');
      await expect(preview).toContainText(
        locale === 'id' ? 'Waktu Indonesia Barat' : 'Western Indonesia Time',
      );
      // 08:00 in Jakarta is 20:00 of the day before in New York.
      await expect(preview.locator('li .helper').first()).toContainText(
        locale === 'id' ? /28 Des.*20\.00/ : /Dec 28.*08:00 PM/,
      );

      await page.getByRole('radio', { name: t('schedule.repeatWeekly') }).check();
      await expect(preview).toContainText(t('schedule.previewWait'));
      await button(t('schedule.save')).click();
      await expect(summary).toBeFocused();
      await expect(summary).toContainText(t('schedule.faultInput'));
      await expectAccessible(page, 'the faults');
      await summary.getByRole('button', { name: t('schedule.faultDays') }).click();
      await expect(page.getByRole('checkbox').first()).toBeFocused();
      await page.keyboard.press('Space');
      await page.getByRole('checkbox').nth(4).check();
      await page.getByRole('textbox', { name: t('workflow.input') }).fill('Kedai kopi');
      await expect(summary).toHaveCount(0);

      await page.getByRole('radio', { name: t('schedule.repeatOnce') }).check();
      await page.getByLabel(t('schedule.date')).fill('2026-12-28');
      await expect(preview).toContainText(t('schedule.noNext'));
      await expect(summary).toContainText(t('schedule.faultPast'));
      await page.getByRole('radio', { name: t('schedule.repeatWeekly') }).check();
      await expect(page.locator('html')).toHaveAttribute('data-unsaved');
      await button(t('schedule.save')).click();
      await expect(status).toHaveText(t('schedule.savedNotice'));
      await expect(heading).toBeFocused();
      await expect(page.locator('html')).not.toHaveAttribute('data-unsaved');
      await expect(items).toContainText(
        locale === 'id'
          ? 'Setiap Senin dan Jumat pukul 08.00'
          : 'Every Monday and Friday at 08:00 AM',
      );
      await expect(items).toContainText('Asia/Jakarta');
      await expect(items).toContainText(locale === 'id' ? '1 Jan 2027' : 'Jan 1, 2027');

      await items.getByRole('button', { name: t('schedule.turnOff') }).click();
      await expect(status).toHaveText(t('schedule.turnedOff'));
      await expect(items).toContainText(t('schedule.off'));
      await items.getByRole('button', { name: t('schedule.turnOn') }).click();
      await expect(status).toHaveText(t('schedule.turnedOn'));

      await items.getByRole('link').click();
      await expect(heading).toHaveText(t('schedule.edit'));
      await expect(page.getByRole('textbox', { name: t('workflow.input') })).toHaveValue(
        'Kedai kopi',
      );
      await page.getByLabel(t('schedule.time'), { exact: true }).fill('17:30');
      // It stays while other views are shown.
      await page.goto('/#schedules');
      await page
        .getByRole('link', { name: t('workflow.continueEditing', { title: 'Laporan' }) })
        .click();
      await expect(page.getByLabel(t('schedule.time'), { exact: true })).toHaveValue('17:30');
      await button(t('schedule.save')).click();
      await expect(items).toContainText(locale === 'id' ? '17.30' : '05:30 PM');

      await items.getByRole('button', { name: t('schedule.delete') }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText(t('schedule.deleteBody'));
      await dialog.getByRole('button', { name: t('schedule.delete') }).click();
      await expect(status).toHaveText(t('schedule.deletedNotice'));
      await expect(items).toHaveCount(0);
    });

    test('ask without taking the focus, and start only after the cost was accepted', async ({
      page,
    }) => {
      const { t, addWorkflow, addSchedule, question, seeCost, comes, check, accept, past } =
        actions(page, locale);
      await addWorkflow('Laporan');
      await addSchedule();
      await page.goto('/#chat/new');
      const text = page.getByRole('textbox');
      await text.click();
      await text.pressSequentially('Halo ');
      await comes();
      await expect(text).toBeFocused();
      await text.pressSequentially('dunia');
      await expect(text).toHaveValue('Halo dunia');
      await expect(question).toContainText('Laporan');
      await expect(question).toContainText(locale === 'id' ? '08.00' : '08:00 AM');
      await expectAccessible(page, 'a question');

      await seeCost.click();
      await expect(question).toBeEmpty();
      await check();
      // Without a yes nothing is decided.
      await page.goto('/#settings');
      await expect(seeCost).toBeVisible();
      expect(await storedState(page)).toMatchObject({ workflowRuns: [], occurrences: [] });

      await seeCost.click();
      await check();
      await accept.click();
      await expect(page).toHaveURL(/#workflows\/run\//);
      await expect(page.getByText(t('workflow.progress', { done: 1, total: 1 }))).toBeVisible(
        RUN_TIMEOUT,
      );
      await expect(page.locator('.credits')).toContainText('995');
      await expect(question).toBeEmpty();
      const run = new URL(page.url()).hash;
      await page.goto('/#schedules');
      await expect(past).toHaveCount(1);
      await expect(past).toContainText(t('schedule.outcomeStarted'));
      await past.getByRole('link').click();
      expect(new URL(page.url()).hash).toBe(run);
      await page.getByRole('button', { name: t('workflow.runDelete') }).click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: t('workflow.runDelete') })
        .click();
      await expect(page.getByRole('status')).toHaveText(t('workflow.runDeleted'));
      await page.goto('/#schedules');
      await expect(past).toContainText(t('schedule.runGone'));
      await expectAccessible(page, 'the list');
    });

    test('are skipped once, also if the clock is set back later', async ({ page }) => {
      const { t, addWorkflow, addSchedule, question, comes, skip, status, past, heading } = actions(
        page,
        locale,
      );
      await addWorkflow('Laporan');
      await addSchedule();
      await page.goto('/#settings');
      await comes();
      await skip.focus();
      await page.keyboard.press('Enter');
      await expect(status).toHaveText(t('schedule.skippedNotice'));
      await expect(heading).toBeFocused();
      await expect(question).toBeEmpty();

      await page.clock.setSystemTime(START);
      await page.clock.fastForward('10:30');
      await page.goto('/#schedules');
      await expect(past).toHaveCount(1);
      await expect(past).toContainText(t('schedule.outcomeSkipped'));
      await page.goto('/#settings');
      await expect(question).toBeEmpty();
    });

    test('come back after a reload, and are missed after a longer time', async ({ page }) => {
      const { t, addWorkflow, addSchedule, question, comes, seeCost, past } = actions(page, locale);
      await addWorkflow('Laporan');
      await addSchedule();
      await page.goto('/#settings');
      await comes();
      await page.reload();
      await expect(seeCost).toBeVisible();
      expect(await page.evaluate(() => sessionStorage.length)).toBe(0);

      await page.goto('about:blank');
      await page.clock.fastForward('01:00');
      await page.goto('/#schedules');
      await expect(past).toContainText(t('schedule.outcomeMissed'));
      await page.goto('/#settings');
      await expect(question).toBeEmpty();
    });

    for (const how of ['off', 'edit'] as const) {
      test(`list an open time as missed after a change: ${how}`, async ({ page }) => {
        const { t, button, addWorkflow, addSchedule, comes, items, past } = actions(page, locale);
        await addWorkflow('Laporan');
        await addSchedule();
        await page.goto('/#settings');
        await comes();
        await page.goto('/#schedules');
        await expect(items).toContainText(t('schedule.openWarning'));
        if (how === 'off') {
          await items.getByRole('button', { name: t('schedule.turnOff') }).click();
        } else {
          await items.getByRole('link', { name: t('schedule.edit') }).click();
          await expect(page.getByText(t('schedule.openWarning'))).toBeVisible();
          await page.getByLabel(t('schedule.time'), { exact: true }).fill('09:00');
          await button(t('schedule.save')).click();
        }
        await expect(past).toHaveCount(1);
        await expect(past).toContainText(t('schedule.outcomeMissed'));
        await expect(items).not.toContainText(t('schedule.waiting'));
      });
    }

    test('start once in two tabs that show the same question', async ({ page, context }) => {
      const { addWorkflow, addSchedule } = actions(page, locale);
      await addWorkflow('Laporan');
      await addSchedule();
      await page.goto('/#settings');
      const { epoch } = await storedState(page);
      const other = await context.newPage();
      await other.clock.install({ time: START });
      // As if the browser had copied the tab while it was loading.
      await other.addInitScript(
        ([copied, at]) => {
          if (sessionStorage.length > 0 || Reflect.has(globalThis, 'isCopied')) return;
          Object.assign(globalThis, { isCopied: true });
          const kept = { epoch: copied, openSince: at, leftAt: at };
          sessionStorage.setItem('ai-hub.open-since', JSON.stringify(kept));
        },
        [epoch, START.toISOString()] as const,
      );
      await other.goto('/#settings');
      await expect(other.locator('.credits')).toBeVisible();
      const tabs = [actions(page, locale), actions(other, locale)] as const;
      for (const tab of tabs) {
        await tab.comes();
        await tab.seeCost.click();
        await tab.check();
      }
      await Promise.all(
        tabs.map(({ accept }) => accept.click({ timeout: 5_000 }).catch(() => undefined)),
      );
      await expect(page.locator('.credits')).toContainText('995', RUN_TIMEOUT);
      await expect(other.locator('.credits')).toContainText('995');
      const { workflowRuns, occurrences } = await storedState(page);
      expect(workflowRuns).toHaveLength(1);
      expect(occurrences).toMatchObject([{ outcome: 'started' }]);
    });

    const refusals: readonly [
      name: string,
      key: Parameters<ReturnType<typeof createTranslator>>[0],
      change: (page: Page) => Promise<void>,
    ][] = [
      [
        'a later time has come',
        'schedule.superseded',
        (page) => page.clock.setSystemTime(DUE + DAY_MS + 1_000),
      ],
      [
        'it was decided',
        'schedule.alreadyDecided',
        async (page) => {
          const { schedules } = await storedState(page);
          const openAfter = new Date(DUE).toISOString();
          await changeStored(page, { schedules: schedules.map((s) => ({ ...s, openAfter })) });
        },
      ],
      [
        'it was switched off',
        'schedule.changedNotice',
        async (page) => {
          const { schedules } = await storedState(page);
          await changeStored(page, {
            schedules: schedules.map((s) => ({ ...s, isActive: false })),
          });
        },
      ],
      [
        'it was deleted',
        'schedule.goneNotice',
        (page) => changeStored(page, { schedules: [], occurrences: [] }),
      ],
    ];
    for (const [name, key, change] of refusals) {
      for (const answer of ['accept', 'skip'] as const) {
        test(`say why ${answer} was refused if ${name}`, async ({ page }) => {
          const tab = actions(page, locale);
          await tab.addWorkflow('Laporan');
          await tab.addSchedule();
          await page.goto('/#settings');
          await tab.comes();
          await tab.seeCost.click();
          await tab.check();
          await change(page);
          await tab[answer].click();
          // The start reads the balance first, and the page can record the missed time meanwhile.
          const isRecorded = key === 'schedule.superseded' && answer === 'accept';
          await expect(tab.status).toHaveText(
            new RegExp(
              [key, ...(isRecorded ? ['schedule.alreadyDecided' as const] : [])]
                .map((text) => tab.t(text as 'schedule.superseded'))
                .join('|'),
            ),
          );
          expect((await storedState(page)).workflowRuns).toEqual([]);
          await expect(page.locator('.credits')).toContainText(/1[.,]000/);
        });
      }
    }

    test('keep the edit or the deletion of a tab that was faster', async ({ page }) => {
      const { t, button, items, status, addWorkflow, addSchedule } = actions(page, locale);
      await addWorkflow('Laporan', true);
      await addSchedule(() =>
        page.getByRole('textbox', { name: t('workflow.input') }).fill('Dari tab ini'),
      );
      const input = page.getByRole('textbox', { name: t('workflow.input') });
      const time = page.getByLabel(t('schedule.time'), { exact: true });
      const theirs = async (text: string, updatedAt: string) => {
        await expect(page.locator('html')).not.toHaveAttribute('data-unsaved');
        const { schedules } = await storedState(page);
        await changeStored(page, {
          schedules: schedules.map((item) => ({ ...item, input: text, updatedAt })),
        });
      };

      // The other tab saves its edit, and this one has not heard of it when the person presses.
      await theirs('Dari tab lain', '2026-12-28T12:51:00.000Z');
      await items.getByRole('button', { name: t('schedule.turnOff') }).click();
      await expect(status).toHaveText(t('schedule.turnedOff'));
      expect((await storedState(page)).schedules).toMatchObject([
        { input: 'Dari tab lain', isActive: false },
      ]);

      // The editor stops first, shows that there is another version, and then replaces it.
      await items.getByRole('link').click();
      await expect(input).toHaveValue('Dari tab lain');
      await time.fill('17:30');
      const { schedules } = await storedState(page);
      await changeStored(page, {
        schedules: schedules.map((item) => ({
          ...item,
          input: 'Lebih baru',
          updatedAt: '2026-12-28T12:52:00.000Z',
        })),
      });
      const notice = page.getByText(t('schedule.changedElsewhere'));
      await expect(notice).toHaveCount(0);
      await button(t('schedule.save')).click();
      await expect(status).toHaveText(t('schedule.changedNotice'));
      await expect(notice).toBeVisible();
      expect((await storedState(page)).schedules).toMatchObject([{ input: 'Lebih baru' }]);
      await button(t('schedule.save')).click();
      await expect(status).toHaveText(t('schedule.savedNotice'));
      expect((await storedState(page)).schedules).toMatchObject([
        { input: 'Dari tab lain', time: '17:30' },
      ]);

      // The other tab deletes it.
      await changeStored(page, { schedules: [] });
      await items.getByRole('button', { name: t('schedule.turnOn') }).click();
      await expect(status).toHaveText(t('schedule.goneNotice'));
      expect((await storedState(page)).schedules).toEqual([]);
    });

    test('go with their workflow, which says so before, and with a reset', async ({ page }) => {
      const { t, button, addWorkflow, addSchedule, comes, skip, items } = actions(page, locale);
      const dialog = page.getByRole('dialog');
      await addWorkflow('Laporan');
      await addSchedule();
      await page.goto('/#settings');
      await comes();
      await skip.click();
      await page.goto('/#workflows');
      await button(t('workflow.delete', { title: 'Laporan' })).click();
      await expect(dialog).toContainText(
        t('schedule.withWorkflow', {
          count: 1,
          names: t('schedule.daily', { time: locale === 'id' ? '08.00' : '08:00 AM' }),
        }),
      );
      await dialog.getByRole('button', { name: t('workflow.deleteConfirm') }).click();
      await page.goto('/#schedules');
      await expect(items).toHaveCount(0);
      expect(await storedState(page)).toMatchObject({ schedules: [], occurrences: [] });

      await addWorkflow('Baru');
      await addSchedule();
      await page.goto('/#settings');
      await button(t('reset.action')).click();
      await dialog.getByRole('button', { name: t('reset.confirm') }).click();
      await expect
        .poll(() => storedState(page))
        .toMatchObject({ schedules: [], occurrences: [], workflows: [] });
    });

    test('fit every width in both themes, with long names and an open time', async ({ page }) => {
      test.setTimeout(60_000);
      const { t, addWorkflow, addSchedule, comes, seeCost, check, items } = actions(page, locale);
      await addWorkflow('Laporan'.repeat(11), true);
      await addSchedule(() =>
        page.getByRole('textbox', { name: t('workflow.input') }).fill('Masukan'.repeat(40)),
      );
      await page.goto('/#settings');
      await comes();
      const theme = locale === 'id' ? ['Gelap', 'Terang'] : ['Dark', 'Light'];
      const fits = async (where: string) => {
        for (const width of [320, 390, 768, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          expect(await findClipped(page), `${where} at ${width}`).toEqual([]);
        }
        for (const name of theme) {
          // The settings have the same choice once more.
          await page.getByRole('radio', { name }).first().check();
          await expectAccessible(page, `${where}, ${name}`);
        }
      };
      await fits('a question');
      await seeCost.click();
      await check();
      await fits('the cost');
      await page.goto('/#schedules');
      await expect(items).toContainText(t('schedule.waiting'));
      await fits('the list');
      await page.goto('/#schedules/new');
      await page.getByRole('radio', { name: t('schedule.repeatWeekly') }).check();
      await page.getByRole('checkbox').first().check();
      await fits('the editor');
    });
  });
}
