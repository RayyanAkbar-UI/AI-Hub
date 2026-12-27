import { createTranslator } from '@ai-hub/i18n';
import type { Locator, Page } from '@playwright/test';
import { endAccess } from './access.ts';
import {
  chooseLanguage,
  enter,
  expect,
  expectAccessible,
  notice,
  signIn,
  signOut,
  startTask,
  test,
} from './fixtures.ts';
import { openOldTab, wordsOf } from './library.ts';

const RUN_TIMEOUT = { timeout: 20_000 };

for (const locale of ['id', 'en'] as const) {
  const t = createTranslator(locale);
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
  const state = (page: Page) => page.locator('.page-title');
  const progress = (page: Page, done: number, total: number) =>
    expect(page.getByText(t('workflow.progress', { done, total }))).toBeVisible(RUN_TIMEOUT);

  /** Saves a workflow of questions with these texts, checks it, and returns the last button. */
  const plan = async (
    page: Page,
    title: string,
    texts: readonly string[],
    firstModel?: string,
  ): Promise<Locator> => {
    await page.goto('/#workflows/new');
    await page.getByRole('textbox', { name: t('workflow.name') }).fill(title);
    for (const [index, text] of texts.entries()) {
      if (index > 0) await button(page, t('workflow.addStep')).click();
      const step = page.locator('.workflow-step').nth(index);
      await step.getByRole('textbox', { name: t('workflow.stepTitle') }).fill(`L${index + 1}`);
      await step.getByRole('textbox', { name: t('workflow.partText', { number: 1 }) }).fill(text);
    }
    if (firstModel) {
      const first = page.locator('.workflow-step').first();
      await first
        .getByRole('combobox', { name: t('composer.model'), exact: true })
        .selectOption(firstModel);
    }
    await button(page, t('workflow.save')).click();
    await button(page, t('workflow.check')).click();
    // The cheap model costs 2 credits instead of 5.
    const credits = 5 * texts.length - (firstModel ? 3 : 0);
    const accept = button(page, t('workflow.accept', { credits }));
    await expect(accept).toBeVisible();
    return accept;
  };
  const start = async (page: Page, title: string, texts: readonly string[]): Promise<void> => {
    await (await plan(page, title, texts)).click();
    await expect(page).toHaveURL(/#workflows\/run\//);
  };

  test.describe(`workflows on the server page, ${locale}`, () => {
    test('runs the prepared example and creates a real file', async ({ page, server }) => {
      await enter(page, server, { locale });
      await page.goto('/#workflows/example');
      await button(page, t('workflow.save')).click();
      await page.getByRole('textbox', { name: t('workflow.input') }).fill('Kedai kopi keliling');
      await button(page, t('workflow.check')).click();
      await button(page, t('workflow.accept', { credits: 30 })).click();
      await expect(page.getByText(t('workflow.decisionTitle'))).toBeVisible(RUN_TIMEOUT);
      await expectAccessible(page, 'a run that waits');
      await button(page, t('workflow.continue')).click();
      await progress(page, 4, 4);
      await expect(page.getByText(t('workflow.spent', { used: 30, accepted: 30 }))).toBeVisible();
      await expect(page.locator('.artifact')).toContainText('.docx');
      await expect(page.locator('.credits')).toContainText('70');
    });

    test('goes on after a reload, and for the same person after a sign-out', async ({
      page,
      server,
    }) => {
      const person = await enter(page, server, { locale });
      // Only the first step reaches the server, however fast it is, until the person is back.
      let sent = 0;
      await page.route('**/api/v1/runs', async (route) => {
        if (route.request().method() === 'POST') sent += 1;
        if (sent < 2) await route.continue();
      });
      await start(page, 'Tiga', ['Satu', 'Dua', 'Tiga']);
      await progress(page, 1, 3);
      await page.reload();
      await progress(page, 1, 3);
      await signOut(page, locale);
      await page.unroute('**/api/v1/runs');
      await enter(page, server, { locale });
      await page.goto('/#workflows');
      await expect(page.getByText(t('workflow.empty'))).toBeVisible();
      await signOut(page, locale);
      await signIn(page, person, locale);
      await page.goto('/#workflows');
      await page.locator('.cards a').click();
      await progress(page, 3, 3);
      await expect(page.getByText(t('workflow.spent', { used: 15, accepted: 15 }))).toBeVisible();
      await expect(page.locator('.credits')).toContainText('85');
      await expect(page.locator('.message-assistant')).toHaveCount(3);
    });

    test('says what a stopped step has cost, and ends the rest', async ({ page, server }) => {
      await enter(page, server, { locale });
      await start(page, 'Henti', ['hang', 'Dua']);
      await expect(page.getByRole('link', { name: t('workflow.toConversation') })).toBeVisible();
      await button(page, t('workflow.stop')).click();
      await expect(state(page)).toContainText(t('workflow.statusCancelled'), RUN_TIMEOUT);
      await expect(page.getByText(t('workflow.statusSkipped'))).toBeVisible();
      await expect(page.getByText(t('workflow.stepUsedUnknown'))).toHaveCount(0);
      await expect(page.getByText(t('workflow.spentUnknown', { credits: 5 }))).toHaveCount(0);
    });

    test('counts an unknown cost as the highest one', async ({ page, server }) => {
      await enter(page, server, { locale });
      await start(page, 'Tidak pasti', ['no-usage', 'Dua']);
      await expect(state(page)).toContainText(t('workflow.statusFailed'), RUN_TIMEOUT);
      await expect(page.getByText(t('workflow.failedUnknown'))).toBeVisible();
      await expect(page.getByText(t('workflow.stepUsedUnknown'))).toBeVisible();
      await expect(page.getByText(t('workflow.spentUnknown', { credits: 5 }))).toBeVisible();
      await expectAccessible(page, 'a run that failed');
    });

    test('offers to go on after the service had trouble', async ({ page, server }) => {
      await enter(page, server, { locale });
      const trouble = async (route: { fulfill: (answer: object) => Promise<void> }) =>
        route.fulfill({
          status: 429,
          json: {
            code: 'RATE_LIMITED',
            humanMessage: 'Too many requests',
            requestId: crypto.randomUUID(),
            retryable: true,
            details: {},
          },
        });
      await page.goto('/#workflows');
      await page.route('**/api/v1/runs', (route) =>
        route.request().method() === 'POST' ? trouble(route) : route.continue(),
      );
      await start(page, 'Gangguan', ['Satu']);
      await expect(page.getByRole('alert')).toHaveText(t('workflow.interrupted'), RUN_TIMEOUT);
      await expect(state(page)).toContainText(t('workflow.statusInterrupted'));
      await expectAccessible(page, 'a run that was interrupted');
      await page.goto('/#settings');
      await expect(page.locator('.workflow-banner')).toContainText(
        t('workflow.bannerInterrupted', { title: 'Gangguan' }),
      );
      await page.unroute('**/api/v1/runs');
      await page.getByRole('link', { name: t('workflow.bannerOpen') }).click();
      await button(page, t('workflow.resume')).click();
      await progress(page, 1, 1);
      await expect(page.locator('.credits')).toContainText('95');
      await page.getByRole('link', { name: t('workflow.toConversation') }).click();
      await expect(page.locator('.message-user')).toHaveCount(1);
    });

    for (const isSeen of [true, false]) {
      test(`starts nothing if one step no longer fits the balance, ${isSeen ? 'seen' : 'not seen yet'}`, async ({
        page,
        context,
        server,
      }) => {
        const person = await enter(page, server, { locale, credits: 8 });
        const own = isSeen ? page : await openOldTab(page, '#workflows');
        const accept = await plan(own, 'Dua', ['Satu', 'Dua']);
        await expect(own.getByText(t('workflow.aboveBalance', { credits: 8 }))).toBeVisible();
        const other = isSeen ? await context.newPage() : page;
        await other.goto('/#chat/new');
        await startTask(other, locale, 'Lain');
        await expect(other.locator('.credits')).toContainText('3');
        const sent: string[] = [];
        own.on('request', (request) => {
          if (request.method() === 'POST') sent.push(request.url());
        });
        if (!isSeen) {
          await expect(own.locator('.credits')).toContainText('8');
          await accept.click();
          await expect(notice(own)).toHaveText(t('workflow.balanceChanged'));
        }
        await expect(own.locator('.credits')).toContainText('3');
        await expect(own.getByRole('alert')).toHaveText(
          t('workflow.stepAboveBalance', { needed: 5, credits: 3 }),
        );
        await expect(accept).toHaveAttribute('aria-disabled', 'true');
        await accept.focus();
        await own.keyboard.press('Enter');
        await expect(own).toHaveURL(/#workflows\/start\//);
        expect(sent).toEqual([]);
        await own.goto('/#workflows');
        await expect(own.locator('a[href*="workflows/start/"]')).toHaveCount(1);
        await expect(own.locator('.cards')).toHaveCount(0);
        await signOut(own, locale);
        await signIn(own, person, locale);
        await expect(own.locator('.credits')).toContainText('3');
      });
    }

    test('starts nothing if the newest balance cannot be read', async ({ page, server }) => {
      await enter(page, server, { locale, credits: 9 });
      const own = await openOldTab(page, '#workflows');
      const accept = await plan(own, 'Dua', ['Satu', 'Dua'], 'mock-model-c');
      const posted: string[] = [];
      own.on('request', (request) => {
        if (request.method() === 'POST') posted.push(new URL(request.url()).pathname);
      });

      // Only the balance is out of reach. Estimates and tasks would still work.
      let refused = 0;
      await own.route('**/api/v1/credits', async (route) => {
        refused += 1;
        await route.abort();
      });
      // Another tab spends some. The first step still fits, and the second one no longer does.
      await page.goto('/#chat/new');
      await startTask(page, locale, 'Lain');
      await expect(page.locator('.credits')).toContainText('4');
      for (let press = 1; press <= 2; press += 1) {
        await accept.click();
        await expect.poll(() => refused).toBe(press);
        await expect(notice(own)).toHaveText(t('workflow.balanceUnknown'));
        await expect(accept).toHaveAttribute('aria-disabled', 'false');
        await expect(own.locator('.credits')).toContainText('9');
      }
      await expectAccessible(own, 'a start without a balance');

      await own.unroute('**/api/v1/credits');
      await accept.click();
      await expect(notice(own)).toHaveText(t('workflow.balanceChanged'));
      await expect(own.getByRole('alert')).toHaveText(
        t('workflow.stepAboveBalance', { needed: 5, credits: 4 }),
      );
      await expect(accept).toHaveAttribute('aria-disabled', 'true');
      expect(posted).toEqual([]);
      await own.goto('/#workflows');
      await expect(own.locator('a[href*="workflows/start/"]')).toHaveCount(1);
      await expect(own.locator('.cards')).toHaveCount(0);
      await page.reload();
      await expect(page.locator('.credits')).toContainText('4');
    });

    test('never takes the answer to an older request for the newest balance', async ({
      page,
      server,
    }) => {
      await enter(page, server, { locale, credits: 9 });
      const own = await openOldTab(page, '#workflows');
      const accept = await plan(own, 'Dua', ['Satu', 'Dua'], 'mock-model-c');
      const older = Promise.withResolvers<undefined>();
      const requests: string[] = [];
      await own.route('**/api/v1/credits', async (route) => {
        if (requests.push('credits') === 1) {
          // Answered by the server now, with 9 credits, and received much later.
          const response = await route.fetch();
          requests.push('answered');
          await older.promise;
          await route.fulfill({ response });
          return;
        }
        // The answer to the older request arrives while this one is still open.
        const received = own.waitForEvent('requestfinished', (request) =>
          request.url().endsWith('/credits'),
        );
        older.resolve(undefined);
        await received;
        await own.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
        await route.abort();
      });
      await button(own, t('workflow.check')).click();
      await expect.poll(() => requests).toEqual(['credits', 'answered']);
      await expect(button(own, t('workflow.check'))).toHaveAttribute('aria-disabled', 'false');

      await page.goto('/#chat/new');
      await startTask(page, locale, 'Lain');
      await expect(page.locator('.credits')).toContainText('4');
      const posted: string[] = [];
      own.on('request', (request) => {
        if (request.method() === 'POST') posted.push(new URL(request.url()).pathname);
      });
      await accept.click();
      await expect(notice(own)).toHaveText(t('workflow.balanceUnknown'));
      await expect(own).toHaveURL(/#workflows\/start\//);

      await own.unroute('**/api/v1/credits');
      await accept.click();
      await expect(notice(own)).toHaveText(t('workflow.balanceChanged'));
      await expect(accept).toHaveAttribute('aria-disabled', 'true');
      expect(posted).toEqual([]);
      await own.goto('/#workflows');
      await expect(own.locator('.cards')).toHaveCount(0);
      await page.reload();
      await expect(page.locator('.credits')).toContainText('4');
    });

    test('starts as soon as the balance can be read again', async ({ page, server }) => {
      await enter(page, server, { locale, credits: 8 });
      const accept = await plan(page, 'Dua', ['Satu', 'Dua']);
      await page.route('**/api/v1/credits', (route) => route.abort());
      await accept.click();
      await expect(notice(page)).toHaveText(t('workflow.balanceUnknown'));
      await page.unroute('**/api/v1/credits');
      await accept.click();
      // Each step fits, so the sum above the balance is still only a warning.
      await expect(state(page)).toContainText(t('workflow.statusFailed'), RUN_TIMEOUT);
      await expect(page.getByText(t('workflow.spent', { used: 5, accepted: 10 }))).toBeVisible();
      await expect(page.locator('.credits')).toContainText('3');
    });

    test('shows that the server refuses a step if the balance falls after the start', async ({
      page,
      context,
      server,
    }) => {
      await enter(page, server, { locale, credits: 10 });
      const spent = Promise.withResolvers<undefined>();
      let sent = 0;
      await page.route('**/api/v1/runs', async (route) => {
        if (route.request().method() === 'POST' && (sent += 1) === 2) await spent.promise;
        await route.continue();
      });
      await start(page, 'Dua', ['Satu', 'Dua']);
      await expect.poll(() => sent).toBe(2);
      const other = await context.newPage();
      await other.goto('/#chat/new');
      await startTask(other, locale, 'Lain');
      await expect(notice(other)).toHaveText(wordsOf(locale).completed);
      spent.resolve(undefined);
      await expect(state(page)).toContainText(t('workflow.statusFailed'), RUN_TIMEOUT);
      await expect(page.getByText(t('workflow.failedLimits', { count: 3 }))).toBeVisible();
      await expect(page.getByText(t('workflow.spent', { used: 5, accepted: 10 }))).toBeVisible();
      await expect(page.locator('.credits')).toContainText('0');
      await expect(page.locator('.message-assistant')).toHaveCount(1);
    });

    test('names the end of the access if it is why a step was refused', async ({
      page,
      server,
    }) => {
      const person = await server.addPerson(100);
      await page.goto('/');
      await chooseLanguage(page, locale);
      await signIn(page, { ...person, invite: '' }, locale);
      const ended = Promise.withResolvers<undefined>();
      let sent = 0;
      await page.route('**/api/v1/runs', async (route) => {
        if (route.request().method() === 'POST' && (sent += 1) === 2) await ended.promise;
        await route.continue();
      });
      await start(page, 'Dua', ['Satu', 'Dua']);
      await expect.poll(() => sent).toBe(2);
      await endAccess(server, person, '-1 second');
      ended.resolve(undefined);
      await expect(state(page)).toContainText(t('workflow.statusFailed'), RUN_TIMEOUT);
      const main = page.locator('main');
      await expect(main.getByText(t('reason.accessEnded'))).toBeVisible();
      await expect(main).not.toContainText(t('workflow.failedLimits', { count: 3 }));
      await expect(main).not.toContainText(t('error.unexpected'));
    });

    test('a second tab shows the run, takes over and is never paid twice', async ({
      page,
      context,
      server,
    }) => {
      await enter(page, server, { locale });
      await start(page, 'Dua tab', ['Satu', 'Dua', 'Tiga']);
      const other = await context.newPage();
      await other.goto(page.url());
      await expect(other.getByRole('heading', { level: 1 })).toHaveText('Dua tab');
      await page.close();
      await progress(other, 3, 3);
      await expect(other.locator('.credits')).toContainText('85');
      await expect(other.locator('.message-assistant')).toHaveCount(3);
    });

    test('says that a workflow is stored here only, and deletes it with the data', async ({
      page,
      server,
    }) => {
      await enter(page, server, { locale });
      await start(page, 'Lokal', ['Satu']);
      await progress(page, 1, 1);
      await page.goto('/#settings');
      await button(page, t('server.resetAction')).click();
      await expect(page.getByRole('dialog')).toContainText(t('server.resetBody'));
      await page
        .getByRole('dialog')
        .getByRole('button', { name: t('reset.confirm') })
        .click();
      // The language goes back to the default as well.
      await expect(notice(page)).toHaveText(createTranslator('id')('server.resetDone'));
      await page.goto('/#workflows');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        createTranslator('id')('nav.workflows'),
      );
      await expect(page.locator('.cards li')).toHaveCount(0);
    });
  });
}
