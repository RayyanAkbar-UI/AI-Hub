import AxeBuilder from '@axe-core/playwright';
import { MAX_PROMPT_CHARS } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import type { Page } from '@playwright/test';
import { chooseLanguage, expect, expectCost, skipIntroduction, test } from './fixtures.ts';
import { answerAfterInstall, fakeVoice, finishReading, say, voiceCalls } from './voice-browser.ts';

const passesAxe = async (page: Page) => {
  await page.waitForFunction(() =>
    document.getAnimations().every(({ playState }) => playState === 'finished'),
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
};

for (const locale of ['id', 'en'] as const) {
  const t = createTranslator(locale);
  const button = (page: Page, key: Parameters<typeof t>[0] & `voice.${string}`) =>
    page.getByRole('button', { name: t(key as 'voice.speak'), exact: true });
  const prompt = (page: Page) => page.getByRole('textbox', { name: t('composer.promptLabel') });
  const state = (page: Page) => page.locator('.dictation [aria-live]');
  const open = async (page: Page) => {
    await page.goto('/');
    await skipIntroduction(page);
    await chooseLanguage(page, locale);
    await page.goto('/#chat/new');
  };
  /** The microphone is open afterwards. */
  const agree = async (page: Page) => {
    await button(page, 'voice.speak').click();
    await button(page, 'voice.consentYes').click();
    await expect(state(page)).toContainText(t('voice.open'));
  };

  test.describe(`voice in ${locale}`, () => {
    test('asks before the first use, adds the words to the draft and starts nothing', async ({
      page,
    }) => {
      await fakeVoice(page);
      await open(page);
      await expect(state(page)).toHaveText(t('voice.closed'));
      await prompt(page).fill('Halo');
      await expectCost(page);
      expect(await voiceCalls(page)).toMatchObject({ available: 0, install: 0, opened: 0 });

      await button(page, 'voice.speak').click();
      const dialog = page.getByRole('dialog', { name: t('voice.consentTitle') });
      for (const key of [
        'voice.consentLocal',
        'voice.consentWords',
        'voice.consentEnds',
      ] as const) {
        await expect(dialog).toContainText(t(key));
      }
      await expect(dialog).toContainText(t('voice.consentMicrophone', { seconds: 60 }));
      await passesAxe(page);
      // Escape is a no.
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(button(page, 'voice.speak')).toBeFocused();
      expect(await voiceCalls(page)).toMatchObject({ available: 0, opened: 0 });

      await agree(page);
      await expect(page.locator('.microphone-open')).toBeInViewport();
      await passesAxe(page);
      // The person can type while they speak.
      await prompt(page).fill('Halo semua');
      await say(page, 'apa kabar');
      await expect(prompt(page)).toHaveValue('Halo semua');
      await button(page, 'voice.finish').click();
      await expect(prompt(page)).toHaveValue('Halo semua apa kabar');
      await expect(state(page)).toHaveText(t('voice.added'));
      await expect(page.locator('.microphone-open')).toHaveCount(0);
      await expect(button(page, 'voice.speak')).toBeFocused();
      await expect(page.locator('.message')).toHaveCount(0);

      // The agreement holds until the page is closed, and nothing about it is stored.
      await button(page, 'voice.speak').click();
      await expect(state(page)).toContainText(t('voice.open'));
      await button(page, 'voice.finish').click();
      await expect(state(page)).toHaveText(t('voice.nothing'));
      expect(await voiceCalls(page)).toMatchObject({ available: 2, install: 0, opened: 2 });
      const stored = await page.evaluate(() =>
        JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
      );
      expect(stored).not.toMatch(/voice|speech|microphone/i);
      await page.reload();
      await button(page, 'voice.speak').click();
      await expect(dialog).toBeVisible();
    });

    test('the microphone closes and forgets the words in every other case', async ({ page }) => {
      await fakeVoice(page);
      await open(page);
      await prompt(page).fill('Tetap');
      await agree(page);
      for (const leave of [
        () => page.keyboard.press('Escape'),
        () => button(page, 'voice.cancel').click(),
      ]) {
        if ((await page.locator('.microphone-open').count()) === 0) {
          await button(page, 'voice.speak').click();
        }
        await expect(state(page)).toContainText(t('voice.open'));
        await say(page, 'rahasia');
        await leave();
        await expect(state(page)).toHaveText(t('voice.discarded'));
        await expect(prompt(page)).toHaveValue('Tetap');
      }

      // A task that the person starts takes only what stands there.
      await button(page, 'voice.speak').click();
      await expect(state(page)).toContainText(t('voice.open'));
      await say(page, 'rahasia');
      await expectCost(page);
      await page.getByRole('button', { name: t('run.start') }).click();
      await expect(page.locator('.microphone-open')).toHaveCount(0);
      await expect(page.locator('.message-assistant')).toHaveCount(1, { timeout: 15_000 });
      await expect(prompt(page)).toHaveValue('');
      await expect(page.locator('.messages')).not.toContainText('rahasia');

      // Another view.
      await expect(button(page, 'voice.speak')).toBeEnabled();
      await button(page, 'voice.speak').click();
      await expect(state(page)).toContainText(t('voice.open'));
      await say(page, 'rahasia');
      await page.goto('/#settings');
      await page.goto('/#chat/new');
      await expect(state(page)).toHaveText(t('voice.closed'));
      await expect(prompt(page)).toHaveValue('');
    });

    test('the agreement ends with a reset', async ({ page }) => {
      await fakeVoice(page);
      await open(page);
      await agree(page);
      await button(page, 'voice.finish').click();
      await page.getByRole('button', { name: t('reset.action') }).click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: t('reset.confirm') })
        .click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      // The language and the introduction start again too.
      await skipIntroduction(page);
      await chooseLanguage(page, locale);
      await page.goto('/#chat/new');
      await button(page, 'voice.speak').click();
      await expect(page.getByRole('dialog', { name: t('voice.consentTitle') })).toBeVisible();
    });

    test('words that do not fit are named, and typed text stays', async ({ page }) => {
      await fakeVoice(page);
      await open(page);
      const full = 'x'.repeat(MAX_PROMPT_CHARS - 5);
      await prompt(page).fill(full);
      await agree(page);
      await say(page, 'sebuah kalimat');
      await button(page, 'voice.finish').click();
      await expect(state(page)).toHaveText(t('voice.addedPart'));
      await expect(prompt(page)).toHaveValue(`${full} sebu`);
    });

    test('offers the language package only after a question, and only a click asks for it', async ({
      page,
    }) => {
      await fakeVoice(page, { answer: 'downloadable' });
      await open(page);
      await button(page, 'voice.speak').click();
      await button(page, 'voice.consentYes').click();
      const dialog = page.getByRole('dialog', { name: t('voice.packageTitle') });
      for (const key of [
        'voice.packageWhy',
        'voice.packageSource',
        'voice.packageNothing',
      ] as const) {
        await expect(dialog).toContainText(t(key));
      }
      await expect(button(page, 'voice.packageNo')).toBeFocused();
      await passesAxe(page);
      await button(page, 'voice.packageNo').click();
      await expect(state(page)).toHaveText(t('voice.notDownloaded'));
      expect(await voiceCalls(page)).toMatchObject({ install: 0, opened: 0 });

      // The browser says yes, but does not have it.
      await answerAfterInstall(page, 'downloadable');
      await button(page, 'voice.speak').click();
      await button(page, 'voice.packageYes').click();
      await expect(state(page)).toHaveText(t('voice.installFailed'));
      await answerAfterInstall(page, 'available');
      await button(page, 'voice.speak').click();
      await button(page, 'voice.packageYes').click();
      await expect(state(page)).toHaveText(t('voice.installed'));
      expect(await voiceCalls(page)).toMatchObject({ install: 2, opened: 0 });
      await button(page, 'voice.speak').click();
      await expect(state(page)).toContainText(t('voice.open'));
    });

    test('says why nothing can be spoken or read', async ({ page }) => {
      await fakeVoice(page, { answer: 'unavailable', voices: ['fr-FR'] });
      await open(page);
      await button(page, 'voice.speak').click();
      await button(page, 'voice.consentYes').click();
      await expect(state(page)).toHaveText(t('voice.unavailable'));
      await prompt(page).fill('Halo');
      await expectCost(page);
      await page.getByRole('button', { name: t('run.start') }).click();
      await button(page, 'voice.read').click();
      await expect(page.locator('.read-aloud [aria-live]')).toHaveText(t('voice.noVoice'));
      await expect(button(page, 'voice.read')).toBeVisible();
      expect(await voiceCalls(page)).toMatchObject({ opened: 0, spoken: [] });
      await passesAxe(page);
    });

    test('a browser without recognition on the computer is told so at once', async ({ page }) => {
      await fakeVoice(page);
      await page.addInitScript(() => Reflect.deleteProperty(globalThis, 'SpeechRecognition'));
      await open(page);
      await button(page, 'voice.speak').click();
      await expect(state(page)).toHaveText(t('voice.unsupported'));
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });

    test('reads a finished answer, stops, and stops when it leaves the screen', async ({
      page,
    }) => {
      await fakeVoice(page);
      await open(page);
      await prompt(page).fill('Halo');
      await expectCost(page);
      await page.getByRole('button', { name: t('run.start') }).click();
      await button(page, 'voice.read').focus();
      await page.keyboard.press('Enter');
      await expect(button(page, 'voice.stopReading')).toBeFocused();
      const text = (await page.locator('.message-assistant .message-text').textContent()) ?? '';
      await expect.poll(async () => (await voiceCalls(page)).spoken.length).toBe(1);
      expect(text).toContain((await voiceCalls(page)).spoken[0]);
      await page.keyboard.press('Enter');
      await expect(button(page, 'voice.read')).toBeFocused();

      // To the end.
      await page.keyboard.press('Enter');
      await expect
        .poll(async () => {
          await finishReading(page);
          return button(page, 'voice.read').count();
        })
        .toBe(1);

      await button(page, 'voice.read').click();
      await expect(button(page, 'voice.stopReading')).toBeVisible();
      const { cancelled } = await voiceCalls(page);
      await page.goto('/#settings');
      await expect.poll(async () => (await voiceCalls(page)).cancelled).toBeGreaterThan(cancelled);
    });

    test('reads another answer instead, and only that one ends with it', async ({ page }) => {
      await fakeVoice(page);
      await open(page);
      for (const question of ['Satu', 'Dua']) {
        await prompt(page).fill(question);
        await expectCost(page);
        await page.getByRole('button', { name: t('run.start') }).click();
        await expect(page.locator('.message-assistant')).toHaveCount(question === 'Satu' ? 1 : 2, {
          timeout: 15_000,
        });
        await expect(button(page, 'voice.read')).toHaveCount(question === 'Satu' ? 1 : 2);
      }
      const answers = page.locator('.message-assistant');
      const spoken = async () => (await voiceCalls(page)).spoken.length;
      await answers
        .nth(0)
        .getByRole('button', { name: t('voice.read'), exact: true })
        .click();
      await expect.poll(spoken).toBe(1);
      const before = (await voiceCalls(page)).cancelled;

      // The second takes over, and goes on to its next part.
      await answers
        .nth(1)
        .getByRole('button', { name: t('voice.read'), exact: true })
        .click();
      await expect.poll(spoken).toBe(2);
      const second = answers.nth(1).getByRole('button', { name: t('voice.stopReading') });
      await expect(second).toBeVisible();
      await expect(button(page, 'voice.stopReading')).toHaveCount(1);
      // Only its own start has ended the first one.
      expect((await voiceCalls(page)).cancelled).toBe(before + 1);
      // And back again.
      await answers
        .nth(0)
        .getByRole('button', { name: t('voice.read'), exact: true })
        .click();
      await expect.poll(spoken).toBe(3);
      await expect(
        answers.nth(0).getByRole('button', { name: t('voice.stopReading') }),
      ).toBeVisible();
      await expect
        .poll(async () => {
          await finishReading(page);
          return button(page, 'voice.stopReading').count();
        })
        .toBe(0);

      await answers
        .nth(1)
        .getByRole('button', { name: t('voice.read'), exact: true })
        .click();
      await second.click();
      await expect(button(page, 'voice.stopReading')).toHaveCount(0);
      await answers
        .nth(1)
        .getByRole('button', { name: t('voice.read'), exact: true })
        .click();
      await expect(second).toBeVisible();
      const { cancelled } = await voiceCalls(page);
      await page.goto('/#settings');
      await expect.poll(async () => (await voiceCalls(page)).cancelled).toBeGreaterThan(cancelled);
    });

    test('what is said for one conversation never reaches another', async ({ page }) => {
      await fakeVoice(page);
      await open(page);
      await prompt(page).fill('Halo');
      await expectCost(page);
      await page.getByRole('button', { name: t('run.start') }).click();
      await expect(page.locator('.message-assistant')).toHaveCount(1, { timeout: 15_000 });
      await expect(button(page, 'voice.speak')).toBeEnabled();
      const old = new URL(page.url()).hash;
      expect(old).not.toBe('#chat/new');
      const expectForgotten = async () => {
        await expect(page.locator('.microphone-open')).toHaveCount(0);
        await expect(state(page)).toHaveText(t('voice.closed'));
        await expect(prompt(page)).toHaveValue('Tetap');
      };
      await prompt(page).fill('Tetap');

      // The view is the same, and only the conversation changes.
      await agree(page);
      await say(page, 'rahasia');
      await page.evaluate(() => (location.hash = '#chat/new'));
      await expectForgotten();

      // The browser still works on the last words.
      await page.evaluate(() => {
        const { prototype } = Reflect.get(globalThis, 'SpeechRecognition') as {
          prototype: { stop: () => void };
        };
        prototype.stop = () => undefined;
      });
      await button(page, 'voice.speak').click();
      await expect(state(page)).toContainText(t('voice.open'));
      await say(page, 'rahasia');
      await button(page, 'voice.finish').click();
      await expect(state(page)).toHaveText(t('voice.closing'));
      await page.evaluate((hash) => (location.hash = hash), old);
      await expect(page.locator('.message-assistant')).toHaveCount(1);
      await expectForgotten();
    });

    test('fits narrow and wide windows', async ({ page }) => {
      await fakeVoice(page);
      await open(page);
      await agree(page);
      for (const [width, height] of [
        [320, 800],
        [390, 844],
        [640, 360],
        [1440, 900],
      ] as const) {
        await page.setViewportSize({ width, height });
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
          `overflow at ${width}`,
        ).toBeLessThanOrEqual(0);
        await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
        await expect(page.locator('.microphone-open')).toBeInViewport({ ratio: 1 });
      }
    });
  });
}
