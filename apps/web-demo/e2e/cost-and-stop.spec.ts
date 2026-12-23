import { createTranslator } from '@ai-hub/i18n';
import type { Page } from '@playwright/test';
import {
  chooseLanguage,
  expect,
  holdAnswers,
  release,
  skipIntroduction,
  test,
  text,
} from './fixtures.ts';

const status = (page: Page) => page.getByRole('status');

/**
 * Lets the database answer reads only when the test allows it. Every estimate reads the stored
 * state first, so this delays estimates. Reads of a transaction that writes are never held.
 */
const holdEstimates = async (page: Page) => {
  await page.addInitScript(() => {
    const reads: (() => void)[] = [];
    let holding = false;
    const descriptor = Object.getOwnPropertyDescriptor(
      IDBTransaction.prototype,
      'oncomplete',
    ) as PropertyDescriptor;
    Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {
      ...descriptor,
      set(this: IDBTransaction, handler: ((event: Event) => void) | null) {
        const isRead = this.mode === 'readonly';
        descriptor.set?.call(
          this,
          handler &&
            ((event: Event) => {
              if (holding && isRead) reads.push(() => handler.call(this, event));
              else handler.call(this, event);
            }),
        );
      },
    });
    Object.assign(globalThis, {
      hold: (value: boolean) => {
        holding = value;
        if (!value) for (const read of reads.splice(0)) read();
      },
    });
  });
};
const hold = (page: Page, value: boolean) =>
  page.evaluate(
    (next) => (globalThis as unknown as { hold: (value: boolean) => void }).hold(next),
    value,
  );

