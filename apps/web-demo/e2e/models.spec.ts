import AxeBuilder from '@axe-core/playwright';
import { createTranslator } from '@ai-hub/i18n';
import type { Page } from '@playwright/test';
import {
  chooseLanguage,
  chooseTheme,
  expect,
  expectCost,
  holdAnswers,
  release,
  skipIntroduction,
  test,
  text,
} from './fixtures.ts';
import { findClipped } from './layout-checks.ts';

const status = (page: Page) => page.getByRole('status');
const answers = (page: Page) => page.locator('.message-assistant');

for (const locale of ['id', 'en'] as const) {
  const t = createTranslator(locale);
  const full = text[locale].balance(locale === 'id' ? '1.000' : '1,000');
  const prompt = (page: Page) => page.getByRole('textbox', { name: t('composer.promptLabel') });
  const start = (page: Page) => page.getByRole('button', { name: t('run.start') });
  const choose = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });
  const select = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
  const cost = (page: Page) => page.locator('.composer .estimate');
  const box = (page: Page) => page.getByRole('region', { name: t('suggestion.title') });

  test.describe(`models, ${locale}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.goto('/');
      await skipIntroduction(page);
      await chooseLanguage(page, locale);
    });

    test('names tier and price of every model in the list', async ({ page }) => {
      await expect(select(page, t('composer.model')).locator('option')).toHaveText(
        (
          [
            ['A', 'balanced', 5],
            ['B', 'balanced', 5],
            ['C', 'economy', 2],
            ['D', 'frontier', 12],
          ] as const
        ).map(
          ([name, tier, credits]) =>
            `Mock Model ${name} · ${t(`tier.${tier}`)} · ${t('billing.balance', { credits })}`,
        ),
      );
    });

    test('suggests a model with its reason and cost, and asks exactly that one', async ({
      page,
    }) => {
      await expect(choose(page, t('suggestion.manual'))).toBeChecked();
      await expect(box(page)).toHaveCount(0);
      await prompt(page).fill('Halo');
      for (const [tier, model, credits] of [
        ['economy', 'Mock Model C', 2],
        ['balanced', 'Mock Model A', 5],
        ['frontier', 'Mock Model D', 12],
      ] as const) {
        await choose(page, t(`tier.${tier}`)).check();
        await expect(box(page)).toContainText(model);
        await expect(box(page)).toContainText(
          tier === 'economy'
            ? t('suggestion.lowestCost', { count: 4 })
            : t('suggestion.lowestCostInTier', { tier: t(`tier.${tier}`) }),
        );
        await expect(box(page)).toContainText(t('suggestion.cost', { credits }));
        await expect(cost(page)).toHaveText(t('billing.estimate', { credits }));
      }
      // Switching the language and the theme changes only the words and colors.
      const other = locale === 'id' ? 'en' : 'id';
      await chooseLanguage(page, other);
      await chooseTheme(page, other === 'id' ? 'Terang' : 'Light');
      await expect(page.locator('.suggestion')).toContainText('Mock Model D');
      await expect(prompt(page)).toHaveCount(0);
      await chooseLanguage(page, locale);
      await expect(prompt(page)).toHaveValue('Halo');
      await start(page).click();
      await expect(status(page)).toHaveText(t('run.completed', { credits: 12 }));
      await expect(answers(page)).toContainText('Mock Model D');
      // The person's own choice was never touched.
      await choose(page, t('suggestion.manual')).check();
      await expect(select(page, t('composer.model'))).toHaveValue('mock-model-a');
    });

    test('works by keyboard and suggests a model for a file as well', async ({ page }) => {
      await choose(page, t('suggestion.manual')).focus();
      await page.keyboard.press('ArrowRight');
      await expect(choose(page, t('tier.economy'))).toBeFocused();
      await expect(box(page)).toContainText('Mock Model C');
      await page.goto('/#documents');
      await choose(page, t('tier.economy')).check();
      await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 7 }));
    });

    test('offers no suggestion where the person chooses several models', async ({ page }) => {
      await choose(page, t('tier.economy')).check();
      for (const mode of ['composer.modeCompare', 'composer.modeCouncil'] as const) {
        await choose(page, t(mode)).check();
        await expect(box(page)).toHaveCount(0);
        await expect(choose(page, t('tier.economy'))).toHaveCount(0);
        await expect(select(page, t('composer.model'))).toBeEnabled();
      }
      await choose(page, t('composer.modeAsk')).check();
      await expect(box(page)).toContainText('Mock Model C');
    });

    test('shows a check under its answer, with its cost and its limits', async ({ page }) => {
      const reviewer = select(page, t('review.label'));
      await expect(reviewer).toHaveValue('');
      await expect(reviewer.locator('option[value="mock-model-a"]')).toHaveCount(0);
      await prompt(page).fill('Halo');
      await reviewer.selectOption('mock-model-d');
      await expect(page.getByText(t('review.hint'))).toBeVisible();
      await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 17 }));
      await expect(page.locator('.estimate-details li')).toHaveCount(2);
      await expect(page.locator('.estimate-details li').last()).toContainText('Mock Model D');
      await expect(page.locator('.estimate-details li').last()).toBeVisible();
      await start(page).click();
      await expect(status(page)).toHaveText(t('run.completed', { credits: 17 }));
      await page.reload();
      await expect(answers(page)).toHaveCount(2);
      await expect(answers(page).first()).toContainText('Mock Model A');
      await expect(answers(page).first()).not.toContainText(t('review.note'));
      await expect(answers(page).last()).toContainText('Mock Model D');
      await expect(answers(page).last()).toContainText(t('council.review'));
      await expect(answers(page).last()).toContainText(t('review.note'));
      await expect(answers(page).first()).toContainText(t('answer.cost', { credits: 5 }));
      await expect(answers(page).last()).toContainText(t('answer.cost', { credits: 12 }));
    });

    test('never drops a check without a word if its model becomes the one that answers', async ({
      page,
    }) => {
      await prompt(page).fill('Halo');
      await select(page, t('review.label')).selectOption('mock-model-c');
      await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 7 }));
      await choose(page, t('tier.economy')).check();
      await expect(page.getByRole('alert')).toHaveText(t('review.blocked'));
      await expect(start(page)).toBeDisabled();
      await prompt(page).press('Enter');
      await expect(page.locator('.message')).toHaveCount(0);
      await select(page, t('review.label')).selectOption('');
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 2 }));
      await expect(start(page)).toBeEnabled();
    });

    test('compares three models side by side with the cost of each', async ({ page }) => {
      await choose(page, t('composer.modeCompare')).check();
      await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 10 }));
      const third = select(page, t('composer.thirdModel'));
      await third.selectOption('mock-model-d');
      await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 22 }));
      await expect(page.locator('.estimate-details li')).toHaveCount(3);

      await select(page, t('composer.model')).selectOption('mock-model-d');
      await expect(page.getByRole('alert')).toHaveText(t('composer.thirdBlocked'));
      await expect(start(page)).toBeDisabled();
      await third.selectOption('mock-model-c');
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expect(select(page, t('composer.secondModel'))).toHaveValue('mock-model-a');

      await prompt(page).fill('Bandingkan');
      await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 19 }));
      await start(page).click();
      await expect(status(page)).toHaveText(t('run.completed', { credits: 19 }));
      const cards = page.locator('.comparison .message');
      await expect(cards).toHaveCount(3);
      await expect(cards.locator('strong')).toHaveText([
        'Mock Model D',
        'Mock Model A',
        'Mock Model C',
      ]);
      for (const [index, credits] of [12, 5, 2].entries()) {
        await expect(cards.nth(index)).toContainText(t('answer.cost', { credits }));
      }
      // Three equal columns: no answer looks preferred.
      const boxes = await Promise.all((await cards.all()).map((card) => card.boundingBox()));
      expect(new Set(boxes.map((one) => Math.round(one?.width ?? 0))).size).toBe(1);
      expect(new Set(boxes.map((one) => Math.round(one?.y ?? 0))).size).toBe(1);
    });

    test('keeps draft and critique of a council, and its cost for each stage', async ({ page }) => {
      await choose(page, t('composer.modeCouncil')).check();
      await select(page, t('composer.critiqueModel')).selectOption('mock-model-c');
      await select(page, t('composer.synthesisModel')).selectOption('mock-model-d');
      await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 19 }));
      await expect(page.locator('.estimate-details li')).toContainText([
        t('council.draft'),
        t('council.critique'),
        t('council.synthesis'),
      ]);
      await prompt(page).fill('Halo');
      await start(page).click();
      await expect(status(page)).toHaveText(t('run.completed', { credits: 19 }));
      await expect(answers(page)).toHaveCount(3);
      for (const [index, credits] of [5, 2, 12].entries()) {
        await expect(answers(page).nth(index)).toContainText(t('answer.cost', { credits }));
      }
    });

    test('a stop during a check keeps the answer and charges nothing', async ({ page }) => {
      await holdAnswers(page);
      await page.reload();
      await prompt(page).fill('Halo');
      await select(page, t('review.label')).selectOption('mock-model-c');
      await expectCost(page);
      await start(page).click();
      await expect(async () => {
        await release(page);
        await expect(answers(page)).toHaveCount(2, { timeout: 100 });
      }).toPass();
      await page
        .getByRole('main')
        .getByRole('button', { name: t('run.stop'), exact: true })
        .click();
      await expect(status(page)).toHaveText(t('run.cancelled'));
      await release(page, true);
      await page.reload();
      await expect(answers(page)).toHaveCount(2);
      await expect(answers(page).first()).not.toContainText(t('history.stopped'));
      await expect(answers(page).last()).toContainText(t('history.stopped'));
      // Neither of them was charged, so neither names a cost.
      const label = t('answer.cost', { credits: 0 }).split(':')[0] ?? '';
      await expect(answers(page).filter({ hasText: `${label}:` })).toHaveCount(0);
      await expect(page.locator('.credits')).toHaveText(full);
    });

    for (const theme of ['dark', 'light'] as const) {
      test(`fits five widths and has no accessibility findings, ${theme}`, async ({ page }) => {
        if (theme === 'light') {
          await chooseTheme(page, locale === 'id' ? 'Terang' : 'Light');
        }
        const check = async (where: string): Promise<void> => {
          for (const width of [1440, 1024, 768, 390, 320]) {
            await page.setViewportSize({ width, height: 900 });
            expect(await findClipped(page), `${where}, ${width}`).toEqual([]);
          }
          expect((await new AxeBuilder({ page }).analyze()).violations, where).toEqual([]);
        };
        await prompt(page).fill('Halo');
        await select(page, t('review.label')).selectOption('mock-model-d');
        await choose(page, t('tier.frontier')).check();
        await expect(page.getByRole('alert')).toBeVisible();
        await check('blocked');
        await select(page, t('review.label')).selectOption('mock-model-a');
        await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 17 }));
        await start(page).click();
        await expect(status(page)).toHaveText(t('run.completed', { credits: 17 }));
        await check('review');
        await choose(page, t('composer.modeCompare')).check();
        await select(page, t('composer.thirdModel')).selectOption('mock-model-d');
        await prompt(page).fill('Halo');
        await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 22 }));
        await start(page).click();
        await expect(status(page)).toHaveText(t('run.completed', { credits: 22 }));
        await check('three answers');
      });
    }
  });
}
