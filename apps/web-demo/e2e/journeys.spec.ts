import AxeBuilder from '@axe-core/playwright';
import { createTranslator } from '@ai-hub/i18n';
import type { Page } from '@playwright/test';
import {
  chooseLanguage,
  chooseTheme,
  expect,
  expectCost,
  skipIntroduction,
  test,
  type Locale,
} from './fixtures.ts';

/*
 * Every kind of task, from its form to the stored result. The names come from the catalogs, so
 * that both languages take the same path.
 */
const done = {
  id: /^Simulasi selesai\. \d+ kredit demo digunakan\.$/,
  en: /^Simulation complete\. \d+ demo credits used\.$/,
};

const status = (page: Page) => page.getByRole('status');
const answers = (page: Page) => page.locator('.message-assistant');

const open = async (page: Page, locale: Locale, view: string) => {
  await page.goto('/');
  await skipIntroduction(page);
  await chooseLanguage(page, locale);
  await page.goto(`/#${view}`);
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
};

const start = async (page: Page, locale: Locale, prompt: string) => {
  const t = createTranslator(locale);
  await page.getByRole('textbox', { name: t('composer.promptLabel') }).fill(prompt);
  await expectCost(page);
  await page.getByRole('button', { name: t('run.start') }).click();
};

const passesAxe = async (page: Page, locale: Locale) => {
  for (const theme of locale === 'id'
    ? (['Terang', 'Gelap'] as const)
    : (['Light', 'Dark'] as const)) {
    await chooseTheme(page, theme);
    // Colors that are still changing are not the colors of the theme.
    await page.waitForFunction(() =>
      document.getAnimations().every(({ playState }) => playState === 'finished'),
    );
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
};

const showsNoOverflow = async (page: Page) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      `overflow at ${width} pixels`,
    ).toBeLessThanOrEqual(0);
  }
};

