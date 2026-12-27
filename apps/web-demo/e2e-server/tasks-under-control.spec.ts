import { ErrorSchema } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import type { ActResult, BrowserWorker, PreparedForm } from '@ai-hub/orchestrator';
import { createMockProvider } from '@ai-hub/providers';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createEngine } from '../../api/src/engine.ts';
import { createFakeBrowser, createTestServer, type TestServer } from '../../api/test/support.ts';
import { findClipped } from '../e2e/layout-checks.ts';
import {
  chooseLanguage,
  enter,
  expect,
  expectAccessible,
  notice,
  newPerson,
  PAGE_DIRECTORY,
  redeem,
  signIn,
  signOut,
  startTask,
  test as base,
} from './fixtures.ts';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const LONG = 'panjang'.repeat(70);
const TRICKY = '<b id="planted">x</b> \u202Egnp.exe';
const FIELDS: PreparedForm['fields'] = [
  { label: 'Nama peserta', name: 'nama', value: 'Peserta Contoh', isHidden: false },
  { label: 'Catatan', name: 'catatan', value: LONG, isHidden: false },
  { label: 'Telepon', name: 'telepon', value: '', isHidden: false },
  { label: '', name: 'kegiatan', value: 'peta-kota', isHidden: true },
  { label: 'Nama berkas', name: 'berkas', value: TRICKY, isHidden: false },
];

interface Gate {
  /** What a model puts before each claim of its next research report. */
  readonly claimWith: (text: string) => void;
  /** The browser waits at the next action of this kind until `release`. */
  readonly holdAt: (type: string) => { readonly reached: Promise<unknown>; release: () => void };
  /** The next action of this kind ends like this. */
  readonly answer: (type: string, result: ActResult) => void;
  /** How long a model waits before each of its words. */
  readonly writeEvery: (milliseconds: number) => void;
}

const createControlledBrowser = (): Gate & {
  readonly browser: BrowserWorker;
  readonly provider: ReturnType<typeof createMockProvider>;
} => {
  let held: { at: string; reached: () => void; open: Promise<unknown> } | undefined;
  const answers = new Map<string, ActResult>();
  let pauseMs = 5;
  let beforeClaim = '';
  const fake = createFakeBrowser(async (type) => {
    if (held?.at === type) {
      const { reached, open } = held;
      held = undefined;
      reached();
      await open;
    }
    const answer = answers.get(type);
    answers.delete(type);
    return answer ?? (type === 'screenshot' ? { outcome: 'done', image: PNG } : undefined);
  });
  const mock = createMockProvider({
    pause: () => new Promise((resolve) => setTimeout(resolve, pauseMs)),
  });
  return {
    browser: {
      isAvailable: () => true,
      open: async (signal) => {
        const session = await fake.open(signal);
        return {
          ...session,
          prepareForm: async (button) => {
            const form = await session.prepareForm(button);
            return 'outcome' in form ? form : { ...form, fields: FIELDS };
          },
        };
      },
    },
    holdAt: (at) => {
      const reached = Promise.withResolvers<undefined>();
      const open = Promise.withResolvers<undefined>();
      held = { at, reached: () => reached.resolve(undefined), open: open.promise };
      return { reached: reached.promise, release: () => open.resolve(undefined) };
    },
    answer: (type, result) => void answers.set(type, result),
    writeEvery: (milliseconds) => {
      pauseMs = milliseconds;
    },
    claimWith: (text) => {
      beforeClaim = text;
    },
    provider: {
      ...mock,
      async *stream(request, signal, call) {
        const start = '"claim":"';
        // Writes nothing until somebody stops it.
        if (request.prompt.includes('hang') && !signal.aborted) {
          await new Promise((resolve) => signal.addEventListener('abort', resolve));
        }
        for await (const event of mock.stream(request, signal, call)) {
          if (event.kind === 'text.delta' && call?.sources && beforeClaim !== '') {
            const text = event.payload.text.replaceAll(start, `${start}${beforeClaim}`);
            yield { ...event, payload: { ...event.payload, text } };
          } else yield event;
        }
      },
    },
  };
};

