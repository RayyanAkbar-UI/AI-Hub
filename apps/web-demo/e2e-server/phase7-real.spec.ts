import type { Locator, Page } from '@playwright/test';
import { formatMicroIdr } from '@ai-hub/i18n';
import { readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Person } from '../../api/test/support.ts';
import {
  ANSWER,
  answerParts,
  answers,
  approveAtServer,
  auditReal,
  costOf,
  createStage,
  EXTRA,
  HIGHEST,
  inputsOf,
  QUESTION,
  staysSilent,
  stopsHalfway,
  TOKENS,
  type Behaviour,
  type Stage,
} from '../../../tests/integration/phase7-support.ts';
import { findBrokenWords, findClipped } from '../e2e/layout-checks.ts';
import {
  chooseLanguage,
  expect,
  expectAccessible,
  notice,
  PAGE_DIRECTORY,
  signIn,
  test as base,
} from './fixtures.ts';
import { wordsOf } from './library.ts';

/*
 * P7-08, part 2: the whole way of a real question in a browser, with the ledger, the adapter, the
 * transport and the key file of the product. Only the provider is pretended. It answers over TLS on
 * this computer. A pass here says nothing about what a real provider answers or bills.
 */

/** An amount of nothing, however it is written. */
const NOTHING = /(?:Rp|IDR)\s*0(?![\d.,]*[1-9])/;
const COST = costOf(TOKENS);
const SCREENS = [
  [1280, 800],
  [320, 640],
  // A window of 1280 by 1024 at 400% zoom.
  [320, 256],
] as const;

const test = base.extend<{ stage: Stage }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads the names of the fixtures here.
  stage: async ({}, use) => {
    const stage = await createStage(undefined, PAGE_DIRECTORY);
    await use(stage);
    expect(await auditReal(stage.owner)).toEqual([]);
    await stage.stop();
  },
  baseURL: async ({ stage }, use) => use(stage.server.browser().origin),
});
test.describe.configure({ timeout: 120_000 });

/** Everything that this browser keeps for the page, as text. */
const storedIn = (page: Page): Promise<string> =>
  page.evaluate(async () => {
    const parts = [JSON.stringify(localStorage), JSON.stringify(sessionStorage)];
    for (const { name = '' } of await indexedDB.databases()) {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const opening = indexedDB.open(name);
        opening.onsuccess = () => resolve(opening.result);
        opening.onerror = () => reject(new Error('It cannot be opened'));
      });
      for (const store of database.objectStoreNames) {
        const all = database.transaction(store).objectStore(store).getAll();
        await new Promise((resolve) => (all.onsuccess = resolve));
        parts.push(JSON.stringify(all.result));
      }
      database.close();
    }
    return parts.join('\n');
  });