for (const locale of ['id', 'en'] as const) {
  const t = createTranslator(locale);
  test.describe(`tasks in ${locale}`, () => {
    test('compare shows two answers side by side, also after a reload', async ({ page }) => {
      await open(page, locale, 'chat/new');
      await page.getByRole('radio', { name: t('composer.modeCompare') }).check();
      await start(page, locale, t('sample.cost_comparison'));
      await expect(status(page)).toHaveText(done[locale], { timeout: 15_000 });
      const pair = page.locator('.comparison .message-assistant');
      await expect(pair).toHaveCount(2);
      const names = await pair.locator('.message-meta strong').allTextContents();
      expect(new Set(names).size).toBe(2);
      const texts = await pair.locator('.message-text').allTextContents();
      await passesAxe(page, locale);
      await showsNoOverflow(page);
      await page.reload();
      await expect(pair.locator('.message-text')).toHaveText(texts);
    });

    test('council shows draft, critique and synthesis in order', async ({ page }) => {
      await open(page, locale, 'chat/new');
      await page.getByRole('radio', { name: t('composer.modeCouncil') }).check();
      await start(page, locale, t('sample.earlier_opening'));
      await expect(status(page)).toHaveText(done[locale], { timeout: 15_000 });
      await expect(answers(page).locator('.badge-neutral')).toHaveText([
        t('council.draft'),
        t('council.critique'),
        t('council.synthesis'),
      ]);
      await passesAxe(page, locale);
      await showsNoOverflow(page);
    });

    test('research shows numbered sources without links', async ({ page }) => {
      await open(page, locale, 'research');
      await start(page, locale, t('sample.coffee_habits'));
      await expect(status(page)).toHaveText(done[locale], { timeout: 15_000 });
      const answer = answers(page);
      const sources = answer.locator('.sources li');
      expect(await sources.count()).toBeGreaterThan(1);
      await expect(answer.locator('sup')).toHaveCount(await sources.count());
      await expect(answer).toContainText(t('citation.note'));
      await expect(answer.getByRole('link')).toHaveCount(0);
      await passesAxe(page, locale);
      await showsNoOverflow(page);
    });

    for (const [view, sample, format, tag] of [
      ['documents', 'sales_report', 'docx', 'img'],
      ['documents', 'sales_report', 'xlsx', 'img'],
      ['documents', 'sales_report', 'pptx', 'img'],
      ['documents', 'sales_report', 'pdf', 'img'],
      ['studio', 'tasting_poster', 'image', 'img'],
      ['studio', 'tasting_poster', 'video', 'video'],
      ['studio', 'tasting_poster', 'audio', 'audio'],
    ] as const) {
      test(`${view} makes a ${format} file that can be seen and downloaded`, async ({ page }) => {
        await open(page, locale, view);
        await page
          .getByRole('combobox', { name: t('composer.format') })
          .selectOption({ label: t(`format.${format}`) });
        await start(page, locale, t(`sample.${sample}`));
        await expect(status(page)).toHaveText(done[locale], { timeout: 15_000 });
        const file = answers(page).locator('.artifact');
        await expect(file).toHaveCount(1);
        await expect(file).toContainText(t('artifact.sample'));
        await file.getByRole('button', { expanded: false }).click();
        const media = file.locator(tag);
        await expect(media).toBeVisible();
        await expect
          .poll(() =>
            media.evaluate((element) =>
              element instanceof HTMLVideoElement
                ? element.videoWidth
                : element instanceof HTMLAudioElement
                  ? element.duration * 100
                  : (element as HTMLImageElement).naturalWidth,
            ),
          )
          .toBeGreaterThan(100);
        await showsNoOverflow(page);
        if (format === 'docx' || tag === 'video' || tag === 'audio') await passesAxe(page, locale);
        const download = page.waitForEvent('download');
        await file.locator('.button-row .button').last().click();
        expect((await download).suggestedFilename()).toMatch(/\.\w{3,4}$/);
      });
    }

    for (const [view, sample] of [
      ['automation', 'monday_summary'],
      ['developer', null],
      ['voice', null],
    ] as const) {
      test(`${view} runs its steps and stores the answer`, async ({ page }) => {
        await open(page, locale, view);
        await start(page, locale, sample ? t(`sample.${sample}`) : 'Halo');
        await expect(status(page)).toHaveText(done[locale], { timeout: 15_000 });
        await expect(answers(page)).toHaveCount(1);
        await expect(answers(page).locator('.message-text')).not.toBeEmpty();
        await passesAxe(page, locale);
        await showsNoOverflow(page);
      });
    }

    for (const decision of ['approve', 'deny'] as const) {
      test(`agent waits for a decision: ${decision}`, async ({ page }) => {
        await open(page, locale, 'agent');
        await start(page, locale, t('sample.event_form'));
        const dialog = page.getByRole('dialog', { name: t('approval.title') });
        await expect(dialog).toContainText(t('action.submit_sample_form'));
        await expect(dialog).toContainText('.example');
        await expect(dialog.getByRole('button', { name: t('approval.deny') })).toBeFocused();
        await expect(answers(page).locator('.message-text')).toHaveCount(0);
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
        await showsNoOverflow(page);
        await dialog.getByRole('button', { name: t(`approval.${decision}`) }).click();
        await expect(dialog).toHaveCount(0);
        await expect(status(page)).toHaveText(done[locale], { timeout: 15_000 });
        await expect(answers(page)).toContainText(
          t(decision === 'approve' ? 'tool.succeeded' : 'tool.denied'),
        );
        await passesAxe(page, locale);
      });
    }

    test('the prepared lack of credits is explained and charges nothing', async ({ page }) => {
      await open(page, locale, 'chat/new');
      await start(page, locale, t('sample.insufficient_credits'));
      await expect(status(page)).toHaveText(t('error.quotaExceeded'));
      await expect(page.locator('.credits')).toContainText(locale === 'id' ? '1.000' : '1,000');
    });
  });
}

test('an approval that nobody gives runs out, and nothing is done', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await skipIntroduction(page);
  await page.goto('/#agent');
  const t = createTranslator('id');
  await page.getByRole('textbox').fill(t('sample.event_form'));
  await expectCost(page);
  await page.getByRole('button', { name: t('run.start') }).click();
  const dialog = page.getByRole('dialog', { name: t('approval.title') });
  await expect(dialog).toBeVisible();
  await page.clock.fastForward('02:01');
  await expect(dialog).toHaveCount(0);
  await expect(status(page)).toHaveText(done.id, { timeout: 15_000 });
  await expect(answers(page)).toContainText(t('tool.denied'));
});

test('deleting a conversation during a task with files and sources leaves nothing behind', async ({
  page,
}) => {
  const t = createTranslator('id');
  await open(page, 'id', 'agent');
  await start(page, 'id', t('sample.event_form'));
  const dialog = page.getByRole('dialog', { name: t('approval.title') });
  await dialog.getByRole('button', { name: t('approval.approve') }).click();
  await page
    .locator('.rail')
    .getByRole('button', { name: /^Hapus percakapan/ })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: t('history.deleteConfirm') })
    .click();
  await expect(page.locator('.rail .conversation-list a')).toHaveCount(0);
  // Longer than the rest of the task would take.
  await page.waitForTimeout(3_000);
  await expect(page.locator('.message, .progress, .artifact, dialog[open]')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.rail .conversation-list a')).toHaveCount(0);
  await expect(page.locator('.credits')).toContainText('1.000');
});
