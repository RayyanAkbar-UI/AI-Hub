import type { Page } from '@playwright/test';
import { formatMicroIdr } from '@ai-hub/i18n';
import { LiveOffReasonSchema, microIdr, type LiveStatus } from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createPool, writeRealApproval } from '../../../packages/storage/src/index.ts';
import {
  createPretendedProvider,
  REAL_MODEL,
  REAL_PER_CALL,
  type PretendedProvider,
} from '../../api/test/pretended-adapter.ts';
import { createTestServer, type Person, type TestServer } from '../../api/test/support.ts';
import { findBrokenWords, findClipped } from '../e2e/layout-checks.ts';
import {
  chooseLanguage,
  expect,
  expectAccessible,
  notice,
  PAGE_DIRECTORY,
  signIn,
  test as base,
  type Locale,
} from './fixtures.ts';
import { wordsOf } from './library.ts';

/*
 * The real server with a provider that is a part of this test process. Nothing leaves the computer,
 * and no question here costs money. Each test has a server of its own, because an approval counts
 * for the whole server.
 */

const SHOTS = process.env.QA_SHOTS;
/** An amount of nothing, however it is written. */
const NOTHING = /(?:Rp|IDR)\s?0(?![\d.,]*[1-9])/;
/** The cost of an answer of the pretended provider. */
const USED = { id: /Rp\s?18,000003/, en: /IDR\s?18\.000003/ } as const;
const HIGHEST = { id: /Rp\s?12\.000,000001/, en: /IDR\s?12,000\.000001/ } as const;

interface Real {
  readonly server: TestServer;
  readonly provider: PretendedProvider;
  readonly person: Person;
  readonly approve: (who?: Person, limit?: number) => Promise<void>;
}

const test = base.extend<{ real: Real }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads the names of the fixtures here.
  real: async ({}, use) => {
    const provider = createPretendedProvider();
    const server = await createTestServer({
      real: provider.connection,
      pageDirectory: PAGE_DIRECTORY,
      maintenanceMs: 50,
    });
    const person = await server.addPerson(100);
    const approve = async (who = person, limit = REAL_PER_CALL * 5): Promise<void> => {
      const owner = createPool({ url: server.cluster.ownerUrl, maxConnections: 1 });
      try {
        await writeRealApproval(
          owner,
          {
            id: randomUUID(),
            ownerId: who.account.id,
            provider: 'openai',
            modelId: REAL_MODEL,
            limitMicroIdr: microIdr(limit),
            maxCalls: 20,
            startsAt: new Date(Date.now() - 1_000).toISOString(),
            endsAt: new Date(Date.now() + 86_400_000).toISOString(),
          },
          REAL_PER_CALL,
        );
      } finally {
        await owner.end();
      }
    };
    await use({ server, provider, person, approve });
    await server.stop();
  },
  baseURL: async ({ real }, use) => use(real.server.browser().origin),
});
test.describe.configure({ timeout: 90_000 });
test.use({ deviceScaleFactor: SHOTS ? 2 : 1 });

