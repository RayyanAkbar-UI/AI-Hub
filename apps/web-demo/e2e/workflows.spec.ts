import AxeBuilder from '@axe-core/playwright';
import { createTranslator } from '@ai-hub/i18n';
import type { Page } from '@playwright/test';
import {
  chooseLanguage,
  chooseTheme,
  expect,
  openView,
  runTask,
  skipIntroduction,
  test,
  type Locale,
} from './fixtures.ts';
import { findClipped } from './layout-checks.ts';
import { changeStored, storedState } from './stored-state.ts';

const RUN_TIMEOUT = { timeout: 20_000 };

const actions = (page: Page, locale: Locale) => {
  const t = createTranslator(locale);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const step = (number: number) => page.locator('.workflow-step').nth(number - 1);
  return {
    t,
    button,
    step,
    status: page.getByRole('status'),
    heading: page.getByRole('heading', { level: 1 }),
    input: page.getByRole('textbox', { name: t('workflow.input') }),
    accept: (credits: number) => button(t('workflow.accept', { credits })),
    done: (done: number, total: number) =>
      expect(page.getByText(t('workflow.progress', { done, total }))).toBeVisible(RUN_TIMEOUT),
    saveExample: async () => {
      await page.goto('/#workflows/example');
      await button(t('workflow.save')).click();
      await expect(page).toHaveURL(/#workflows\/start\//);
    },
    /** A workflow with these steps, each with its title as its text and after the one before. */
    write: async (title: string, kinds: readonly string[]) => {
      await page.goto('/#workflows/new');
      await page.getByRole('textbox', { name: t('workflow.name') }).fill(title);
      for (const [index, kind] of kinds.entries()) {
        if (index > 0) await button(t('workflow.addStep')).click();
        const place = step(index + 1);
        await place.getByRole('textbox', { name: t('workflow.stepTitle') }).fill(`L${index + 1}`);
        await place.getByRole('combobox', { name: t('workflow.stepKind') }).selectOption(kind);
        if (kind === 'approval') continue;
        await place
          .getByRole('textbox', { name: t('workflow.partText', { number: 1 }) })
          .fill(`Tugas ${index + 1}`);
      }
    },
    save: async () => {
      await button(t('workflow.save')).click();
      await expect(page).toHaveURL(/#workflows\/start\//);
    },
    check: async () => {
      await button(t('workflow.check')).click();
      await expect(page.getByRole('heading', { name: t('workflow.planTitle') })).toBeFocused();
    },
  };
};

/** Leaves only these credits in the stored state. The page sees them after a reload. */
const leaveCredits = (page: Page, credits: number): Promise<void> =>
  page.evaluate(
    (simulatedCreditBalance) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('ai-hub-demo');
        open.onerror = () => reject(new Error('open failed'));
        open.onsuccess = () => {
          const change = open.result.transaction('state', 'readwrite');
          const store = change.objectStore('state');
          const read = store.get('current');
          read.onsuccess = () => {
            const state = read.result as object;
            store.put({ ...state, simulatedCreditBalance }, 'current');
          };
          change.onerror = () => reject(new Error('write failed'));
          change.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
    credits,
  );

const expectAccessible = async (page: Page, where: string) => {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html ?? ''}`),
    where,
  ).toEqual([]);
};

for (const locale of ['id', 'en'] as const) {
  test.describe(`workflows, ${locale}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.goto('/');
      await skipIntroduction(page);
      await chooseLanguage(page, locale);
    });

    test('runs the prepared example, stops for a decision and finishes', async ({ page }) => {
      const { t, status, input, accept, done, button, saveExample, check, heading } = actions(
        page,
        locale,
      );
      await page.goto('/#workflows');
      await expect(page.getByText(t('workflow.empty'))).toBeVisible();
      await saveExample();
      await expect(status).toHaveText(t('workflow.savedNotice'));
      await expect(heading).toBeFocused();

      await button(t('workflow.check')).click();
      await expect(page.getByRole('alert')).toHaveText(t('workflow.inputMissing'));
      await expect(input).toBeFocused();
      await input.fill('Kedai kopi keliling');
      await check();
      const planned = page.locator('.workflow-plan-step');
      await expect(planned).toHaveCount(4);
      for (const [index, credits] of [
        [0, 5],
        [1, 15],
        [3, 10],
      ] as const) {
        await expect(planned.nth(index)).toContainText(t('workflow.stepCost', { credits }));
      }
      await planned.first().getByText(t('workflow.showPrompt')).click();
      await expect(planned.first().locator('.workflow-prompt')).toContainText(
        'Kedai kopi keliling',
      );
      await expect(page.getByText(t('workflow.simulated'))).toBeVisible();
      await expect(page.getByText(t('workflow.whileOpen'))).toBeVisible();
      // A plan belongs to its input.
      await input.fill('Kedai kopi keliling 2');
      await expect(planned).toHaveCount(0);
      // The earlier plan fits again, but it does not take the focus from the text.
      await input.press('Backspace');
      await input.press('Backspace');
      await expect(planned).toHaveCount(4);
      await expect(input).toBeFocused();
      await input.press('!');
      await expect(planned).toHaveCount(0);
      await expect(page.locator('.credits')).toContainText(/1[.,]000/);
      await check();
      await accept(30).click();
      await expect(page).toHaveURL(/#workflows\/run\//);
      await done(2, 4);
      await expect(page.getByText(t('workflow.decisionTitle'))).toBeVisible(RUN_TIMEOUT);
      await expect(page.getByText(t('workflow.spent', { used: 20, accepted: 30 }))).toBeVisible();

      // Every other view leads back to it, and it waits as long as it takes.
      const run = new URL(page.url()).hash;
      await openView(page, '#settings');
      await expect(page.locator('.workflow-banner')).toContainText(
        t('workflow.bannerWaiting', { title: t('workflow.exampleName') }),
      );
      await page.getByRole('link', { name: t('workflow.bannerOpen') }).click();
      expect(new URL(page.url()).hash).toBe(run);
      await button(t('workflow.continue')).click();
      await done(4, 4);
      await expect(page.getByText(t('workflow.spent', { used: 30, accepted: 30 }))).toBeVisible();
      await expect(page.locator('.message-assistant')).toHaveCount(5);
      await expect(page.locator('.artifact')).toHaveCount(1);
      await expect(page.locator('.credits')).toContainText('970');

      await page.getByRole('link', { name: t('workflow.toConversation') }).click();
      await expect(page.locator('.message-user')).toHaveCount(3);
      await expect(page.locator('.workflow-banner')).toHaveCount(0);
    });

    test('names a circle, a removed step and empty fields, and saves nothing', async ({ page }) => {
      const { t, button, step, write, save } = actions(page, locale);
      await page.goto('/#workflows/new');
      await button(t('workflow.save')).click();
      const summary = page.locator('.workflow-summary');
      await expect(summary).toBeFocused();
      for (const key of ['faultName', 'faultStepTitle', 'faultText'] as const) {
        await expect(summary).toContainText(t(`workflow.${key}`));
      }
      await expectAccessible(page, 'the faults');

      await write('Uji', ['ask']);
      await expect(summary).toHaveCount(0);
      await button(t('workflow.addStep')).click();
      await expect(step(2).getByRole('textbox', { name: t('workflow.stepTitle') })).toBeFocused();
      await step(2)
        .getByRole('textbox', { name: t('workflow.stepTitle') })
        .fill('L2');
      await step(2).getByRole('textbox', { name: /1/ }).fill('Tugas 2');
      const second = step(1).getByRole('checkbox', {
        name: t('workflow.stepNamed', { number: 2, title: 'L2' }),
      });
      await second.check();
      await expect(summary).toContainText(t('workflow.faultCircle', { steps: '1 → 2' }));
      await second.uncheck();
      await expect(summary).toHaveCount(0);

      await step(2)
        .getByRole('button', { name: t('workflow.addResult') })
        .click();
      const source = step(2).getByRole('combobox', {
        name: t('workflow.partResult', { number: 2 }),
      });
      await expect(source).toBeFocused();
      await source.selectOption({ index: 1 });
      await button(t('workflow.stepRemove', { number: 1 })).click();
      await expect(step(1)).toContainText(t('workflow.faultMissing'));
      await expect(summary).toContainText(t('workflow.faultMissing'));
      await button(t('workflow.save')).click();
      await expect(page).toHaveURL(/#workflows\/new$/);
      await button(t('workflow.partRemove', { part: 2, step: 1 })).click();
      await step(1)
        .getByRole('checkbox', { name: t('workflow.removedStep') })
        .click();
      await expect(step(1).getByRole('heading')).toBeFocused();
      await expect(summary).toHaveCount(0);
      await save();
    });

    test('keeps changes while other views are shown, and asks before it drops them', async ({
      page,
    }) => {
      const { t, button, write, save, heading } = actions(page, locale);
      const name = page.getByRole('textbox', { name: t('workflow.name') });
      await write('Mingguan', ['ask']);
      await expect(page.locator('html')).toHaveAttribute('data-unsaved');
      await page.goto('/#settings');
      await page.goto('/#workflows');
      await page
        .getByRole('link', { name: t('workflow.continueEditing', { title: 'Mingguan' }) })
        .click();
      await expect(name).toHaveValue('Mingguan');
      // Another language and theme change only the words and colors.
      const other = locale === 'id' ? 'en' : 'id';
      await chooseLanguage(page, other);
      await chooseTheme(page, other === 'id' ? 'Terang' : 'Light');
      await expect(page.getByRole('textbox').first()).toHaveValue('Mingguan');
      await chooseLanguage(page, locale);
      await save();
      await expect(page.locator('html')).not.toHaveAttribute('data-unsaved');

      await page.getByRole('link', { name: t('workflow.editTitle') }).click();
      await expect(heading).toHaveText(t('workflow.editTitle'));
      await expect(button(t('workflow.discard'))).toHaveCount(0);
      await name.fill('Bulanan');
      await button(t('workflow.discard')).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: t('workflow.keepEditing') }).click();
      await expect(name).toHaveValue('Bulanan');
      await button(t('workflow.discard')).click();
      await dialog.getByRole('button', { name: t('workflow.discard') }).click();
      await expect(heading).toHaveText(t('nav.workflows'));
      await expect(page.getByText('Mingguan')).toBeVisible();
      await expect(page.getByText('Bulanan')).toHaveCount(0);

      await button(t('workflow.delete', { title: 'Mingguan' })).click();
      await dialog.getByRole('button', { name: t('workflow.deleteConfirm') }).click();
      await expect(page.getByRole('status')).toHaveText(t('workflow.deletedNotice'));
      await expect(page.getByText(t('workflow.empty'))).toBeVisible();
    });

    test('keeps the version of another tab until the person has seen it', async ({ page }) => {
      const { t, button, write, save, status } = actions(page, locale);
      const name = page.getByRole('textbox', { name: t('workflow.name') });
      const titles = async () => (await storedState(page)).workflows.map(({ title }) => title);
      await write('Mingguan', ['ask']);
      await save();
      await page.getByRole('link', { name: t('workflow.editTitle') }).click();
      await name.fill('Bulanan');
      // The other tab saves, and this one has not heard of it when the person presses.
      const { workflows } = await storedState(page);
      await changeStored(page, {
        workflows: workflows.map((item) => ({
          ...item,
          title: 'Tahunan',
          updatedAt: new Date(Date.now() + 1_000).toISOString(),
        })),
      });
      await button(t('workflow.save')).click();
      await expect(status).toHaveText(t('workflow.changedNotice'));
      await expect(page.getByText(t('workflow.changedElsewhere'))).toBeVisible();
      await expect(name).toHaveValue('Bulanan');
      expect(await titles()).toEqual(['Tahunan']);
      await save();
      expect(await titles()).toEqual(['Bulanan']);
    });

    test('goes on after a reload and never pays twice', async ({ page }) => {
      const { t, write, save, check, accept, done } = actions(page, locale);
      await write('Tiga', ['ask', 'compare', 'ask']);
      await save();
      await check();
      await accept(20).click();
      await expect(page).toHaveURL(/#workflows\/run\//);
      for (let completed = 0; completed < 2; completed += 1) {
        await page.reload();
        await done(completed + 1, 3);
      }
      await done(3, 3);
      await expect(page.locator('.message-assistant')).toHaveCount(4);
      await expect(page.locator('.comparison .message')).toHaveCount(2);
      await expect(page.getByText(t('workflow.spent', { used: 20, accepted: 20 }))).toBeVisible();
      await expect(page.locator('.credits')).toContainText('980');
      await page.getByRole('link', { name: t('workflow.toConversation') }).click();
      await expect(page.locator('.message-user')).toHaveCount(3);
    });

    test('ends at a decision or by a stop, and can be deleted', async ({ page }) => {
      const { t, button, write, save, check, accept, status } = actions(page, locale);
      await write('Berhenti', ['approval', 'ask']);
      await save();
      await check();
      await accept(5).click();
      await button(t('workflow.end')).click();
      await expect(page.locator('.page-title')).toContainText(t('workflow.statusCancelled'));
      await expect(page.getByText(t('workflow.statusSkipped'))).toHaveCount(2);
      await expect(page.getByText(t('workflow.spent', { used: 0, accepted: 5 }))).toBeVisible();

      await page.getByRole('link', { name: t('workflow.runAgain') }).click();
      await check();
      await accept(5).click();
      await button(t('workflow.continue')).click();
      await button(t('workflow.stop')).click();
      await expect(page.locator('.page-title')).toContainText(t('workflow.statusCancelled'));
      await expect(page.locator('.credits')).toContainText(/1[.,]000/);

      await button(t('workflow.runDelete')).click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: t('workflow.runDelete') })
        .click();
      await expect(status).toHaveText(t('workflow.runDeleted'));
      await expect(page.locator('.cards li')).toHaveCount(1);
    });

    for (const isRunFirst of [true, false]) {
      const order = isRunFirst ? 'run, then workflow' : 'workflow, then run';
      test(`keeps its words in the conversation after a deletion, and says so first: ${order}`, async ({
        page,
      }) => {
        const { t, button, input, accept, saveExample, check, status } = actions(page, locale);
        const planted = 'Kedai kopi 4711';
        await saveExample();
        await input.fill(planted);
        await check();
        await accept(30).click();
        await button(t('workflow.end')).click(RUN_TIMEOUT);
        await expect(page.locator('.page-title')).toContainText(t('workflow.statusCancelled'));
        const run = page.url();

        const dialog = page.getByRole('dialog');
        const deleteRun = async () => {
          await page.goto(run);
          await button(t('workflow.runDelete')).click();
          await expect(dialog).toContainText(t('workflow.runDeleteBody'));
          await dialog.getByRole('button', { name: t('workflow.runDelete') }).click();
          await expect(status).toHaveText(t('workflow.runDeleted'));
        };
        const deleteWorkflow = async () => {
          await page.goto('/#workflows');
          await button(t('workflow.delete', { title: t('workflow.exampleName') })).click();
          await expect(dialog).toContainText(t('workflow.deleteBody'));
          await dialog.getByRole('button', { name: t('workflow.deleteConfirm') }).click();
          await expect(status).toHaveText(t('workflow.deletedNotice'));
        };
        await (isRunFirst ? deleteRun() : deleteWorkflow());
        await (isRunFirst ? deleteWorkflow() : deleteRun());

        await page.goto('/#conversations');
        await page.locator('main .conversation-list a').click();
        await expect(page.locator('.message-user').first()).toContainText(planted);
      });
    }

    test('that ended before its first task has no conversation, and can be deleted', async ({
      page,
    }) => {
      const { t, button, write, save, check, accept, status } = actions(page, locale);
      await write('Berhenti', ['approval', 'ask']);
      await save();
      await check();
      await accept(5).click();
      await button(t('workflow.end')).click();
      await expect(page.locator('.page-title')).toContainText(t('workflow.statusCancelled'));
      await expect(page.getByRole('link', { name: t('workflow.toConversation') })).toHaveCount(0);
      await button(t('workflow.runDelete')).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText(t('workflow.runDeleteBody'));
      await dialog.getByRole('button', { name: t('workflow.runDelete') }).click();
      await expect(status).toHaveText(t('workflow.runDeleted'));
      await expect(page.locator('.cards li')).toHaveCount(0);
      await page.goto('/#conversations');
      await expect(page.locator('main .conversation-list a')).toHaveCount(0);
    });

    test('says before a conversation is deleted which runs go with it', async ({ page }) => {
      const { t, write, save, check, accept, done } = actions(page, locale);
      await write('Ringkas', ['ask']);
      await save();
      await check();
      await accept(5).click();
      await done(1, 1);
      await page.goto('/#conversations');
      await page
        .locator('main')
        .getByRole('button', { name: /Hapus|Delete/ })
        .click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText(
        t('workflow.withConversation', { count: 1, names: 'Ringkas' }),
      );
      await dialog.getByRole('button', { name: t('history.deleteConfirm') }).click();
      await expect(page.getByRole('status')).toHaveText(t('history.deleted'));
      await page.goto('/#workflows');
      await expect(page.getByText('Ringkas')).toBeVisible();
      await expect(page.locator('.cards li')).toHaveCount(0);
    });

    test('warns if the balance may not be enough', async ({ page }) => {
      const { t, saveExample, input, check } = actions(page, locale);
      await saveExample();
      await input.fill('Kedai');
      await leaveCredits(page, 12);
      await page.reload();
      await input.fill('Kedai');
      await check();
      // One step alone costs more than there is, so nobody can say that it will run.
      await expect(page.getByText(t('workflow.totalUnknown'))).toBeVisible();
      await expect(page.getByRole('button', { name: /30/ })).toHaveCount(0);

      await leaveCredits(page, 16);
      await page.reload();
      await expect(page.locator('.credits')).toContainText('16');
      await input.fill('Kedai');
      await check();
      await expect(page.getByText(t('workflow.aboveBalance', { credits: 16 }))).toBeVisible();
      await page.getByRole('button', { name: t('workflow.accept', { credits: 30 }) }).click();
      // The second step needs more than what is left.
      await expect(page.locator('.page-title')).toContainText(
        t('workflow.statusFailed'),
        RUN_TIMEOUT,
      );
      await expect(page.getByText(t('workflow.failedCredits'))).toBeVisible();
      await expect(page.getByText(t('workflow.spent', { used: 5, accepted: 30 }))).toBeVisible();
      await expect(page.locator('.credits')).toContainText('11');
    });

    for (const isSeen of [true, false]) {
      test(`starts nothing if one step no longer fits the balance, ${isSeen ? 'seen' : 'not seen yet'}`, async ({
        page,
        context,
      }) => {
        const { t, status, saveExample, input, check, accept } = actions(page, locale);
        const blocked = (credits: number) =>
          t('workflow.stepAboveBalance', { needed: 15, credits });
        await saveExample();
        await leaveCredits(page, 16);
        await page.reload();
        await input.fill('Kedai');
        await check();
        // Each step fits, only all of them together do not.
        await expect(page.getByText(t('workflow.aboveBalance', { credits: 16 }))).toBeVisible();
        await expect(accept(30)).toHaveAttribute('aria-disabled', 'false');

        const left = isSeen ? 11 : 14;
        if (isSeen) {
          const other = await context.newPage();
          await openView(other, '#chat/new');
          await runTask(other, locale, 'Lain');
        } else {
          // The page hears nothing of this, and still shows the balance of before.
          await leaveCredits(page, left);
          await expect(page.locator('.credits')).toContainText('16');
          await accept(30).click();
          await expect(status).toHaveText(t('workflow.balanceChanged'));
        }
        await expect(page.locator('.credits')).toContainText(String(left));
        await expect(page.getByRole('alert')).toHaveText(blocked(left));
        await expect(page.getByText(t('workflow.aboveBalance', { credits: left }))).toHaveCount(0);
        await expect(accept(30)).toHaveAttribute('aria-disabled', 'true');
        await expect(accept(30)).toHaveAccessibleDescription(blocked(left));
        await expectAccessible(page, 'a start that is blocked');
        await accept(30).focus();
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(/#workflows\/start\//);

        // A new check names the step.
        await check();
        await expect(page.getByText(t('workflow.totalUnknown'))).toBeVisible();
        await expect(page.locator('.credits')).toContainText(String(left));
        await page.goto('/#workflows');
        await expect(page.locator('a[href*="workflows/start/"]')).toHaveCount(1);
        await expect(page.locator('.cards')).toHaveCount(0);
      });
    }

    test('works by keyboard, with names for everything', async ({ page }) => {
      const { t, step, button } = actions(page, locale);
      await page.goto('/#workflows/example');
      const down = button(t('workflow.stepDown', { number: 1 }));
      await down.focus();
      await page.keyboard.press('Enter');
      // The button moves with its step and keeps the focus.
      await expect(button(t('workflow.stepDown', { number: 2 }))).toBeFocused();
      await expect(step(2)).toContainText(t('workflow.exampleStep1'));
      await button(t('workflow.stepUp', { number: 2 })).press('Enter');
      const up = button(t('workflow.stepUp', { number: 1 }));
      await expect(up).toBeFocused();
      await expect(up).toHaveAttribute('aria-disabled', 'true');
      await up.press('Enter');
      await expect(step(1)).toContainText(t('workflow.exampleStep1'));
      await button(t('workflow.partDown', { part: 1, step: 1 })).press('Enter');
      await expect(button(t('workflow.partDown', { part: 2, step: 1 }))).toBeFocused();
      await expect(step(1).getByRole('textbox', { name: /2/ })).toHaveValue(
        t('workflow.exampleText1'),
      );
    });

    for (const theme of ['dark', 'light'] as const) {
      test(`fits and is accessible on every page, ${theme}`, async ({ page }) => {
        test.setTimeout(60_000);
        const { t, input, accept, check, saveExample } = actions(page, locale);
        if (theme === 'light') await chooseTheme(page, locale === 'id' ? 'Terang' : 'Light');
        const look = async (where: string) => {
          await expectAccessible(page, where);
          for (const width of [1440, 1024, 768, 390, 320]) {
            await page.setViewportSize({ width, height: 800 });
            expect(await findClipped(page), `${where} at ${width}`).toEqual([]);
          }
          await page.setViewportSize({ width: 1280, height: 800 });
        };
        await page.goto('/#workflows/example');
        await page.getByRole('textbox', { name: t('workflow.name') }).fill('Kata'.repeat(20));
        await look('the editor');
        await page.goto('/#workflows');
        await look('the list with a draft');
        await saveExample();
        await input.fill('Masukan'.repeat(60));
        await check();
        for (const item of await page.getByText(t('workflow.showPrompt')).all()) await item.click();
        await look('the plan');
        await accept(30).click();
        await expect(page.getByText(t('workflow.decisionTitle'))).toBeVisible(RUN_TIMEOUT);
        await look('the run');
        await page.goto('/#workflows');
        await look('the list');
      });
    }
  });
}