const test = base.extend<object, { gate: Gate; server: TestServer; controlled: Controlled }>({
  controlled: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads the names of the fixtures here.
    async ({}, use) => {
      const { browser, provider, ...gate } = createControlledBrowser();
      const server = await createTestServer({
        engine: createEngine({
          pauseMs: 20,
          browser,
          provider,
        }),
        pageDirectory: PAGE_DIRECTORY,
      });
      await use({ gate, server });
      await server.stop();
    },
    { scope: 'worker', timeout: 60_000 },
  ],
  gate: [async ({ controlled }, use) => use(controlled.gate), { scope: 'worker' }],
  server: [async ({ controlled }, use) => use(controlled.server), { scope: 'worker' }],
});
interface Controlled {
  readonly gate: Gate;
  readonly server: TestServer;
}

const steps = (page: Page) => page.locator('.task-log ol > li');
const bar = (page: Page) => page.locator('.stop-bar');
const press = (page: Page, name: string) => bar(page).getByRole('button', { name }).click();
/** The browser may go on only after the server was asked. It could reach the question first. */
const pressPause = async (page: Page, name: string): Promise<void> => {
  const asked = page.waitForRequest('**/runs/*/pause');
  await press(page, name);
  await asked;
};
/**
 * Everything that a second look at the same task has to show again. A slow server lets the task take
 * its screenshot before the pause, and the buttons of a file come once it is in the library.
 */
const shownLog = async (page: Page): Promise<string> => {
  await expect(steps(page).locator('.artifact:not(:has(.button-row))')).toHaveCount(0);
  return (await steps(page).allInnerTexts()).join('\n');
};