for (const locale of ['id', 'en'] as const) {
  const { t } = wordsOf(locale);
  const other: Locale = locale === 'id' ? 'en' : 'id';
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
  const enter = async (page: Page, person: { email: string; password: string }) => {
    await page.goto('/');
    await chooseLanguage(page, locale);
    await signIn(page, { ...person, invite: '' }, locale);
    await page.goto('/#chat/new');
  };
  const kind = (page: Page, name: 'real.choiceReal' | 'real.choiceSimulated') =>
    page.getByRole('radio', { name: t(name), exact: true });
  const link = (page: Page) => page.getByRole('link', { name: t('nav.real'), exact: true });
  const field = (page: Page) =>
    page.getByRole('textbox', { name: t('real.question'), exact: true });
  const check = async (page: Page, question: string): Promise<void> => {
    await kind(page, 'real.choiceReal').check();
    await field(page).fill(question);
    await button(page, t('real.check')).click();
  };
  const confirm = (page: Page) =>
    page.getByRole('dialog').getByRole('button', { name: HIGHEST[locale] }).click();
  const settled = (page: Page) =>
    page.evaluate(() => Promise.allSettled(document.getAnimations().map((one) => one.finished)));
  const fits = async (page: Page, where: string): Promise<void> => {
    expect(await findClipped(page), where).toEqual([]);
    expect(await findBrokenWords(page), where).toEqual([]);
  };
  const shoot = async (page: Page, name: string): Promise<void> => {
    if (!SHOTS) return;
    await settled(page);
    await page.evaluate(() => scrollTo(0, 0));
    // A dialog stands in the middle of the window.
    const fullPage = (await page.getByRole('dialog').count()) === 0;
    await page.screenshot({ path: `${SHOTS}/${name}-${locale}.png`, fullPage });
  };

  test(`one real question is asked, confirmed, answered and exported (${locale})`, async ({
    page,
    real,
  }) => {
    await real.approve();
    const sent: string[] = [];
    page.on('request', (request) => {
      if (/\/real\/runs$/.test(request.url())) sent.push(request.postData() ?? '');
    });
    await enter(page, real.person);
    await expect(kind(page, 'real.choiceSimulated')).toBeChecked();
    // Nothing here claims that every answer is simulated.
    await expect(page.getByText(t('real.welcome'))).toBeVisible();
    await expect(page.getByText(t('onboarding.welcomeBody'))).toHaveCount(0);
    await check(page, 'answer Halo');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(HIGHEST[locale]);
    await expect(dialog).toContainText(t('real.sent', { provider: 'OpenAI' }));
    await expect(dialog).toContainText('answer Halo');
    await expectAccessible(page, 'the confirmation');
    await shoot(page, '02-confirm');

    // Cancelled, by the button and by the keyboard: nothing is sent.
    await dialog.getByRole('button', { name: t('reset.cancel') }).click();
    await button(page, t('real.check')).click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(sent).toEqual([]);
    expect(real.provider.arrived).toEqual([]);

    await button(page, t('real.check')).click();
    await confirm(page);
    await expect(notice(page)).toContainText(t('real.ended.completed'));
    await expect(notice(page)).toContainText(USED[locale]);
    expect(real.provider.arrived).toEqual([{ prompt: 'answer Halo', accepted: REAL_PER_CALL }]);
    expect(sent).toHaveLength(1);
    const messages = page.locator('.messages');
    await expect(messages).toContainText(USED[locale]);
    await expect(messages).toContainText(t('real.badge'));
    await expect(messages).not.toContainText(t('history.simulatedBadge'));
    // It holds one question. There is nothing that would add another one.
    await expect(page.getByText(t('real.oneQuestion'))).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expectAccessible(page, 'the answer');
    await fits(page, 'the answer');
    await shoot(page, '03-answer');

    // Credits are untouched, and the choice is gone.
    await expect(page.locator('.credits')).toContainText('100');
    await page.goto('/#chat/new');
    await expect(kind(page, 'real.choiceSimulated')).toBeChecked();
    await page.goto('/#real');
    await expect(page.locator('main')).toContainText(USED[locale]);

    await page.goto('/#account');
    await expect(page.getByText(t('real.exportAccount'))).toBeVisible();
    const download = page.waitForEvent('download');
    await button(page, t('server.exportAction')).click();
    const file = await readFile(await (await download).path(), 'utf8');
    expect(file).toContain('18000003');
    expect(file).toContain('"live"');
  });

  test(`the choice for real AI is never kept (${locale})`, async ({ page, real }) => {
    await real.approve();
    await enter(page, real.person);
    await kind(page, 'real.choiceReal').check();
    await field(page).fill('answer Halo');
    await expect(page.getByText(t('real.unavailable'))).toBeVisible();
    await page.waitForTimeout(500);
    await page.reload();
    await expect(kind(page, 'real.choiceSimulated')).toBeChecked();
    // The words are still there, as a simulated task.
    await expect(page.getByLabel(t('composer.promptLabel'))).toHaveValue('answer Halo');
    await kind(page, 'real.choiceReal').check();
    await page.goto('/#conversations');
    await page.goto('/#chat/new');
    await expect(kind(page, 'real.choiceSimulated')).toBeChecked();
    expect(real.provider.arrived).toEqual([]);

    // Language and theme change nothing about it.
    await kind(page, 'real.choiceReal').check();
    await chooseLanguage(page, other);
    await expect(
      page.getByRole('textbox', { name: wordsOf(other).t('real.question'), exact: true }),
    ).toHaveValue('answer Halo');
  });

  test(`a question that is too long is not sent (${locale})`, async ({ page, real }) => {
    await real.approve();
    await enter(page, real.person);
    await check(page, 'x'.repeat(2_001));
    await expect(page.locator('main').getByRole('alert')).toContainText(
      t('feedback.tooLong', { limit: 2_000 }),
    );
    await expect(field(page)).toHaveValue('x'.repeat(2_001));
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await field(page).fill(' ');
    await button(page, t('real.check')).click();
    await expect(page.locator('main').getByRole('alert')).toContainText(t('composer.emptyPrompt'));
    expect(real.provider.arrived).toEqual([]);
  });

  test(`an answer that was cut off says so (${locale})`, async ({ page, real }) => {
    await real.approve();
    await enter(page, real.person);
    await check(page, 'cut-off Halo');
    await confirm(page);
    await expect(notice(page)).toContainText(t('real.ended.cutOff'));
    await expect(page.locator('.messages')).toContainText(t('real.cutOff'));
    await page.reload();
    await expect(page.locator('.messages')).toContainText(t('real.cutOff'));
    await expect(page.locator('.messages')).toContainText(USED[locale]);
  });

  test(`a stopped answer with an unknown cost is held, booked and never shown as nothing (${locale})`, async ({
    page,
    browser,
    real,
  }) => {
    await real.approve();
    await enter(page, real.person);
    await check(page, 'wait Halo');
    await confirm(page);
    await expect(page.getByText(t('real.stopNote'))).toBeVisible();
    await expect.poll(() => real.provider.arrived.length).toBe(1);
    await shoot(page, '04-running');
    await button(page, t('real.stop')).click();
    await expect(notice(page)).toContainText(t('real.ended.stopped'));
    await expect(notice(page)).toContainText(HIGHEST[locale]);
    await expect(notice(page)).not.toContainText(NOTHING);
    const conversation = page.url();
    await expect(page.getByText(t('real.costNotHere'))).toBeVisible();
    // The server does not say whether it was the stop or a fault, so the page does not either.
    await expect(page.locator('.messages')).toContainText(t('real.unfinished'));
    await expect(page.locator('.messages')).not.toContainText(t('history.failed'));
    await shoot(page, '05-unknown-cost');
    await page.reload();
    await expect(page.getByText(t('real.costNotHere'))).toBeVisible();
    await expect(page.locator('.messages')).not.toContainText(NOTHING);
    await page.goto('/#real');
    await expect(page.locator('.facts')).toContainText(HIGHEST[locale]);
    // Nothing is booked yet, and the page says that this is not the whole cost.
    await expect(page.locator('.facts')).toContainText(
      t('real.usedOpen', { amount: formatMicroIdr(locale, microIdr(0)) }),
    );

    const context = await browser.newContext({ baseURL: real.server.browser().origin });
    try {
      const admin = await context.newPage();
      await enter(admin, real.server.admin);
      await admin.goto('/#real');
      const held = admin.getByRole('region', { name: t('real.heldTitle'), exact: true });
      await expect(held).toContainText(HIGHEST[locale]);
      // The administrator learns nothing about the person or the question.
      await expect(held).not.toContainText(real.person.account.displayName);
      await expect(held).not.toContainText('Halo');
      // As long as the state cannot be read, nobody says which approval it belongs to.
      await expect(held).not.toContainText(t('real.heldEarlier'));
      let states = 0;
      // The menu asks first, and then the page itself, which gets no answer.
      await admin.route(/\/real$/, (route) => {
        states += 1;
        return states === 1 ? route.continue() : route.abort();
      });
      await admin.reload();
      await expect.poll(() => states).toBeGreaterThan(1);
      await expect(held).toContainText(HIGHEST[locale]);
      await expect(held).not.toContainText(t('real.heldEarlier'));
      await admin.unroute(/\/real$/);
      await admin.reload();
      await expect(held).toContainText(HIGHEST[locale]);
      await expectAccessible(admin, 'the page of an administrator');
      await fits(admin, 'the page of an administrator');
      await shoot(admin, '06-administrator');
      const amount = held.getByLabel(t('real.billed'));
      await amount.fill(locale === 'id' ? '18.25' : '18,25');
      await held.getByRole('button', { name: t('real.settle') }).click();
      await expect(held).toContainText(t('real.billedInvalid'));
      await expect(amount).toBeFocused();
      // A fraction or thousands: nobody can tell.
      await amount.fill(locale === 'id' ? '1,250' : '1.250');
      await expect(held).not.toContainText(t('real.billedInvalid'));
      await amount.press('Enter');
      await expect(held).toContainText(t('real.billedInvalid'));
      await expect(admin.getByRole('dialog')).toHaveCount(0);
      await amount.fill('13000');
      await amount.press('Enter');
      const dialog = admin.getByRole('dialog');
      await expect(dialog).toContainText(HIGHEST[locale]);
      await expect(dialog.locator('.warning')).toBeVisible();
      await dialog.getByRole('button', { name: t('reset.cancel') }).click();
      await amount.fill(locale === 'id' ? '18,25' : '18.25');
      await amount.press('Enter');
      await expect(dialog).toContainText(locale === 'id' ? '18,25' : '18.25');
      await dialog.getByRole('button', { name: t('real.settle') }).click();
      await expect(held).toContainText(t('real.settleDone'));
      await expect(held).toContainText(t('real.heldNone'));
      await expect(admin.locator('.facts')).toContainText(locale === 'id' ? '18,25' : '18.25');
    } finally {
      await context.close();
    }
    await page.goto(conversation);
    await expect(page.getByText(t('real.costNotHere'))).toBeVisible();
  });

  test.describe('one confirmation', () => {
    test.use({ hasTouch: true });

    test(`sends one question, and only a press of its own stops it (${locale})`, async ({
      page,
      real,
    }) => {
      await real.approve(real.person, REAL_PER_CALL * 20);
      await enter(page, real.person);
      const stops: string[] = [];
      page.on('request', (request) => {
        if (request.url().endsWith('/cancel')) stops.push(request.url());
      });
      const send = page.getByRole('dialog').getByRole('button', { name: HIGHEST[locale] });
      const middle = async () => {
        await settled(page);
        const box = await send.boundingBox();
        if (!box) throw new Error('The button is on the screen');
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      };
      const enterTwice = (delay: number) => async () => {
        await send.focus();
        await page.keyboard.press('Enter');
        await page.waitForTimeout(delay);
        await page.keyboard.press('Enter');
      };
      const presses: readonly (readonly [string, () => Promise<void>])[] = [
        ['Enter twice at once', enterTwice(0)],
        ['Enter twice after 75 ms', enterTwice(75)],
        ['Enter twice after 250 ms', enterTwice(250)],
        [
          'a held Enter key',
          async () => {
            await send.focus();
            for (let repeat = 0; repeat < 15; repeat += 1) {
              await page.keyboard.down('Enter');
              await page.waitForTimeout(30);
            }
            await page.keyboard.up('Enter');
          },
        ],
        [
          'a double click',
          async () => {
            const { x, y } = await middle();
            await page.mouse.dblclick(x, y, { delay: 40 });
          },
        ],
        [
          'a double tap',
          async () => {
            const { x, y } = await middle();
            await page.touchscreen.tap(x, y);
            await page.touchscreen.tap(x, y);
          },
        ],
      ];
      const stop = button(page, t('real.stop'));
      for (const [index, [name, press]] of presses.entries()) {
        await page.goto('/#chat/new');
        await check(page, `wait Halo ${index}`);
        await expect(send).toBeVisible();
        await press();
        await expect.poll(() => real.provider.arrived.length, name).toBe(index + 1);
        await expect(page).toHaveURL(/#chat\/(?!new)/);
        await page.waitForTimeout(300);
        await expect(stop, name).toBeVisible();
        expect(stops, name).toHaveLength(index);

        // The second half of a double click that began somewhere else is no decision.
        await stop.dispatchEvent('click', { detail: 2 });
        expect(stops, name).toHaveLength(index);
        // One press of its own is enough. The keyboard reaches the button with one step.
        if (name.includes('double')) await stop.click();
        else {
          await page.keyboard.press('Tab');
          await expect(stop, name).toBeFocused();
          await page.keyboard.press('Enter');
        }
        await expect(notice(page), name).toContainText(t('real.ended.stopped'));
        expect(stops, name).toHaveLength(index + 1);
        // The button is gone, and the focus has a place.
        await expect(page.locator('main h1')).toBeFocused();
      }
    });
  });

  test(`a cost belongs to the question that it was asked for (${locale})`, async ({
    page,
    real,
  }) => {
    await real.approve();
    await enter(page, real.person);
    const starts: string[] = [];
    page.on('request', (request) => {
      if (/\/real\/runs$/.test(request.url())) starts.push(request.url());
    });
    // The first three costs are held back until the test lets them go. A start asks once more.
    const waiting: (() => void)[] = [];
    await page.route(/\/real\/estimates$/, async (route) => {
      if (waiting.length < 3) await new Promise<void>((resolve) => waiting.push(resolve));
      await route.continue();
    });
    const dialog = page.getByRole('dialog');

    await check(page, 'answer first');
    await expect.poll(() => waiting.length).toBe(1);
    await field(page).fill('answer second');
    // The cost of the first text is not wanted any more, and the new one can be asked for at once.
    await expect(button(page, t('real.check'))).toBeVisible();
    const first = page.waitForResponse(/\/real\/estimates$/);
    waiting[0]?.();
    await (await first).finished();
    await page.waitForTimeout(300);
    await expect(dialog).toHaveCount(0);

    await button(page, t('real.check')).click();
    await expect.poll(() => waiting.length).toBe(2);
    waiting[1]?.();
    await expect(dialog).toContainText('answer second');
    await expect(dialog).not.toContainText('answer first');
    await dialog.getByRole('button', { name: t('reset.cancel') }).click();
    await expect(field(page)).toHaveValue('answer second');
    expect(starts).toEqual([]);
    expect(real.provider.arrived).toEqual([]);

    await button(page, t('real.check')).click();
    await expect.poll(() => waiting.length).toBe(3);
    waiting[2]?.();
    await confirm(page);
    await expect(notice(page)).toContainText(t('real.ended.completed'));
    expect(real.provider.arrived.map(({ prompt }) => prompt)).toEqual(['answer second']);
  });

  test(`an incomplete answer says the same after a reload and in its file (${locale})`, async ({
    page,
    real,
  }) => {
    await real.approve();
    await enter(page, real.person);
    const notHere = t('real.costNotHere');
    for (const [script, cost, hasText] of [
      ['refused', USED[locale], true],
      ['nothing-sent', t('real.cost', { amount: formatMicroIdr(locale, microIdr(0)) }), false],
      ['throw', null, false],
    ] as const) {
      await page.goto('/#chat/new');
      await check(page, `${script} Halo`);
      await confirm(page);
      await expect(notice(page), script).toContainText(
        script === 'nothing-sent' ? t('real.costNone') : (cost ?? HIGHEST[locale]),
      );
      const messages = page.locator('.messages');
      const same = async (): Promise<void> => {
        await expect(messages, script).toContainText(t('real.unfinished'));
        await expect(messages, script).toContainText(cost ?? notHere);
        if (cost === null) await expect(messages).not.toContainText(NOTHING);
        else await expect(messages).not.toContainText(notHere);
        await expect(messages.getByText(t('export.noAnswer'))).toHaveCount(hasText ? 0 : 1);
      };
      await same();
      await page.reload();
      await same();
      const download = page.waitForEvent('download');
      await button(page, t('export.action')).click();
      const file = await readFile(await (await download).path(), 'utf8');
      if (cost === null) expect(file).not.toMatch(NOTHING);
      else if (typeof cost === 'string') expect(file).toContain(cost);
      else expect(file).toMatch(cost);
      expect(file.includes(notHere)).toBe(cost === null);
      expect(file.includes(t('export.noAnswer'))).toBe(!hasText);
    }
  });

  test(`a question goes on after the page was reloaded (${locale})`, async ({ page, real }) => {
    await real.approve();
    await enter(page, real.person);
    await check(page, 'wait Halo');
    await confirm(page);
    await expect.poll(() => real.provider.arrived.length).toBe(1);
    await expect(page).toHaveURL(/#chat\/(?!new)/);
    await page.reload();
    await button(page, t('real.stop')).click();
    await expect(notice(page)).toContainText(HIGHEST[locale]);
    expect(real.provider.arrived).toHaveLength(1);
  });

  test(`an administrator ends the approval for good (${locale})`, async ({ page, real }) => {
    await real.approve();
    await enter(page, real.server.admin);
    // The approval names somebody else, so an administrator sees its state and cannot ask.
    await page.goto('/#real');
    await button(page, t('real.endTitle')).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: t('reset.cancel') }).click();
    await expect(page.locator('main')).toContainText(t('real.on'));
    await button(page, t('real.endTitle')).click();
    await dialog.getByRole('button', { name: t('real.endConfirm') }).click();
    await expect(page.locator('main')).toContainText(t('real.endDone'));
    await expect(page.locator('main')).toContainText(t('real.reason.stopped'));
    await page.reload();
    await expect(page.locator('main')).toContainText(t('real.reason.stopped'));
    await expect(button(page, t('real.endTitle'))).toHaveCount(0);
  });

  test(`nobody else learns anything of an approval (${locale})`, async ({ page, real }) => {
    await real.approve();
    const stranger = await real.server.addPerson(100);
    await enter(page, stranger);
    await expect(page.getByLabel(t('composer.promptLabel'))).toBeVisible();
    await expect(link(page)).toHaveCount(0);
    await expect(kind(page, 'real.choiceReal')).toHaveCount(0);
    await page.goto('/#real');
    await expect(page.getByRole('heading', { name: t('real.title') })).toHaveCount(0);
    for (const view of ['about', 'account', 'settings', 'credits']) {
      await page.goto(`/#${view}`);
      await expect(page.locator('main')).not.toContainText(/OpenAI.*(?:Rp|IDR)/);
      await expect(page.getByText(t('real.exportAccount'))).toHaveCount(0);
    }
  });

  test(`every reason has its text on the page and in the form (${locale})`, async ({
    page,
    real,
  }) => {
    await real.approve();
    await enter(page, real.person);
    await expect(link(page)).toBeVisible();
    const status = await page.evaluate(
      async () => (await (await fetch('/api/v1/real')).json()) as unknown,
    );
    const { approval } = status as LiveStatus;
    if (!approval) throw new Error('There is an approval');
    /** What a server would answer. Numbers and reason have to match. */
    const answers = LiveOffReasonSchema.options.map((offReason): object => ({
      ...(status as LiveStatus),
      offReason,
      ...(offReason === 'not_approved' && { approval: null }),
      ...(offReason === 'calls_used' && { calls: approval.maxCalls }),
      ...(offReason === 'amount_used' && { settledMicroIdr: approval.limitMicroIdr }),
      ...(offReason === 'busy' && { reservedMicroIdr: 1 }),
    }));
    let answer: object = {};
    await page.route('**/api/v1/real', (route) => route.fulfill({ json: answer }));
    for (const [index, offReason] of LiveOffReasonSchema.options.entries()) {
      answer = answers[index] ?? {};
      await page.goto('/#real');
      await page.reload();
      if (offReason === 'not_approved') {
        // Nobody but an administrator needs to know that there is none.
        await expect(page.locator('.credits')).toBeVisible();
        await expect(link(page)).toHaveCount(0);
        continue;
      }
      await expect(page.locator('main')).toContainText(t(`real.reason.${offReason}`));
      await expect(page.locator('.facts')).toBeVisible();
      if (offReason === 'price_incomplete') await shoot(page, '07-off');
      await page.goto('/#chat/new');
      await kind(page, 'real.choiceReal').check();
      await expect(page.locator('.real-composer')).toContainText(t(`real.reason.${offReason}`));
      await field(page).fill('answer Halo');
      // It keeps the focus and tells its state, so the keyboard still reaches it.
      await button(page, t('real.check')).press('Enter');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    expect(real.provider.arrived).toEqual([]);
  });

  test(`the new views fit and work by keyboard in both themes (${locale})`, async ({
    page,
    real,
  }) => {
    await real.approve();
    await enter(page, real.person);
    for (const theme of ['settings.themeLight', 'settings.themeDark'] as const) {
      for (const [width, height] of [
        [1280, 800],
        [320, 640],
        // As a window of 1280 by 1024 at 400% zoom.
        [320, 256],
      ] as const) {
        const where = `${theme} ${width}x${height}`;
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto('/#settings');
        await page
          .getByRole('radio', { name: t(theme) })
          .first()
          .check();
        await page.setViewportSize({ width, height });
        await page.goto('/#real');
        await expect(page.locator('.facts')).toBeVisible();
        await settled(page);
        await fits(page, `state, ${where}`);
        await expectAccessible(page, `state, ${where}`);
        if (theme === 'settings.themeLight' && height === 800) await shoot(page, '08-state-light');
        if (theme === 'settings.themeDark' && height === 640) await shoot(page, '09-state-320');
        await page.goto('/#chat/new');
        await kind(page, 'real.choiceReal').check();
        await field(page).fill('answer Halo');
        await settled(page);
        await fits(page, `form, ${where}`);
        await expectAccessible(page, `form, ${where}`);
        if (theme === 'settings.themeDark' && height === 800) await shoot(page, '01-form');
        if (theme === 'settings.themeLight' && height === 640) await shoot(page, '10-form-320');
        await field(page).focus();
        await page.keyboard.press('Tab');
        await expect(button(page, t('real.check'))).toBeFocused();
        await page.keyboard.press('Enter');
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await settled(page);
        await fits(page, `dialog, ${where}`);
        await expectAccessible(page, `dialog, ${where}`);
        // In a very low window, the dialog scrolls to the button that the keyboard reaches.
        const send = dialog.getByRole('button', { name: HIGHEST[locale] });
        await send.focus();
        await expect(send).toBeInViewport();
        await page.keyboard.press('Escape');
        // The focus returns to where the person was.
        await expect(button(page, t('real.check'))).toBeFocused();
      }
    }
    expect(real.provider.arrived).toEqual([]);
  });
}

test('a server without real calls shows the page as before, without an error', async ({
  page,
  server,
}) => {
  const { t } = wordsOf('id');
  const person = await server.addPerson(100);
  const calls: number[] = [];
  page.on('response', (response) => {
    if (response.url().endsWith('/api/v1/real')) calls.push(response.status());
  });
  await page.goto(server.browser().origin);
  await signIn(page, { ...person, invite: '' }, 'id');
  await expect.poll(() => calls).toEqual([404]);
  await expect(page.getByRole('link', { name: t('nav.real'), exact: true })).toHaveCount(0);
  await expect(page.getByText(t('real.choiceReal'), { exact: true })).toHaveCount(0);
  await expect(notice(page)).toBeEmpty();
  expect(calls).toEqual([404]);
});