/** Presses Tab until the keyboard is there, as somebody without a mouse has to. */
const reach = async (page: Page, target: Locator): Promise<void> => {
  await expect(target).toBeVisible();
  for (let steps = 0; steps < 80; steps += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error('The keyboard does not reach it');
};

for (const locale of ['id', 'en'] as const) {
  const { t } = wordsOf(locale);
  const money = (amount: Parameters<typeof formatMicroIdr>[1]) => formatMicroIdr(locale, amount);
  const button = (page: Page | Locator, name: string) =>
    page.getByRole('button', { name, exact: true });
  const kind = (page: Page, name: 'real.choiceReal' | 'real.choiceSimulated') =>
    page.getByRole('radio', { name: t(name), exact: true });
  const field = (page: Page) =>
    page.getByRole('textbox', { name: t('real.question'), exact: true });
  const dialogOf = (page: Page) => page.getByRole('dialog');
  const send = (page: Page) => button(dialogOf(page), t('real.send', { amount: money(HIGHEST) }));
  const main = (page: Page) => page.locator('main');
  const enter = async (page: Page, person: Person): Promise<void> => {
    await page.goto('/');
    await chooseLanguage(page, locale);
    await signIn(page, { ...person, invite: '' }, locale);
    await page.goto('/#chat/new');
  };
  const quote = async (page: Page, question = QUESTION): Promise<void> => {
    await kind(page, 'real.choiceReal').check();
    await field(page).fill(question);
    await button(page, t('real.check')).click();
    await expect(send(page)).toBeVisible();
  };
  const download = async (page: Page, press: () => Promise<void>): Promise<string> => {
    const waiting = page.waitForEvent('download');
    await press();
    return readFile(await (await waiting).path(), 'utf8');
  };

  test(`the administrator asks, reads, exports and ends it by keyboard alone (${locale})`, async ({
    page,
    stage,
  }) => {
    const { admin } = stage.server;
    // As on Rayyan's laptop: one account that asks and administrates.
    await approveAtServer(stage, admin);
    await enter(page, admin);
    await reach(page, kind(page, 'real.choiceSimulated'));
    await page.keyboard.press('ArrowRight');
    await expect(kind(page, 'real.choiceReal')).toBeChecked();
    await reach(page, field(page));
    await page.keyboard.type(QUESTION);
    await reach(page, button(page, t('real.check')));
    await page.keyboard.press('Enter');
    await expect(dialogOf(page)).toContainText(money(HIGHEST));
    expect(stage.provider.connections()).toBe(0);
    await reach(page, send(page));
    await page.keyboard.press('Enter');
    await expect(notice(page)).toContainText(t('real.ended.completed'));
    await expect(notice(page)).toContainText(money(COST));
    await expect(notice(page)).not.toContainText(NOTHING);
    await expect(page.locator('.messages')).toContainText(ANSWER);
    expect(stage.provider.questions).toHaveLength(1);
    expect(stage.provider.questions[0]?.key).toBe(`Bearer ${stage.key}`);

    // The conversation as a file, and again after a reload.
    await page.reload();
    await expect(page.locator('.messages')).toContainText(money(COST));
    const exportButton = button(page, t('export.action'));
    const conversation = await download(page, async () => {
      await reach(page, exportButton);
      await page.keyboard.press('Enter');
    });
    for (const part of [QUESTION, ANSWER, t('real.exportNotice'), money(COST)]) {
      expect(conversation).toContain(part);
    }
    expect(conversation).not.toMatch(NOTHING);
    expect(conversation).not.toContain(t('export.simulated'));

    await page.goto('/#account');
    const account = await download(page, async () => {
      await reach(page, button(page, t('server.exportAction')));
      await page.keyboard.press('Enter');
    });
    expect(account).toContain(String(COST));

    // The total is exactly this one answer.
    await page.goto('/#real');
    await expect(page.locator('.facts')).toContainText(money(COST));
    await expect(page.locator('.facts')).toContainText(t('real.callsOf', { used: 1, limit: 20 }));
    await reach(page, button(page, t('real.endTitle')));
    await page.keyboard.press('Enter');
    await reach(page, button(dialogOf(page), t('real.endConfirm')));
    await page.keyboard.press('Enter');
    await expect(main(page)).toContainText(t('real.endDone'));
    await expect(main(page)).toContainText(t('real.reason.stopped'));

    // After the end, the keyboard reaches the button, and it does nothing.
    await page.goto('/#chat/new');
    await kind(page, 'real.choiceReal').check();
    await field(page).fill(QUESTION);
    await reach(page, button(page, t('real.check')));
    await page.keyboard.press('Enter');
    await expect(main(page)).toContainText(t('real.reason.stopped'));
    await expect(dialogOf(page)).toHaveCount(0);
    expect(stage.provider.questions).toHaveLength(1);

    // The key is nowhere in the browser or in a file from it.
    const stored = await storedIn(page);
    expect(stored).toContain(QUESTION);
    for (const text of [stored, conversation, account, await page.content()]) {
      expect(text).not.toContain(stage.key);
    }
  });

  // One confirmation sends one question, and only a deliberate press stops it (QA-P7-08-02).
  const impatient: readonly (readonly [string, (page: Page) => Promise<void>])[] = [
    ...[0, 30, 60, 90, 200].map(
      (wait) =>
        [
          `Enter twice, ${wait} ms apart`,
          async (page: Page) => {
            await send(page).focus();
            await page.keyboard.press('Enter');
            await page.waitForTimeout(wait);
            await page.keyboard.press('Enter');
          },
        ] as const,
    ),
    [
      'Enter held down',
      async (page) => {
        await send(page).focus();
        // Every further `down` is a repetition, as a keyboard sends it.
        for (let times = 0; times < 25; times += 1) {
          await page.keyboard.down('Enter');
          await page.waitForTimeout(30);
        }
        await page.keyboard.up('Enter');
      },
    ],
    ['a double click', (page) => send(page).dblclick()],
    [
      'a double tap',
      async (page) => {
        const box = await send(page).boundingBox();
        if (!box) throw new Error('The button is not there');
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
        await page.touchscreen.tap(x, y);
        await page.touchscreen.tap(x, y);
      },
    ],
  ];
  test.describe(() => {
    test.use({ hasTouch: true });
    for (const [name, press] of impatient) {
      test(`${name}: one question is sent and not stopped (${locale})`, async ({ page, stage }) => {
        await approveAtServer(stage, stage.person);
        await enter(page, stage.person);
        await quote(page);
        // Longer than every press here.
        stage.provider.behaviour = (response) => {
          setTimeout(() => answers()(response), 1_500);
        };
        await press(page);
        await expect(notice(page)).toContainText(t('real.ended.completed'));
        await expect(notice(page)).toContainText(money(COST));
        expect(stage.provider.questions).toHaveLength(1);
        expect((await stage.status()).held.count).toBe(0);
      });
    }
  });

  // The provider ended the answer and said what it used, but it is no complete answer.
  const incomplete: readonly (readonly [string, Behaviour, boolean])[] = [
    ['failed after some text', answers(TOKENS, { status: 'failed' }), true],
    [
      'ended without any text',
      (response) => {
        const [first, , last] = answerParts(TOKENS, { output: [] });
        response.writeHead(200, { 'content-type': 'text/event-stream' }).end(first + last);
      },
      false,
    ],
  ];
  for (const [name, behaviour, hasText] of incomplete) {
    test(`a known cost stays with an answer that ${name} (${locale})`, async ({ page, stage }) => {
      stage.provider.behaviour = behaviour;
      await approveAtServer(stage, stage.person);
      await enter(page, stage.person);
      await quote(page);
      await send(page).click();
      await expect(notice(page)).toContainText(t('real.costKnown', { amount: money(COST) }));
      const messages = page.locator('.messages');
      for (const again of [false, true]) {
        if (again) await page.reload();
        await expect(messages).toContainText(t('real.cost', { amount: money(COST) }));
        await expect(messages).toContainText(t('real.unfinished'));
        await expect(messages.getByText(ANSWER)).toHaveCount(hasText ? 1 : 0);
        await expect(messages.getByText(t('export.noAnswer'))).toHaveCount(hasText ? 0 : 1);
        await expect(main(page)).not.toContainText(t('real.costNotHere'));
      }
      const file = await download(page, () => button(page, t('export.action')).click());
      expect(file).toContain(t('real.cost', { amount: money(COST) }));
      expect(file).toContain(t('export.unfinished'));
      expect(file.includes(ANSWER)).toBe(hasText);
      await page.goto('/#account');
      const account = await download(page, () => button(page, t('server.exportAction')).click());
      expect(account).toContain(String(COST));
      expect((await stage.status()).held.count).toBe(0);
    });
  }

  test(`a server that starts again never turns a sent question into a free one (${locale})`, async ({
    page,
    stage,
  }) => {
    stage.provider.behaviour = stopsHalfway;
    await approveAtServer(stage, stage.person);
    await enter(page, stage.person);
    await quote(page);
    await send(page).click();
    await expect.poll(() => stage.provider.questions.length).toBe(1);
    await expect(page.locator('.messages')).toContainText(ANSWER);
    await stage.server.restart();
    await expect.poll(async () => (await stage.status()).held.count).toBe(1);
    await expect(main(page)).toContainText(t('real.costNotHere'), { timeout: 30_000 });
    await page.reload();
    await expect(main(page)).toContainText(t('real.costNotHere'));
    await expect(page.locator('.conversation')).not.toContainText(NOTHING);
    expect(stage.provider.questions).toHaveLength(1);
  });

  test(`the confirmation shows the words that are sent (${locale})`, async ({ page, stage }) => {
    const { provider } = stage;
    await approveAtServer(stage, stage.person);
    await enter(page, stage.person);
    // The amount of an older text arrives after the person has changed it.
    let release: (() => void) | undefined;
    await page.route(/\/real\/estimates$/, async (route) => {
      if (!release) await new Promise<void>((resolve) => (release = resolve));
      await route.continue();
    });
    await kind(page, 'real.choiceReal').check();
    await field(page).fill('Teks lama');
    await button(page, t('real.check')).click();
    await expect.poll(() => release !== undefined).toBe(true);
    const words = `<b>"Baris" {satu}</b>\n\n  ${'kata '.repeat(380)}akhir \\ 日本 🙂`;
    await field(page).fill(words);
    release?.();
    await page.waitForTimeout(500);
    await expect(dialogOf(page)).toHaveCount(0);

    await page.setViewportSize({ width: 320, height: 256 });
    await button(page, t('real.check')).click();
    const shown = dialogOf(page).locator('.message-text');
    await expect(shown).toBeVisible();
    expect(await shown.textContent()).toBe(words);
    expect(await findClipped(page)).toEqual([]);
    await expectAccessible(page, 'a long question');
    await reach(page, send(page));
    await expect(send(page)).toBeInViewport();
    expect(provider.connections()).toBe(0);
    await page.keyboard.press('Enter');
    await expect(notice(page)).toContainText(money(COST));
    expect(provider.questions).toHaveLength(1);
    const sent = JSON.parse(provider.questions[0]?.body ?? '{}') as object;
    const texts: string[] = [];
    JSON.stringify(sent, (key, value: unknown) => {
      if (key === 'text' && typeof value === 'string') texts.push(value);
      return value;
    });
    expect(texts.map((text) => JSON.parse(text) as unknown)).toEqual([
      { kind: 'question', text: words },
    ]);
  });

  const refuses =
    (status: number): Behaviour =>
    (response) => {
      response
        .writeHead(status, { 'content-type': 'application/json' })
        .end(JSON.stringify({ error: { message: 'Invented', type: 'invented' } }));
    };
  const unknown: readonly (readonly [string, Behaviour, boolean])[] = [
    ['stopped half way', stopsHalfway, true],
    ['stopped in silence', staysSilent, true],
    ['wrong key', refuses(401), false],
    ['too many requests', refuses(429), false],
    ['fault of the provider', refuses(500), false],
  ];
  for (const [name, behaviour, isStopped] of unknown) {
    test(`an unknown cost is never nothing: ${name} (${locale})`, async ({
      page,
      stage,
      browser,
    }) => {
      const { person, provider, server } = stage;
      provider.behaviour = behaviour;
      await approveAtServer(stage, person);
      await enter(page, person);
      await quote(page);
      await send(page).click();
      if (isStopped) {
        await expect.poll(() => provider.questions.length).toBe(1);
        if (behaviour === stopsHalfway) {
          await expect(page.locator('.messages')).toContainText(ANSWER);
        }
        await button(page, t('real.stop')).click();
      }
      await expect(notice(page)).toContainText(t('real.costUnknown', { amount: money(HIGHEST) }));
      await expect(notice(page)).not.toContainText(NOTHING);
      await expect(notice(page)).not.toContainText(t('real.costNone'));

      // The history, before and after a reload.
      for (const again of [false, true]) {
        if (again) await page.reload();
        await expect(main(page)).toContainText(t('real.costNotHere'));
        await expect(page.locator('.conversation')).not.toContainText(NOTHING);
      }
      const file = await download(page, () => button(page, t('export.action')).click());
      expect(file).toContain(t('real.costNotHere'));
      expect(file).not.toMatch(NOTHING);

      // The browser does not keep the held amount, because another one may be booked later.
      await expect
        .poll(async () => (await storedIn(page)).includes(String(HIGHEST)), { timeout: 10_000 })
        .toBe(false);
      expect(await storedIn(page)).toContain(QUESTION);

      // The export of the account names neither a cost nor a zero.
      await page.goto('/#account');
      const account = JSON.parse(
        await download(page, () => button(page, t('server.exportAction')).click()),
      ) as unknown;
      const real = JSON.stringify(account);
      expect(real).toContain('UNKNOWN_USAGE');
      expect(real).not.toMatch(/"amountMicroIdr":0\b/);

      // The total says that a cost is missing, for the person and for the administrator.
      const context = await browser.newContext({ baseURL: server.browser().origin });
      try {
        const admin = await context.newPage();
        await enter(admin, server.admin);
        for (const one of [page, admin]) {
          await one.goto('/#real');
          const facts = one.locator('.facts');
          await expect(facts).toContainText(
            t('real.heldCount', { amount: money(HIGHEST), count: 1 }),
          );
          const used = facts.locator('dt', { hasText: t('real.used') }).locator('+ dd');
          await expect(used).toHaveText(t('real.usedOpen', { amount: money(0 as typeof HIGHEST) }));
        }
        const held = admin.getByRole('region', { name: t('real.heldTitle'), exact: true });
        await expect(held).toContainText(money(HIGHEST));
        await expect(held).not.toContainText(NOTHING);
        await expect(held).not.toContainText(t('real.heldEarlier'));
      } finally {
        await context.close();
      }
      expect(provider.questions).toHaveLength(1);
    });
  }

  test(`nothing is sent without the confirmation of this amount (${locale})`, async ({
    page,
    stage,
  }) => {
    const { person, provider } = stage;
    await approveAtServer(stage, person);
    const starts: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.endsWith('/real/runs')) starts.push(request.url());
    });
    await enter(page, person);
    const nothing = async (): Promise<void> => {
      await page.waitForTimeout(300);
      expect(starts).toEqual([]);
      expect(provider.connections()).toBe(0);
    };

    // Enter and Ctrl+Enter in the field, Cancel, Escape, another page, going back, a reload.
    await kind(page, 'real.choiceReal').check();
    await field(page).fill(QUESTION);
    await field(page).press('Enter');
    await field(page).press('Control+Enter');
    await nothing();
    await field(page).fill(QUESTION);
    for (const leave of [
      () => button(dialogOf(page), t('reset.cancel')).click(),
      () => page.keyboard.press('Escape'),
      () => page.goto('/#credits').then(() => page.goBack()),
      () => page.reload(),
    ]) {
      await quote(page);
      await leave();
      await expect(dialogOf(page)).toHaveCount(0);
      await nothing();
    }
    // The choice did not outlive the reload, and nothing in the browser remembers it.
    await expect(kind(page, 'real.choiceSimulated')).toBeChecked();
    // A new tab of the same person begins with a simulation too.
    const second = await page.context().newPage();
    await second.goto('/#chat/new');
    await expect(kind(second, 'real.choiceSimulated')).toBeChecked();
    await second.close();

    // The exchange rate rises while the person reads the amount.
    await quote(page);
    await stage.enter(inputsOf({ ...EXTRA, rate: '20001' }));
    await send(page).click();
    await expect(notice(page)).toContainText(t('real.reason.above_accepted'));
    expect(provider.connections()).toBe(0);
    await expect(field(page)).toHaveValue(QUESTION);

    // It falls: the smaller amount is reserved, and the same question may be sent.
    await stage.enter(inputsOf());
    await quote(page);
    await stage.enter(inputsOf({ ...EXTRA, rate: '19000' }));
    provider.behaviour = staysSilent;
    await send(page).click();
    await expect.poll(() => provider.questions.length).toBe(1);
    const { reservedMicroIdr } = await stage.status();
    expect(reservedMicroIdr).toBeLessThan(HIGHEST);

    // A second tab cannot ask at the same time and says why.
    const other = await page.context().newPage();
    await other.goto('/#chat/new');
    await kind(other, 'real.choiceReal').check();
    await field(other).fill('Satu lagi');
    await expect(main(other)).toContainText(t('real.reason.busy'));
    await button(other, t('real.check')).press('Enter');
    await expect(dialogOf(other)).toHaveCount(0);
    await other.close();
    await button(page, t('real.stop')).click();
    await expect(notice(page)).toContainText(money(reservedMicroIdr));
    expect(provider.questions).toHaveLength(1);
  });

  for (const theme of ['settings.themeLight', 'settings.themeDark'] as const) {
    test(`every state of money fits and is accessible, ${theme} (${locale})`, async ({
      page,
      stage,
    }) => {
      const { admin } = stage.server;
      await approveAtServer(stage, admin);
      await enter(page, admin);
      await page.goto('/#settings');
      await page
        .getByRole('radio', { name: t(theme) })
        .first()
        .check();
      const look = async (where: string, act?: (size: string) => Promise<void>): Promise<void> => {
        for (const [width, height] of SCREENS) {
          const at = `${where}, ${width}x${height}`;
          await page.setViewportSize({ width, height });
          await act?.(at);
          await page.evaluate(() =>
            Promise.allSettled(document.getAnimations().map((one) => one.finished)),
          );
          expect(await findClipped(page), at).toEqual([]);
          expect(await findBrokenWords(page), at).toEqual([]);
          await expectAccessible(page, at);
        }
        await page.setViewportSize({ width: 1280, height: 800 });
      };

      await page.goto('/#chat/new');
      await quote(page);
      await send(page).click();
      await expect(notice(page)).toContainText(money(COST));
      await look('a known cost');
      const { questions } = stage.provider;
      stage.provider.behaviour = stopsHalfway;
      await page.goto('/#chat/new');
      await quote(page);
      await send(page).click();
      await expect.poll(() => questions.length).toBe(2);
      await expect(page.locator('.messages')).toContainText(ANSWER);
      await look('while it runs');
      await button(page, t('real.stop')).click();
      await expect(notice(page)).toContainText(money(HIGHEST));
      await look('an unknown cost');
      await page.goto('/#conversations');
      await look('the list of conversations');
      await page.goto('/#real');
      const held = page.getByRole('region', { name: t('real.heldTitle'), exact: true });
      const bill = held.getByLabel(t('real.billed'));
      await expect(bill).toBeVisible();
      await look('a held cost');
      for (const [amount, text] of [
        ['0', t('real.settleZero')],
        ['20000', money(HIGHEST)],
      ] as const) {
        await bill.fill(amount);
        await bill.press('Enter');
        await expect(dialogOf(page)).toContainText(text);
        await look(`a bill of ${amount}`, async () => {
          const last = button(dialogOf(page), t('real.settle'));
          await button(dialogOf(page), t('reset.cancel')).focus();
          await page.keyboard.press('Tab');
          await expect(last).toBeFocused();
          await expect(last).toBeInViewport();
        });
        await page.keyboard.press('Escape');
        await expect(dialogOf(page)).toHaveCount(0);
      }
      // Thousands or a fraction? Nobody can tell, so nothing is booked (QA-P7-08-03).
      await bill.fill(locale === 'id' ? '1,250' : '1.250');
      await bill.press('Enter');
      await expect(held).toContainText(t('real.billedInvalid'));
      await expect(dialogOf(page)).toHaveCount(0);
      await bill.fill('1.000,5.0');
      await bill.press('Enter');
      await expect(held).toContainText(t('real.billedInvalid'));
      await look('a bill that cannot be read');
      await button(page, t('real.endTitle')).click();
      await look('the end of the approval', async () => {
        const last = button(dialogOf(page), t('real.endConfirm'));
        await button(dialogOf(page), t('reset.cancel')).focus();
        await page.keyboard.press('Tab');
        await expect(last).toBeFocused();
        await expect(last).toBeInViewport();
      });
      await button(dialogOf(page), t('real.endConfirm')).click();
      await expect(main(page)).toContainText(t('real.endDone'));
      await look('after the end');
      expect(questions).toHaveLength(2);
    });
  }
}

test('the demo page, the Windows app and the extension hold no address of a real question', () => {
  // The Windows app shows the files of the demo page.
  const filesIn = (folder: string): readonly string[] =>
    readdirSync(join(import.meta.dirname, '../../..', folder), {
      recursive: true,
      withFileTypes: true,
    })
      .filter((entry) => entry.isFile() && /\.(?:js|html|json)$/.test(entry.name))
      .map((entry) => readFileSync(join(entry.parentPath, entry.name), 'utf8'));
  const routes = /\/real(?:\/runs|\/estimates|\/held|\/stop)?["'`]|api\.openai\.com/;
  for (const folder of ['apps/web-demo/dist', 'apps/extension/dist']) {
    const files = filesIn(folder);
    expect(files.length, folder).toBeGreaterThan(1);
    expect(files.filter((text) => routes.test(text)).length, folder).toBe(0);
  }
  // The same search finds them where they belong.
  expect(filesIn('apps/api/dist/page').some((text) => routes.test(text))).toBe(true);
});