for (const locale of ['id', 'en'] as const) {
  const t = createTranslator(locale);
  const PICTURE = locale === 'id' ? 'tangkapan-layar-1.png' : 'screenshot-1.png';
  const begin = async (page: Page, view: 'agent' | 'research' = 'agent', prompt = 'Daftarkan') => {
    await page.goto(`/#${view}`);
    await startTask(page, locale, prompt);
  };

  test.describe(`research and the controlled browser, ${locale}`, () => {
    test.beforeEach(({ page, server }) => enter(page, server, { locale }));

    test('shows the plan before the first action, asks with every value, and keeps the log', async ({
      page,
      gate,
    }) => {
      const first = gate.holdAt('open');
      await page.goto('/#agent');
      await expect(page.locator('main')).toContainText(t('browser.intro'));
      await expect(page.locator('main')).toContainText(t('browser.keeps'));
      await startTask(page, locale, 'Daftarkan');
      await first.reached;
      await expect(steps(page)).toHaveCount(9);
      await expect(page.locator('.task-log')).toContainText(t('browser.plan'));
      for (const step of await steps(page).all())
        await expect(step).toContainText(t('browser.planned'));
      await expect(steps(page).filter({ hasText: t('browser.needsApproval') })).toHaveCount(1);
      await expectAccessible(page, 'plan');
      first.release();

      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText(t('browser.approvalIntro'));
      const values = dialog.locator('.sent-values dd');
      await expect(values).toHaveText([
        'Peserta Contoh',
        LONG,
        t('approval.emptyValue'),
        'peta-kota',
        '<b id="planted">x</b> [U+202E]gnp.exe',
      ]);
      await expect(page.locator('#planted')).toHaveCount(0);
      await expect(dialog.locator('.sent-values dt').nth(3)).toContainText('kegiatan');
      await expect(dialog.getByRole('button', { name: t('approval.deny') })).toBeFocused();
      await expectAccessible(page, 'approval');
      await dialog.getByRole('button', { name: t('approval.approve') }).click();

      await expect(notice(page)).toContainText(t('server.runCompleted'));
      await expect(notice(page)).not.toContainText(t('server.actionMissed'));
      await expect(page.locator('.task-log')).toContainText(t('browser.log'));
      await expect(steps(page).filter({ hasText: t('browser.done') })).toHaveCount(9);
      // Each screenshot stands at its step, and nowhere else.
      await expect(steps(page).nth(5)).toContainText(PICTURE);
      await expect(page.getByText(PICTURE)).toHaveCount(1);
      const name = PICTURE;
      await steps(page)
        .nth(5)
        .getByRole('button', { name: t('artifact.preview', { name }) })
        .click();
      await expect(steps(page).nth(5).locator('img')).toBeVisible();

      const downloading = page.waitForEvent('download');
      await page.getByRole('button', { name: t('export.action') }).click();
      const file = await readFile(await (await downloading).path(), 'utf8');
      expect(file).toContain(t('browser.log'));
      expect(file).toContain(PICTURE.replaceAll(/[-.]/g, String.raw`\$&`));
      expect(file).toContain(t('research.passage', { text: '' }).slice(0, 8));

      await page.reload();
      await expect(steps(page).filter({ hasText: t('browser.done') })).toHaveCount(9);
      await expectAccessible(page, 'log');
    });

    test('says what was refused, and that the rest was not done', async ({ page, gate }) => {
      await begin(page);
      await page
        .getByRole('dialog')
        .getByRole('button', { name: t('approval.deny') })
        .click();
      await expect(notice(page)).toContainText(t('server.runCompleted'));
      await expect(steps(page).nth(6)).toContainText(t('browser.denied'));
      await expect(steps(page).nth(7)).toContainText(t('browser.skipped'));

      gate.answer('fill', { outcome: 'blocked', reason: 'sensitive_action' });
      await begin(page);
      const blocked = page.locator('.task-log').last().locator('ol > li').nth(3);
      await expect(blocked).toContainText(t('browser.blocked'));
      await expect(blocked).toContainText(t('browser.whySensitive'));
    });

    test('pauses, shows it in every view and after a reload, and goes on', async ({
      page,
      gate,
    }) => {
      const reading = gate.holdAt('read');
      await begin(page);
      await reading.reached;
      await pressPause(page, t('pause.action'));
      await expect(notice(page)).toHaveText(t('pause.waiting'));
      reading.release();
      await expect(notice(page)).toHaveText(t('pause.on'));
      const goOn = bar(page).getByRole('button', { name: t('pause.resume') });
      await expect(goOn).toBeFocused();
      const clock = bar(page).locator('.pause-time');
      await expect(clock).toContainText(/ (?:10:00|9:5\d)/);
      // Heard once, and not every second.
      const heard = bar(page).locator('[aria-live]');
      const minutes = locale === 'id' ? '10 menit' : '10 minutes';
      await expect(heard).toHaveText(t('pause.left', { time: minutes }));
      const before = await shownLog(page);
      await expectAccessible(page, 'pause');

      for (const view of ['settings', 'projects', 'chat/new']) {
        await page.goto(`/#${view}`);
        await expect(clock).toBeVisible();
      }
      await page.goto('/#agent');
      await page.goBack();
      await page.goto('/#conversations');
      await page.reload();
      await expect(notice(page)).toHaveText(t('pause.on'));
      await page.locator('main a[href*="/"]').first().click();
      await expect(steps(page)).toHaveCount(9);
      expect(await shownLog(page)).toBe(before);

      await press(page, t('pause.resume'));
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(clock).toHaveCount(0);
      // An open question is there again after a reload, with the same values.
      await page.reload();
      await expect(page.getByRole('dialog').locator('.sent-values dd').nth(1)).toHaveText(LONG);
      await page
        .getByRole('dialog')
        .getByRole('button', { name: t('approval.approve') })
        .click();
      await expect(notice(page)).toContainText(t('server.runCompleted'));
    });

    test('another tab shows a paused task once the first one is closed', async ({
      page,
      context,
      gate,
    }) => {
      const reading = gate.holdAt('read');
      await begin(page);
      await reading.reached;
      await pressPause(page, t('pause.action'));
      reading.release();
      await expect(notice(page)).toHaveText(t('pause.on'));
      const address = page.url();
      const before = await shownLog(page);
      await page.close();
      const second = await context.newPage();
      await second.goto(address);
      await expect(notice(second)).toHaveText(t('pause.on'));
      await expect(steps(second)).toHaveCount(9);
      expect(await shownLog(second)).toBe(before);
      await press(second, t('run.stop'));
      await expect(notice(second)).toContainText(t('server.runStopped'));
    });

    // QA-G5-05: 400% zoom of a window of 1280 x 1024 pixels, and of 1440 x 900.
    // QA-G6-03: narrow windows in which the bar stays on top, because they are high enough.
    for (const size of [
      { width: 320, height: 256 },
      { width: 360, height: 225 },
      { width: 640, height: 421 },
      { width: 320, height: 480 },
      { width: 320, height: 568 },
      { width: 390, height: 500 },
      { width: 360, height: 640 },
    ]) {
      test(`a pause hides no control in focus at ${size.width} x ${size.height}`, async ({
        page,
        gate,
      }) => {
        const reading = gate.holdAt('read');
        await begin(page);
        await reading.reached;
        await pressPause(page, t('pause.action'));
        reading.release();
        await expect(notice(page)).toHaveText(t('pause.on'));
        await page.setViewportSize(size);
        for (const view of ['agent', 'ask', 'account']) {
          await page.goto(`/#${view}`);
          await expect(bar(page)).toBeVisible();
          const visited = new Set<string>();
          const keys = ['Tab', 'Shift+Tab'].flatMap((key) => Array<string>(45).fill(key));
          for (const key of keys) {
            await page.keyboard.press(key);
            const focused = await page.evaluate(() => {
              const element = document.activeElement;
              // The page moves the focus to the title of a new view. That is no control.
              if (!element || element.matches('body, [tabindex="-1"]')) return undefined;
              const { left, right, top, bottom } = element.getBoundingClientRect();
              const isSeen = [0.1, 0.5, 0.9].some((part) =>
                [0.1, 0.5, 0.9].some((side) => {
                  const x = left + (right - left) * side;
                  const y = top + (bottom - top) * part;
                  const found = document.elementFromPoint(x, y);
                  return found !== null && (element.contains(found) || found.contains(element));
                }),
              );
              return { name: element.outerHTML.slice(0, 200), isSeen };
            });
            if (!focused) continue;
            expect(focused, `${view}, ${key}`).toEqual({ ...focused, isSeen: true });
            visited.add(focused.name);
          }
          // The walk went through the page.
          expect(visited.size, view).toBeGreaterThan(8);
        }
        // The pause can still be ended with the keyboard.
        await bar(page)
          .getByRole('button', { name: t('run.stop') })
          .press('Enter');
        await expect(notice(page)).toContainText(t('server.runStopped'));
      });
    }

    test('a stop in a pause keeps the screenshots and says so', async ({ page, gate }) => {
      const picture = gate.holdAt('screenshot');
      await begin(page);
      await picture.reached;
      await pressPause(page, t('pause.action'));
      picture.release();
      await expect(notice(page)).toHaveText(t('pause.on'));
      // It can be looked at now, and not only once the task has ended.
      await expect(
        steps(page)
          .nth(5)
          .getByRole('button', { name: t('artifact.downloadNamed', { name: PICTURE }) }),
      ).toBeVisible();
      await press(page, t('run.stop'));
      await expect(notice(page)).toContainText(t('server.runStopped'));
      const answer = page.locator('.message-assistant');
      await expect(answer).toContainText(t('browser.keeps'));
      await expect(answer.locator('.task-log ol > li').nth(5)).toContainText(PICTURE);
      await page.goto('/#studio');
      await expect(page.locator('.created-files')).toContainText(PICTURE);
    });

    test('says that a decision, a pause or a going on came too late', async ({ page, gate }) => {
      const refuse = (path: string) =>
        page.route(path, (route) =>
          route.fulfill({
            status: 409,
            json: ErrorSchema.parse({
              code: 'INVALID_INPUT',
              humanMessage: 'Too late',
              requestId: crypto.randomUUID(),
              retryable: false,
              details: {},
            }),
          }),
        );
      await refuse('**/runs/*/decision');
      await refuse('**/runs/*/pause');
      const reading = gate.holdAt('read');
      await begin(page);
      await reading.reached;
      await pressPause(page, t('pause.action'));
      await expect(notice(page)).toHaveText(t('pause.refused'));
      await page.unroute('**/runs/*/pause');
      await pressPause(page, t('pause.action'));
      reading.release();
      await expect(notice(page)).toHaveText(t('pause.on'));
      await refuse('**/runs/*/resume');
      await press(page, t('pause.resume'));
      await expect(notice(page)).toHaveText(t('pause.over'));
      await page.unroute('**/runs/*/resume');
      await press(page, t('pause.resume'));
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: t('approval.approve') }).click();
      await expect(notice(page)).toHaveText(t('approval.late'));
      await dialog.getByRole('button', { name: t('approval.stopTask') }).click();
      await expect(notice(page)).toContainText(t('server.runStopped'));
    });

    for (const state of ['paused', 'waiting'] as const) {
      test(`one button stops a ${state} task and a step of a workflow`, async ({ page, gate }) => {
        gate.writeEvery(400);
        try {
          await page.goto('/#workflows/new');
          await page.getByRole('textbox', { name: t('workflow.name') }).fill('Dua');
          for (const index of [0, 1]) {
            if (index > 0) await page.getByRole('button', { name: t('workflow.addStep') }).click();
            const step = page.locator('.workflow-step').nth(index);
            await step.getByRole('textbox', { name: t('workflow.stepTitle') }).fill(`L${index}`);
            await step
              .getByRole('textbox', { name: t('workflow.partText', { number: 1 }) })
              .fill('Ceritakan');
          }
          await page.getByRole('button', { name: t('workflow.save'), exact: true }).click();
          await expect(notice(page)).toContainText(t('workflow.savedNotice'));
          const reading = gate.holdAt('read');
          await begin(page);
          await reading.reached;
          await page.goto('/#workflows');
          await page.getByRole('link', { name: 'Dua' }).first().click();
          await page.getByRole('button', { name: t('workflow.check') }).click();
          await page.getByRole('button', { name: t('workflow.accept', { credits: 10 }) }).click();
          await expect(page).toHaveURL(/#workflows\/run\//);
          await expect(page.getByText(t('workflow.statusRunning')).first()).toBeVisible();
          const stopAll = page.getByRole('button', { name: t('run.stopAll') });
          if (state === 'paused') {
            await pressPause(page, t('pause.action'));
            reading.release();
            await expect(notice(page)).toHaveText(t('pause.on'));
            await stopAll.click();
          } else {
            reading.release();
            await page
              .getByRole('dialog')
              .getByRole('button', { name: t('run.stopAll') })
              .click();
          }
          await expect(notice(page)).toContainText(t('server.runStopped'));
          await expect(page.locator('.page-title')).toContainText(t('workflow.statusCancelled'), {
            timeout: 15_000,
          });
          await expect(bar(page)).toHaveCount(0);
        } finally {
          gate.writeEvery(5);
        }
      });
    }

    test('shows every page of a research task, and the passage of each claim', async ({ page }) => {
      await begin(page, 'research', 'Rangkum kebiasaan minum kopi');
      await expect(notice(page)).toContainText(t('server.runCompleted'));
      const pages = page.locator('.task-log ul > li');
      await expect(pages.filter({ hasText: t('research.used') }).first()).toBeVisible();
      const blocked = pages.filter({ hasText: t('research.blocked') });
      await expect(blocked.first()).toContainText(t('research.whyAddress'));
      await expect(pages.filter({ hasText: t('research.failed') }).first()).toBeVisible();
      await expect(page.locator('.task-log a')).toHaveCount(0);
      const claims = page.locator('.sources li');
      const passage = t('research.passage', { text: '' }).slice(0, 9);
      for (const claim of await claims.all()) await expect(claim).toContainText(passage);
      expect(await claims.count()).toBeGreaterThan(1);
      await expectAccessible(page, 'research');
    });

    test('names what no one sees in a claim, while the report is written and afterwards', async ({
      page,
      gate,
    }) => {
      gate.claimWith(String.raw`\u202E\u200B`);
      try {
        await page.goto('/#research');
        // Looks at every text that the page ever shows.
        await page.evaluate(() => {
          const look = (): void => {
            const text = document.querySelector('main')?.textContent ?? '';
            if (/[\u202E\u200B]/.test(text)) document.body.dataset['raw'] = 'yes';
            const live = document.querySelector('.live .message-text')?.textContent ?? '';
            if (live.includes('[U+202E][U+200B]')) document.body.dataset['live'] = 'yes';
          };
          new MutationObserver(look).observe(document.body, {
            childList: true,
            characterData: true,
            subtree: true,
          });
        });
        await startTask(page, locale, 'Rangkum kebiasaan minum kopi');
        await expect(notice(page)).toContainText(t('server.runCompleted'));
        const answer = page.locator('.message-assistant');
        await expect(answer.locator('.message-text')).toContainText('[U+202E][U+200B]');
        await expect(answer.locator('.sources li').first()).toContainText('[U+202E][U+200B]');
        await expect(page.locator('body')).toHaveAttribute('data-live', 'yes');
        await expect(page.locator('body')).not.toHaveAttribute('data-raw');
        await page.reload();
        await expect(answer.locator('.message-text')).toContainText('[U+202E][U+200B]');
        expect(await page.locator('main').textContent()).not.toMatch(/[\u202E\u200B]/);
      } finally {
        gate.claimWith('');
      }
    });

    for (const from of ['the bar', 'the question'] as const) {
      test(`${from} stops the tasks of this tab, and a workflow of another tab goes on`, async ({
        page,
        context,
        gate,
      }) => {
        const startWorkflow = async (own: Page, title: string): Promise<void> => {
          await own.goto('/#workflows/new');
          await own.getByRole('textbox', { name: t('workflow.name') }).fill(title);
          for (const [index, prompt] of ['hang', 'Dua'].entries()) {
            if (index > 0) await own.getByRole('button', { name: t('workflow.addStep') }).click();
            const step = own.locator('.workflow-step').nth(index);
            await step.getByRole('textbox', { name: t('workflow.stepTitle') }).fill(`L${index}`);
            await step
              .getByRole('textbox', { name: t('workflow.partText', { number: 1 }) })
              .fill(prompt);
          }
          await own.getByRole('button', { name: t('workflow.save'), exact: true }).click();
          await own.getByRole('button', { name: t('workflow.check') }).click();
          await own.getByRole('button', { name: t('workflow.accept', { credits: 10 }) }).click();
          await expect(own).toHaveURL(/#workflows\/run\//);
          await expect(own.getByRole('link', { name: t('workflow.toConversation') })).toBeVisible();
        };
        /** What is stored of the run of the other tab, whatever a page shows. */
        const stored = async (): Promise<string> => other.locator('.workflow-run').innerText();
        await startWorkflow(page, 'Milik tab lain');
        const other = page;
        const address = other.url();
        const before = await stored();
        const stops: string[] = [];
        other.on('request', (request) => {
          if (request.url().endsWith('/cancel')) stops.push(request.url());
        });
        const own = await context.newPage();
        // One task here and one there are not several in this tab.
        const reading = gate.holdAt(from === 'the bar' ? 'read' : 'submit');
        await begin(own);
        const dialog = own.getByRole('dialog');
        const all = { name: t('run.stopAll') };
        if (from === 'the bar') {
          await reading.reached;
          await own.goto('/#settings');
          await expect(bar(own)).toBeVisible();
        } else await expect(dialog).toBeVisible();
        await expect(own.getByRole('button', all)).toHaveCount(0);
        if (from === 'the question') {
          await dialog.getByRole('button', { name: t('approval.stopTask') }).click();
          await expect(notice(own)).toContainText(t('server.runStopped'));
        }
        await startWorkflow(own, 'Milik tab ini');
        const ownAddress = own.url();
        if (from === 'the question') {
          await begin(own);
          await expect(dialog).toBeVisible();
          await dialog.getByRole('button', all).click();
        } else await bar(own).getByRole('button', all).click();
        reading.release();
        await expect(notice(own)).toContainText(t('server.runStopped'));
        await own.goto(ownAddress);
        await expect(own.locator('.page-title')).toContainText(t('workflow.statusCancelled'), {
          timeout: 15_000,
        });
        // The other one is the same in both tabs, and nobody has asked the server to stop it.
        await own.goto(address);
        await expect(own.locator('.page-title')).toContainText('Milik tab lain');
        for (const one of [own, other]) {
          await expect(one.locator('.page-title')).toContainText(t('workflow.statusRunning'));
          expect(await one.locator('.workflow-run').innerText()).toBe(before);
        }
        expect(stops).toEqual([]);
        await other.getByRole('button', { name: t('workflow.stop') }).click();
        await expect(other.locator('.page-title')).toContainText(t('workflow.statusCancelled'));
      });
    }

    test('the plan, a pause, the question, the log and the pages fit every width in both themes', async ({
      page,
      gate,
    }) => {
      test.setTimeout(90_000);
      const themes = locale === 'id' ? ['Gelap', 'Terang'] : ['Dark', 'Light'];
      const fits = async (where: string): Promise<void> => {
        for (const width of [320, 390, 768, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          expect(await findClipped(page), `${where} at ${width}`).toEqual([]);
        }
        for (const name of themes) {
          await page.getByRole('radio', { name }).first().check();
          await page.evaluate(() =>
            Promise.all(document.getAnimations().map((one) => one.finished)),
          );
          await expectAccessible(page, `${where}, ${name}`);
        }
      };
      const reading = gate.holdAt('read');
      await begin(page);
      await reading.reached;
      await pressPause(page, t('pause.action'));
      reading.release();
      await expect(notice(page)).toHaveText(t('pause.on'));
      await fits('a pause');
      await press(page, t('pause.resume'));
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      // 720 by 450 is a window of 1440 by 900 at 200%.
      for (const size of [
        { width: 720, height: 450 },
        { width: 320, height: 900 },
        { width: 1440, height: 900 },
      ]) {
        await page.setViewportSize(size);
        expect(await findClipped(page), `the question at ${size.width}`).toEqual([]);
      }
      await dialog.getByRole('button', { name: t('approval.approve') }).click();
      await expect(notice(page)).toContainText(t('server.runCompleted'));
      await fits('the log');
      await begin(page, 'research', 'Rangkum kebiasaan minum kopi');
      await expect(notice(page)).toContainText(t('server.runCompleted'));
      await fits('the pages');
    });

    test('the question fits a small and an enlarged window, and yes comes after the values', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 320, height: 480 });
      await begin(page);
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      const sizes = await dialog.evaluate((own) => ({
        top: own.scrollTop,
        tooWide: own.scrollWidth - own.clientWidth,
        cut: [...own.querySelectorAll('dd')].filter((dd) => dd.scrollWidth > dd.clientWidth).length,
      }));
      expect(sizes).toEqual({ top: 0, tooWide: 0, cut: 0 });
      const approve = dialog.getByRole('button', { name: t('approval.approve') });
      const last = dialog.locator('.sent-values dd').last();
      expect(
        await last.evaluate(
          (dd, button) => dd.compareDocumentPosition(button) & 4,
          await approve.elementHandle(),
        ),
      ).toBe(4);
      await page.keyboard.press('Tab');
      await expect(dialog.getByRole('button', { name: t('approval.stopTask') })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(approve).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(notice(page)).toContainText(t('server.runCompleted'));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    });
  });

  // QA-G5-04: what the Account page says before a sign-out.
  test(`a paused task waits through a sign-out as the page says, ${locale}`, async ({
    page,
    server,
    gate,
  }) => {
    const person = await newPerson(server);
    await page.goto('/');
    if (locale !== 'id') await chooseLanguage(page, locale);
    await redeem(page, person, locale);
    const reading = gate.holdAt('read');
    await begin(page);
    await reading.reached;
    await pressPause(page, t('pause.action'));
    reading.release();
    await expect(notice(page)).toHaveText(t('pause.on'));
    await page.goto('/#account');
    const told = page.getByText(t('server.signOutBody', { minutes: 10 }));
    await expect(told).toBeVisible();
    await expect(told).toContainText(locale === 'id' ? '10 menit' : '10 minutes');
    await signOut(page, locale);
    await signIn(page, person, locale);
    await expect(notice(page)).toHaveText(t('pause.on'));
    await press(page, t('pause.resume'));
    await page
      .getByRole('dialog')
      .getByRole('button', { name: t('approval.deny') })
      .click();
    await expect(notice(page)).toContainText(t('server.runCompleted'));
  });

  test(`a computer without a browser says so before the start, ${locale}`, async ({ browser }) => {
    const server = await createTestServer({
      engine: createEngine({ pauseMs: 5 }),
      pageDirectory: PAGE_DIRECTORY,
    });
    const context = await browser.newContext({ baseURL: server.browser().origin });
    try {
      const page = await context.newPage();
      await enter(page, server, { locale });
      await page.goto('/#agent');
      await expect(page.locator('main .warning')).toHaveText(t('browser.notInstalled'));
      await expect(page.getByRole('button', { name: t('run.start') })).toBeDisabled();
    } finally {
      await context.close();
      await server.stop();
    }
  });
}
