import { createTranslator } from '@ai-hub/i18n';
import { expect, test as base, type Page } from '@playwright/test';
import { redeemBody } from '../../apps/api/test/support.ts';
import {
  chooseLanguage,
  notice,
  redeem,
  startTask,
  text,
  type Locale,
} from '../../apps/web-demo/e2e-server/fixtures.ts';
import { fakeVoice, say, voiceCalls } from '../../apps/web-demo/e2e/voice-browser.ts';
import { auditLedger } from '../integration/ledger-audit.ts';
import { createRealServer, type RealServer } from '../integration/real-server.ts';

/* G5, R12 to R14: the built page, the real server process and its real controlled browser. */

const SLOW = { timeout: 30_000 };

const test = base.extend<{ guard: undefined }, { server: RealServer }>({
  server: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads the names of the fixtures here.
    async ({}, use) => {
      const server = await createRealServer();
      await use(server);
      await server.stop();
    },
    { scope: 'worker', timeout: 60_000 },
  ],
  baseURL: async ({ server }, use) => use(server.origin),
  guard: [
    async ({ context, server }, use) => {
      const reached = new Set<string>();
      context.on('request', (request) => {
        const url = new URL(request.url());
        if (url.protocol.startsWith('http')) reached.add(url.origin);
      });
      await use(undefined);
      expect([...reached]).toEqual([server.origin]);
      await expect.poll(() => server.browsers(), SLOW).toEqual([]);
    },
    { auto: true },
  ],
});
test.describe.configure({ timeout: 120_000 });

const steps = (page: Page) => page.locator('.task-log ol > li');
const dialog = (page: Page) => page.getByRole('dialog');
const creditsOf = async (page: Page): Promise<number> =>
  Number(/\d+/.exec(await page.locator('.credits').innerText())?.[0]);

/** Everything that this browser keeps for the page in its database. */
const inTheDatabase = (page: Page): Promise<string> =>
  page.evaluate(async () => {
    const answerOf = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(new Error(request.error?.message));
      });
    const parts: unknown[] = [];
    for (const { name } of await indexedDB.databases()) {
      const database = await answerOf(indexedDB.open(name ?? ''));
      for (const store of database.objectStoreNames) {
        parts.push(await answerOf(database.transaction(store).objectStore(store).getAll()));
      }
      database.close();
    }
    return JSON.stringify(parts);
  });

/** Goes on with Tab until the element with this name has the focus. */
const tabTo = async (page: Page, name: string): Promise<void> => {
  await expect(page.getByRole('button', { name, exact: true })).toBeVisible(SLOW);
  for (let count = 0; count < 80; count += 1) {
    const focused = await page.evaluate(() => {
      const { activeElement } = document;
      return activeElement?.getAttribute('aria-label') ?? activeElement?.textContent.trim();
    });
    if (focused === name) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`The keyboard does not reach "${name}".`);
};

