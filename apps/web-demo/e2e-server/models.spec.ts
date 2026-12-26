import type { ModelSuggestion } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import { createMockProvider } from '@ai-hub/providers';
import type { Page } from '@playwright/test';
import { createEngine } from '../../api/src/engine.ts';
import { createTestServer, type TestServer } from '../../api/test/support.ts';
import {
  enter,
  expect,
  expectAccessible,
  notice,
  PAGE_DIRECTORY,
  startTask,
  test as base,
} from './fixtures.ts';

/** Model B fails after its first words, but only for a prompt that asks for it. */
const test = base.extend<object, { server: TestServer }>({
  server: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads the names of the fixtures here.
    async ({}, use) => {
      const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
      const server = await createTestServer({
        engine: createEngine({
          pauseMs: 5,
          provider: createMockProvider({
            pause,
            scenario: ({ prompt, modelId }) =>
              prompt.includes('gagal') && modelId === 'mock-model-b' ? 'provider_error' : 'normal',
          }),
        }),
        pageDirectory: PAGE_DIRECTORY,
      });
      await use(server);
      await server.stop();
    },
    { scope: 'worker', timeout: 60_000 },
  ],
});

const SUGGESTION = '**/api/v1/models/suggestion';
const suggestion = (changes: Partial<ModelSuggestion>): { json: ModelSuggestion } => ({
  json: {
    preference: 'balanced',
    modelId: 'mock-model-b',
    reason: 'lowest_cost_in_tier',
    answerCharge: { kind: 'simulated', simulatedCredits: 5 as never },
    capableModels: 4,
    ...changes,
  },
});