for (const locale of ['id', 'en'] as const) {
  const t = createTranslator(locale);
  const full = text[locale].balance(locale === 'id' ? '1.000' : '1,000');
  const start = (page: Page) => page.getByRole('button', { name: t('run.start') });
  const prompt = (page: Page) => page.getByRole('textbox', { name: t('composer.promptLabel') });

  test.describe(`cost before a start, ${locale}`, () => {
    test.beforeEach(async ({ page }) => {
      await holdEstimates(page);
      await page.goto('/');
      await skipIntroduction(page);
      await chooseLanguage(page, locale);
    });

    test('a changed format hides the old cost and cannot start before the new one', async ({
      page,
    }) => {
      await page.goto('/#studio');
      const line = page.locator('.estimate');
      await expect(line).toHaveText(t('billing.estimate', { credits: 15 }));
      await prompt(page).fill('Poster');
      await hold(page, true);
      const format = page.getByRole('combobox', { name: t('composer.format') });
      await format.selectOption('video');
      await expect(line).toHaveText(t('billing.estimateLoading'));
      // Back to the choice whose cost is known, and away again.
      await format.selectOption('image');
      await expect(line).toHaveText(t('billing.estimate', { credits: 15 }));
      await format.selectOption('video');
      await expect(line).toHaveText(t('billing.estimateLoading'));
      await prompt(page).press('Enter');
      await expect(status(page)).toHaveText(t('run.running'));
      await expect(line).toHaveText(t('billing.estimateLoading'));

      await hold(page, false);
      // It costs more than the screen has ever shown, so the person has to agree first.
      await expect(status(page)).toHaveText(t('billing.estimateChanged', { credits: 25 }));
      await expect(line).toHaveText(t('billing.estimate', { credits: 25 }));
      await expect(page.locator('.message')).toHaveCount(0);
      await expect(prompt(page)).toHaveValue('Poster');
      await expect(page.locator('.credits')).toHaveText(full);
      await start(page).click();
      await expect(status(page)).toHaveText(t('run.completed', { credits: 25 }), {
        timeout: 15_000,
      });
    });

    test('a changed way to answer cannot start at the cost of the old one', async ({ page }) => {
      await page.goto('/#chat/new');
      const line = page.locator('.estimate');
      await expect(line).toHaveText(t('billing.estimate', { credits: 5 }));
      await prompt(page).fill('Halo');
      await hold(page, true);
      await page.getByRole('radio', { name: t('composer.modeCouncil') }).check();
      await expect(line).toHaveText(t('billing.estimateLoading'));
      await start(page).click();
      await hold(page, false);
      await expect(status(page)).toHaveText(t('billing.estimateChanged', { credits: 15 }));
      await expect(page.locator('.message')).toHaveCount(0);
      await expect(page.locator('.credits')).toHaveText(full);
      await expect(line).toHaveText(t('billing.estimate', { credits: 15 }));
      await prompt(page).press('Enter');
      await expect(status(page)).toHaveText(t('run.completed', { credits: 15 }), {
        timeout: 15_000,
      });
    });

    test('a start that is not more expensive needs no second press', async ({ page }) => {
      await page.goto('/#chat/new');
      const line = page.locator('.estimate');
      await page.getByRole('radio', { name: t('composer.modeCouncil') }).check();
      await expect(line).toHaveText(t('billing.estimate', { credits: 15 }));
      await prompt(page).fill('Halo');
      await hold(page, true);
      await page.getByRole('radio', { name: t('composer.modeAsk') }).check();
      await prompt(page).press('Enter');
      await hold(page, false);
      await expect(status(page)).toHaveText(t('run.completed', { credits: 5 }));
    });

    test('answering again also has the shown cost as its limit', async ({ page }) => {
      await prompt(page).fill('Halo');
      await start(page).click();
      await expect(status(page)).toHaveText(t('run.completed', { credits: 5 }));
      await hold(page, true);
      await page.getByLabel('Model').selectOption({ label: 'Mock Model B' });
      await expect(page.locator('.estimate')).toHaveText(t('billing.estimateLoading'));
      await page.getByRole('button', { name: t('run.again') }).click();
      await expect(page.locator('.message-assistant')).toHaveCount(1);
      await hold(page, false);
      await expect(page.locator('.message-assistant')).toHaveCount(2);
      await expect(status(page)).toHaveText(t('run.completed', { credits: 5 }));
    });

    test('typing asks for no estimate, and the cost stays', async ({ page }) => {
      const line = page.locator('.estimate');
      await expect(line).toHaveText(t('billing.estimate', { credits: 5 }));
      const count = () => page.evaluate(() => (globalThis as unknown as { reads: number }).reads);
      await page.evaluate(() => {
        const target = globalThis as unknown as { reads: number };
        target.reads = 0;
        const get = Reflect.get(IDBObjectStore.prototype, 'get') as (
          ...args: unknown[]
        ) => IDBRequest<unknown>;
        IDBObjectStore.prototype.get = function (this: IDBObjectStore, ...args: unknown[]) {
          if (this.transaction.mode === 'readonly') target.reads += 1;
          return get.call(this, ...args);
        };
      });
      await prompt(page).pressSequentially('Ini instruksi yang panjang. '.repeat(4));
      await expect(line).toHaveText(t('billing.estimate', { credits: 5 }));
      await page.waitForTimeout(300);
      expect(await count()).toBe(0);
    });
  });

  test.describe(`stopping from another view, ${locale}`, () => {
    for (const [view, how] of [
      ['conversations', 'click'],
      ['projects', 'Escape'],
      ['settings', 'Enter'],
    ] as const) {
      test(`${view}, with ${how}`, async ({ page }) => {
        await holdAnswers(page);
        await page.goto('/');
        await skipIntroduction(page);
        await chooseLanguage(page, locale);
        await prompt(page).fill('Tugas panjang');
        await start(page).click();
        await release(page);
        await expect(page.locator('.message-assistant')).toHaveCount(1);
        await page.locator(`.rail a[href="#${view}"]`).click();
        const heading = page.getByRole('heading', { level: 1 });
        await expect(heading).toBeFocused();
        await expect(status(page)).toHaveText(t('run.running'));

        const stop = page
          .getByRole('main')
          .getByRole('button', { name: t('run.stop'), exact: true });
        await expect(stop).toBeVisible();
        for (const width of [390, 1280]) {
          await page.setViewportSize({ width, height: 800 });
          await expect(stop).toBeInViewport({ ratio: 1 });
        }
        if (how === 'click') await stop.click();
        else if (how === 'Enter') await stop.press('Enter');
        else await page.keyboard.press('Escape');

        await expect(status(page)).toHaveText(t('run.cancelled'));
        await expect(stop).toHaveCount(0);
        // The focus is not lost with the button, and the person stays in this view.
        await expect(heading).toBeFocused();
        await expect(page).toHaveURL(new RegExp(`#${view}$`));
        await expect(page.locator('.credits')).toHaveText(full);

        await release(page, true);
        await page.reload();
        await page.locator('.rail .conversation-list a').click();
        await expect(page.locator('.message-assistant')).toContainText(t('history.stopped'));
        await expect(page.locator('.credits')).toHaveText(full);
      });
    }

    test('Escape in the approval dialog denies the action and does not stop the task', async ({
      page,
    }) => {
      await page.goto('/');
      await skipIntroduction(page);
      await chooseLanguage(page, locale);
      await page.goto('/#agent');
      await prompt(page).fill('Formulir');
      await start(page).click();
      const dialog = page.getByRole('dialog', { name: t('approval.title') });
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(status(page)).toHaveText(t('run.completed', { credits: 10 }), {
        timeout: 15_000,
      });
      await expect(page.locator('.message-assistant')).toContainText(t('tool.denied'));
    });
  });
}