for (const locale of ['id', 'en'] as const satisfies Locale[]) {
  const t = createTranslator(locale);
  const enter = async (page: Page, server: RealServer): Promise<string> => {
    const person = redeemBody(await server.invite());
    await page.goto('/');
    if (locale === 'en') await chooseLanguage(page, locale);
    await redeem(page, person, locale);
    return person.email;
  };
  const register = async (page: Page): Promise<void> => {
    await page.goto('/#agent');
    await startTask(page, locale, 'Daftar');
  };
  const pause = async (page: Page): Promise<void> => {
    await page.getByRole('button', { name: t('pause.action') }).click();
    await expect(notice(page)).toHaveText(t('pause.on'), SLOW);
  };
  const runsOf = async ({ owner }: RealServer, email: string): Promise<string[]> => {
    const { rows } = await owner.query<{ status: string }>(
      `SELECT runs.status FROM runs JOIN auth."user" AS person ON person.id = runs.owner_id
       WHERE person.email = $1 ORDER BY runs.created_at`,
      [email],
    );
    return rows.map(({ status }) => status);
  };

  test.describe(`Phase 5 from the page to the browser, ${locale}`, () => {
    test('a form is sent with the keyboard alone, and pictures and passages are real', async ({
      page,
      server,
    }) => {
      await enter(page, server);
      await page.goto('/#agent');
      await page.getByRole('textbox', { name: text[locale].prompt }).fill('Daftar');
      const cost = t('billing.estimate', { credits: 10 });
      await expect(page.locator('.composer .cost')).toContainText(cost);
      await page.keyboard.press('Enter');
      await tabTo(page, t('pause.action'));
      await page.keyboard.press('Enter');
      await expect(notice(page)).toHaveText(t('pause.on'), SLOW);
      await tabTo(page, t('pause.resume'));
      await page.keyboard.press('Enter');

      await expect(dialog(page)).toBeVisible(SLOW);
      const address = locale === 'id' ? 'lokakarya/pendaftaran' : 'en/workshop/registration';
      await expect(dialog(page)).toContainText(`https://balai-arunika.example/${address}`);
      await expect(dialog(page).locator('.sent-values dd')).toHaveCount(3);
      const deny = dialog(page).getByRole('button', { name: t('approval.deny') });
      await expect(deny).toBeFocused();
      await expect(steps(page).nth(6)).toContainText(t('browser.planned'));
      await tabTo(page, t('approval.approve'));
      await page.keyboard.press('Enter');

      await expect(notice(page)).toContainText(t('server.runCompleted'), SLOW);
      await expect(steps(page).filter({ hasText: t('browser.done') })).toHaveCount(9);
      expect(await creditsOf(page)).toBe(490);
      await steps(page).nth(5).locator('button[aria-expanded=false]').click();
      const width = () =>
        steps(page)
          .nth(5)
          .locator('img')
          .evaluate((image: HTMLImageElement) => image.naturalWidth);
      await expect.poll(width).toBeGreaterThan(600);

      // Every claim stands beside a passage of a page that was read.
      await page.goto('/#research');
      await startTask(page, locale, locale === 'id' ? 'minum kopi' : 'coffee habits');
      await expect(notice(page)).toContainText(t('server.runCompleted'), SLOW);
      const used = page.locator('.task-log ul > li').filter({ hasText: t('research.used') });
      // By their titles, because a citation has the address behind a redirect.
      const read = await used.locator('p:first-child').allInnerTexts();
      expect(read.length).toBeGreaterThan(1);
      const claims = await page.locator('.sources li').allInnerTexts();
      expect(claims.length).toBeGreaterThan(1);
      for (const claim of claims) {
        expect(
          read.filter((title) => claim.includes(title)),
          claim,
        ).toHaveLength(1);
        expect(claim).toMatch(/“[^”]{10,}”/);
      }
    });

    test('media costs what stood beside the start, and its files are whole', async ({
      page,
      server,
    }) => {
      const email = await enter(page, server);
      await page.goto('/#studio');
      const choose = (name: string, value: string) =>
        page.getByRole('combobox', { name }).selectOption(value);
      let left = 500;
      for (const { format, name, value, cost } of [
        { format: 'image', name: t('media.count'), value: '4', cost: 45 },
        { format: 'audio', name: t('media.length'), value: '20', cost: 15 },
        { format: 'video', name: t('media.length'), value: '30', cost: 65 },
      ]) {
        await page.goto('/#studio');
        await choose(t('composer.format'), format);
        await choose(name, value);
        await expect(page.locator('.composer .estimate')).toHaveText(
          t('billing.estimate', { credits: cost }),
        );
        await startTask(page, locale, 'Poster');
        await expect(notice(page)).toContainText(t('server.runCompleted'), SLOW);
        left -= cost;
        expect(await creditsOf(page)).toBe(left);
      }
      const { rows } = await server.owner.query<{ mime: string; size: number }>(
        `SELECT mime, octet_length(content) AS size FROM artifacts
         JOIN auth."user" AS person ON person.id = artifacts.owner_id WHERE person.email = $1`,
        [email],
      );
      expect(rows.map(({ mime }) => mime).sort()).toEqual([
        'audio/wav',
        ...Array<string>(4).fill('image/png'),
        'video/webm',
      ]);
      for (const { size } of rows) expect(size).toBeGreaterThan(1_000);
    });

    test('what is said and asked is in no log, not on the server, and gone after its deletion', async ({
      page,
      server,
    }) => {
      const [said, asked] = [`ucapan${crypto.randomUUID()}`, `tanya${crypto.randomUUID()}`];
      const inTheTab = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
      await fakeVoice(page);
      await enter(page, server);
      await page.goto('/#research');
      await page.getByRole('button', { name: t('voice.speak') }).click();
      await page.getByRole('button', { name: t('voice.consentYes') }).click();
      await expect(page.getByRole('button', { name: t('voice.finish') })).toBeVisible();
      await say(page, said);
      await page.getByRole('button', { name: t('voice.finish') }).click();
      const prompt = page.getByRole('textbox', { name: text[locale].prompt });
      await expect(prompt).toHaveValue(new RegExp(said));
      // Words in the draft are nowhere else, and no language package was asked for.
      expect(await inTheTab()).not.toContain(said);
      expect(await server.dump()).not.toContain(said);
      expect(await voiceCalls(page)).toMatchObject({ opened: 1, install: 0 });

      await startTask(page, locale, `${locale === 'id' ? 'minum kopi' : 'coffee habits'} ${asked}`);
      await expect(notice(page)).toContainText(t('server.runCompleted'), SLOW);
      expect(await inTheDatabase(page)).toContain(asked);
      await page.goto('/#conversations');
      await page
        .getByRole('main')
        .getByRole('button', { name: text[locale].deleteConversation })
        .click();
      await dialog(page).getByRole('button').last().click();
      await expect.poll(() => inTheDatabase(page), SLOW).not.toContain(asked);
      const stored = await server.dump();
      const log = server.output.join('');
      for (const word of [said, asked]) {
        expect(log).not.toContain(word);
        expect(stored).not.toContain(word);
        expect(await inTheTab()).not.toContain(word);
      }
    });

    for (const state of ['running', 'paused', 'asking'] as const) {
      test(`a killed server is told as it was, while the task was ${state}`, async ({
        page,
        server,
      }) => {
        const email = await enter(page, server);
        await register(page);
        if (state === 'paused') await pause(page);
        else if (state === 'asking') await expect(dialog(page)).toBeVisible(SLOW);
        else await expect(steps(page).first()).toBeVisible(SLOW);
        await server.end('SIGKILL');
        await page.waitForTimeout(500);
        await server.begin();
        await expect(notice(page)).toContainText(t('server.runHeld', { held: 10 }), SLOW);
        await expect(dialog(page)).toHaveCount(0);
        await expect(page.locator('.stop-bar')).toHaveCount(0);
        // The form was not sent, and nothing says that it was.
        await expect(
          steps(page).filter({
            hasText: t('browser.submit', { target: locale === 'id' ? 'Daftar' : 'Register' }),
          }),
        ).toHaveCount(0);
        expect(await runsOf(server, email)).toEqual(['failed']);
        await page.reload();
        await expect(page.locator('.message-assistant')).toHaveCount(1);
        // The next task works, and nothing of the old one goes on.
        await register(page);
        await dialog(page)
          .getByRole('button', { name: t('approval.deny') })
          .click(SLOW);
        await expect(notice(page)).toContainText(t('server.runCompleted'), SLOW);
        expect(await runsOf(server, email)).toEqual(['failed', 'completed']);
        expect((await auditLedger(server.owner)).problems).toEqual([]);
      });
    }

    for (const [name, paths] of [
      ['start and the yes', ['runs', 'runs/*/decision']],
      ['pause, the going on and the yes', ['runs/*/pause', 'runs/*/resume', 'runs/*/decision']],
    ] as const) {
      test(`a lost answer to the ${name} does nothing twice`, async ({ page, server }) => {
        const email = await enter(page, server);
        const lost: string[] = [];
        for (const path of paths) {
          await page.route(`**/${path}`, async (route) => {
            if (route.request().method() !== 'POST' || lost.includes(path)) {
              return route.continue();
            }
            lost.push(path);
            await route.fetch();
            await route.abort();
          });
        }
        await register(page);
        if (paths.length === 3) {
          await page.getByRole('button', { name: t('pause.action') }).click();
          await page.getByRole('button', { name: t('pause.resume') }).click(SLOW);
        }
        await dialog(page)
          .getByRole('button', { name: t('approval.approve') })
          .click(SLOW);
        await expect(notice(page)).toContainText(t('server.runCompleted'), SLOW);
        expect(lost).toEqual(paths);
        expect(await runsOf(server, email)).toEqual(['completed']);
        expect(await creditsOf(page)).toBe(490);
        await expect(steps(page).nth(6)).toContainText(t('browser.done'));
      });
    }

    test('two tabs work side by side, and a deletion in one ends the task of the other', async ({
      page,
      context,
      server,
    }) => {
      const email = await enter(page, server);
      await register(page);
      await pause(page);
      const other = await context.newPage();
      await other.goto('/#research');
      await startTask(other, locale, locale === 'id' ? 'minum kopi' : 'coffee habits');
      await expect(notice(other)).toContainText(t('server.runCompleted'), SLOW);
      await expect(notice(page)).toHaveText(t('pause.on'));

      await page.getByRole('button', { name: t('pause.resume') }).click();
      await expect(dialog(page)).toBeVisible(SLOW);
      await other.goto('/#conversations');
      await other
        .getByRole('main')
        .getByRole('button', { name: text[locale].deleteConversation })
        .last()
        .click();
      await dialog(other).getByRole('button').last().click();
      await expect(dialog(page)).toHaveCount(0, SLOW);
      await expect.poll(() => runsOf(server, email), SLOW).toEqual(['cancelled', 'completed']);
      await expect.poll(() => creditsOf(page)).toBe(490);
      expect((await auditLedger(server.owner)).problems).toEqual([]);
    });
  });
}
