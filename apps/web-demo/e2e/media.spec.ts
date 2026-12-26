import { createTranslator } from '@ai-hub/i18n';
import type { Page } from '@playwright/test';
import { SAMPLE_SECONDS } from '../src/media-choice.ts';
import { chooseLanguage, expect, expectCost, skipIntroduction, test } from './fixtures.ts';

const status = (page: Page) => page.getByRole('status');
const answers = (page: Page) => page.locator('.message-assistant');

for (const locale of ['id', 'en'] as const) {
  const t = createTranslator(locale);
  const choose = (page: Page, name: string) => page.getByRole('combobox', { name });
  const cost = (page: Page) => page.locator('.composer .cost');
  const says = (made: string, credits: number) => `${made}${t('billing.estimate', { credits })}`;

  test.describe(`images, videos and audio in ${locale}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.goto('/');
      await skipIntroduction(page);
      await chooseLanguage(page, locale);
      await page.goto('/#studio');
    });

    test('the choice, its cost and what is always the same stand there before the start', async ({
      page,
    }) => {
      const images = (count: number, shape: 'square' | 'portrait' | 'landscape') =>
        `${t('media.images', { count })} · ${t(`media.${shape}`)}`;
      await expect(cost(page)).toHaveText(says(images(1, 'portrait'), 15));
      const count = choose(page, t('media.count'));
      const shape = choose(page, t('media.shape'));
      await expect(count).toHaveAccessibleDescription(t('media.fixedImage'));
      await expect(shape).toHaveAccessibleDescription(t('media.fixedImage'));
      await count.selectOption('4');
      await expect(cost(page)).toHaveText(says(images(4, 'portrait'), 45));
      await shape.selectOption('landscape');
      await expect(cost(page)).toHaveText(says(images(4, 'landscape'), 45));

      // Every change is another task. The last one counts, however fast they follow.
      for (const number of ['1', '3', '2', '4', '2']) await count.selectOption(number);
      await expect(cost(page)).toHaveText(says(images(2, 'landscape'), 25));

      for (const [format, note, prices] of [
        ['video', 'media.fixedVideo', { 6: 25, 10: 25, 20: 45, 30: 65 }],
        ['audio', 'media.fixedAudio', { 6: 10, 10: 10, 20: 15, 30: 20 }],
      ] as const) {
        await choose(page, t('composer.format')).selectOption(format);
        await expect(count).toHaveCount(0);
        const length = choose(page, t('media.length'));
        await expect(length).toHaveAccessibleDescription(t(note, { seconds: SAMPLE_SECONDS }));
        for (const [seconds, credits] of Object.entries(prices)) {
          await length.selectOption(seconds);
          const made = `${t(`format.${format}`)} · ${t('media.seconds', { seconds: Number(seconds) })}`;
          await expect(cost(page)).toHaveText(says(made, credits));
        }
      }

      // The images are still the ones that were chosen.
      await choose(page, t('composer.format')).selectOption('image');
      await expect(cost(page)).toHaveText(says(images(2, 'landscape'), 25));
    });

    for (const format of ['video', 'audio'] as const) {
      test(`the ${format} is as long as the page says, and waits for the person`, async ({
        page,
      }) => {
        await choose(page, t('composer.format')).selectOption(format);
        await choose(page, t('media.length')).selectOption('20');
        await page.getByRole('textbox', { name: t('composer.promptLabel') }).fill('Halo');
        await expectCost(page);
        await page.getByRole('button', { name: t('run.start') }).click();
        await expect(status(page)).toHaveText(
          t('run.completed', { credits: format === 'video' ? 45 : 15 }),
          { timeout: 15_000 },
        );
        await answers(page).locator('.artifact').getByRole('button', { expanded: false }).click();
        const player = answers(page).locator(format);
        await expect(player).toHaveAttribute('controls');
        await expect(player).toHaveAccessibleName(/\S/);
        await expect
          .poll(() => player.evaluate((element: HTMLMediaElement) => element.duration))
          .toBeCloseTo(SAMPLE_SECONDS, 0);
        const { isPaused, isAutomatic, time } = await player.evaluate(
          (element: HTMLMediaElement) => ({
            isPaused: element.paused,
            isAutomatic: element.autoplay,
            time: element.currentTime,
          }),
        );
        expect({ isPaused, isAutomatic, time }).toEqual({
          isPaused: true,
          isAutomatic: false,
          time: 0,
        });
        // The answer says that the length is another one than the chosen one.
        await expect(answers(page)).toContainText(t('media.seconds', { seconds: SAMPLE_SECONDS }));
        await expect(answers(page)).toContainText(t('media.seconds', { seconds: 20 }));
      });
    }

    test('a new version of a question costs what stands beside it', async ({ page }) => {
      await page.getByRole('textbox', { name: t('composer.promptLabel') }).fill('Poster');
      await expectCost(page);
      await page.getByRole('button', { name: t('run.start') }).click();
      await expect(status(page)).toHaveText(t('run.completed', { credits: 15 }), {
        timeout: 15_000,
      });
      await choose(page, t('media.count')).selectOption('3');
      await page.getByRole('button', { name: t('question.edit') }).click();
      const editor = page.locator('.question-editor');
      const made = `${t('media.images', { count: 3 })} · ${t('media.portrait')}`;
      await expect(editor.locator('.cost')).toHaveText(says(made, 35));
      await editor.getByRole('textbox').fill('Poster lain');
      await editor.getByRole('button', { name: t('question.send') }).click();
      await expect(status(page)).toHaveText(t('run.completed', { credits: 35 }), {
        timeout: 15_000,
      });
      // After a reload the choices begin again, and the cost says so.
      await page.reload();
      await page.getByRole('button', { name: t('question.edit') }).click();
      await expect(editor.locator('.cost')).toHaveText(
        says(`${t('media.images', { count: 1 })} · ${t('media.portrait')}`, 15),
      );
    });
  });
}