for (const locale of ['id', 'en'] as const) {
  const t = createTranslator(locale);
  const choose = (page: Page, name: string) =>
    page.getByRole('radio', { name, exact: true }).check();
  const select = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
  const start = (page: Page) => page.getByRole('button', { name: t('run.start') });
  const cost = (page: Page) => page.locator('.composer .estimate');
  const box = (page: Page) => page.getByRole('region', { name: t('suggestion.title') });
  const answers = (page: Page) => page.locator('.message-assistant');
  const credits = (used: number, released: number) => t('server.runCredits', { used, released });

  test.describe(`models on the server page, ${locale}`, () => {
    test.beforeEach(({ page, server }) => enter(page, server, { locale }));

    test('a suggested model answers, and another one checks it', async ({ page }) => {
      await choose(page, t('tier.economy'));
      await expect(box(page)).toContainText('Mock Model C');
      await select(page, t('review.label')).selectOption('mock-model-a');
      await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 7 }));
      await startTask(page, locale, 'Halo');
      await expect(notice(page)).toContainText(credits(7, 0));
      await expect(answers(page).first()).toContainText('Mock Model C');
      await expect(answers(page).last()).toContainText(t('review.note'));
    });

    test('says that the suggestion has changed before a start', async ({ page }) => {
      // The first answer is out of date. The server really refuses it.
      await page.route(SUGGESTION, (route) => route.fulfill(suggestion({})), { times: 1 });
      await choose(page, t('tier.balanced'));
      await expect(box(page)).toContainText('Mock Model A');
      await expect(box(page)).toContainText(t('suggestion.changed'));
      await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 5 }));
      await startTask(page, locale, 'Halo');
      await expect(answers(page)).toContainText('Mock Model A');
    });

    test('stops asking and offers a button if the answer stays out of date', async ({ page }) => {
      let asked = 0;
      await page.route(SUGGESTION, async (route) => {
        asked += 1;
        await route.fulfill(suggestion({}));
      });
      await choose(page, t('tier.balanced'));
      const retry = page.getByRole('button', { name: t('suggestion.retry') });
      await expect(retry).toBeVisible();
      await expect(start(page)).toBeDisabled();
      await page.waitForTimeout(500);
      expect(asked).toBeLessThanOrEqual(3);
      await expectAccessible(page, 'a suggestion that is out of date');
      await page.unroute(SUGGESTION);
      await retry.click();
      await expect(box(page)).toContainText('Mock Model A');
      await expect(box(page)).toBeFocused();
      await expect(retry).toHaveCount(0);
    });

    test('stops asking if the answers change between models that are out of date', async ({
      page,
    }) => {
      let asked = 0;
      let started = 0;
      const balance = await page.locator('.credits').innerText();
      page.on('request', (request) => {
        if (request.method() === 'POST' && request.url().endsWith('/api/v1/runs')) started += 1;
      });
      // The server refuses each of them for this choice, and they keep coming back.
      const refused = ['mock-model-b', 'mock-model-c', 'mock-model-d'];
      await page.route(SUGGESTION, async (route) => {
        const modelId = refused[asked % refused.length] ?? null;
        asked += 1;
        await route.fulfill(suggestion({ modelId }));
      });
      const prompt = page.getByRole('textbox', { name: t('composer.promptLabel') });
      await prompt.fill('Halo');
      const retry = page.getByRole('button', { name: t('suggestion.retry') });
      const expectEnd = async (total: number): Promise<void> => {
        await expect.poll(() => asked).toBe(total);
        await expect(retry).toBeVisible();
        // Long enough for many more rounds, which take a few milliseconds each.
        await page.waitForTimeout(1_000);
        expect(asked).toBe(total);
        await expect(retry).toBeVisible();
        await expect(start(page)).toBeDisabled();
        await expect(prompt).toHaveValue('Halo');
      };
      // One answer to the person, and one more for each model that is refused.
      await choose(page, t('tier.balanced'));
      await expectEnd(4);
      await prompt.press('Enter');
      await expectEnd(4);
      // Every wish of the person has the same limit.
      await retry.click();
      await expectEnd(8);
      expect(started).toBe(0);
      await expect(page.locator('.credits')).toHaveText(balance);

      await page.unroute(SUGGESTION);
      await retry.click();
      await expect(box(page)).toContainText('Mock Model A');
      await expect(retry).toHaveCount(0);
      await startTask(page, locale, 'Halo');
      await expect(notice(page)).toContainText(credits(5, 0));
    });

    test('starts nothing if the suggestion changes at the last moment', async ({ page }) => {
      await choose(page, t('tier.economy'));
      await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 2 }));
      await page.route(
        '**/api/v1/runs',
        (route) =>
          route.fulfill({
            status: 400,
            json: {
              code: 'INVALID_INPUT',
              humanMessage: 'Changed',
              requestId: crypto.randomUUID(),
              retryable: false,
              details: { reason: 'suggestion_changed' },
            },
          }),
        { times: 1 },
      );
      // The page asks again, and nothing can start until the new suggestion has its cost.
      const isReady = page
        .waitForResponse(SUGGESTION)
        .then(() => page.waitForRequest('**/api/v1/estimates'))
        .then((request) => request.response());
      await startTask(page, locale, 'Halo');
      await expect(notice(page)).toHaveText(t('suggestion.changedNotice'));
      await expect(page.locator('.message')).toHaveCount(0);
      await expect(page.getByRole('textbox', { name: t('composer.promptLabel') })).toHaveValue(
        'Halo',
      );
      await isReady;
      await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 2 }));
      await start(page).click();
      await expect(notice(page)).toContainText(credits(2, 0));
      await expect(page.locator('.message-user')).toHaveCount(1);
    });

    test('says why there is no suggestion and what to do', async ({ page }) => {
      const none = { modelId: null, answerCharge: null };
      for (const [tier, changes, message] of [
        [
          'balanced',
          { ...none, reason: 'none_in_tier' },
          t('suggestion.noneInTier', { tier: t('tier.balanced') }),
        ],
        ['frontier', { ...none, reason: 'none_capable' }, t('suggestion.noneCapable')],
      ] as const) {
        await page.route(SUGGESTION, (route) =>
          route.fulfill(suggestion({ preference: tier, ...changes })),
        );
        await choose(page, t(`tier.${tier}`));
        await expect(box(page)).toContainText(message);
        await expect(start(page)).toBeDisabled();
        await page.unroute(SUGGESTION);
      }
      await page.route(SUGGESTION, (route) =>
        route.fulfill({
          status: 500,
          json: {
            code: 'SERVER_FAILED',
            humanMessage: 'Broken for this test',
            requestId: crypto.randomUUID(),
            retryable: false,
            details: {},
          },
        }),
      );
      await choose(page, t('tier.economy'));
      await expect(box(page)).toContainText(t('suggestion.failed'), { timeout: 20_000 });
      await choose(page, t('suggestion.manual'));
      await expect(start(page)).toBeEnabled();
    });

    test('names the one answer that failed and keeps the others', async ({ page }) => {
      await choose(page, t('composer.modeCompare'));
      await select(page, t('composer.thirdModel')).selectOption('mock-model-c');
      await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 12 }));
      await startTask(page, locale, 'gagal');
      await expect(notice(page)).toContainText(credits(7, 5));
      const cards = page.locator('.comparison .message');
      await expect(cards).toHaveCount(3);
      const failed = cards.filter({ hasText: t('history.failed') });
      await expect(failed).toHaveCount(1);
      await expect(failed).toContainText('Mock Model B');
      await expect(failed).toContainText(t('answer.failedNote'));
    });

    test('keeps an answer whose check failed', async ({ page }) => {
      await select(page, t('review.label')).selectOption('mock-model-b');
      await expect(cost(page)).toHaveText(t('billing.estimate', { credits: 10 }));
      await startTask(page, locale, 'gagal');
      await expect(notice(page)).toContainText(credits(5, 5));
      await expect(answers(page)).toHaveCount(2);
      await expect(answers(page).first()).not.toContainText(t('history.failed'));
      await expect(answers(page).last()).toContainText(t('review.failed'));
      await expect(answers(page).last()).not.toContainText(t('review.note'));
    });
  });
}
