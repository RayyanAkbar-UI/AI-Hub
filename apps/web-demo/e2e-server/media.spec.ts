import type { AccountExport, TaskRequest } from '@ai-hub/contracts';
import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  enter,
  expect,
  expectAccessible,
  notice,
  startTask,
  test,
  type Locale,
} from './fixtures.ts';
import { wordsOf } from './library.ts';

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const lastAnswer = (page: Page) => page.locator('.message-assistant').last();
const list = (page: Page, locale: Locale) =>
  page.getByRole('region', { name: wordsOf(locale).t('media.created') });
const download = async (page: Page, press: () => Promise<void>): Promise<Buffer> => {
  const downloading = page.waitForEvent('download');
  await press();
  return readFileSync(await (await downloading).path());
};

for (const locale of ['id', 'en'] as const) {
  const words = wordsOf(locale);
  const { t } = words;
  const choose = (page: Page, name: string, value: string) =>
    page.getByRole('combobox', { name }).selectOption(value);
  const ended = (used: number) =>
    `${t('server.runCompleted')} ${t('server.runCredits', { used, released: 0 })}`;

  test(`images from the choice to the end of the account (${locale})`, async ({ page, server }) => {
    test.setTimeout(120_000);
    const asked: TaskRequest[] = [];
    page.on('request', (request) => {
      if (request.method() !== 'POST' || !request.postData()?.includes('"outputFormat"')) return;
      const body = request.postDataJSON() as { request?: TaskRequest };
      if (body.request) asked.push(body.request);
    });
    await enter(page, server, { locale });
    await page.goto('/#studio');
    await expect(page.getByText(t('created.mediaIntro'))).toBeVisible();
    await expect(page.getByText(t('media.charge'))).toBeVisible();
    await expect(page.getByText(t('media.fixedImage'))).toHaveCount(0);
    await expect(list(page, locale)).toContainText(t('created.empty'));
    await choose(page, t('media.count'), '3');
    await choose(page, t('media.shape'), 'landscape');
    await expect(page.locator('.composer .cost')).toContainText(words.balance(35));
    await expectAccessible(page, 'before the task');

    // Counts every text of the progress, however short it stands there.
    await page.evaluate(() => {
      const seen = new Set<string>();
      Object.assign(globalThis, { seen });
      new MutationObserver(() => {
        const text = document.querySelector('.progress li .helper')?.textContent.trim();
        if (text) seen.add(text);
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await startTask(page, locale, 'Poster');
    await expect(notice(page)).toHaveText(ended(35));
    expect(
      await page.evaluate(() => [...(globalThis as unknown as { seen: Set<string> }).seen]),
    ).toEqual([0, 1, 2, 3].map((done) => t('media.finished', { done, total: 3 })));
    expect(asked.at(-1)?.media).toEqual({ count: 3, shape: 'landscape' });

    const tiles = lastAnswer(page).locator('.artifact');
    await expect(tiles).toHaveCount(3);
    await expect(list(page, locale).getByRole('listitem')).toHaveCount(3);
    for (const [index, tile] of (await tiles.all()).entries()) {
      await expect(tile).toContainText(t('format.image'));
      await expect(tile).toContainText(t('history.simulatedBadge'));
      await tile.getByRole('button', { expanded: false }).click();
      const image = tile.getByRole('img');
      await expect
        .poll(() =>
          image.evaluate((element: HTMLImageElement) => [
            element.naturalWidth,
            element.naturalHeight,
          ]),
        )
        .toEqual([1536, 1024]);
      await expect(tile.locator('figcaption')).toContainText(t('document.simulated'));
      await expect(tile.locator('figcaption')).toContainText(
        t('media.imageFacts', { number: index + 1, count: 3, width: 1536, height: 1024 }),
      );
    }
    await expectAccessible(page, 'previews');
    const name = (await tiles.first().locator('.artifact-name').textContent()) ?? '';
    const bytes = await download(page, () =>
      tiles
        .first()
        .getByRole('button', { name: t('artifact.downloadNamed', { name }) })
        .click(),
    );
    expect(bytes.subarray(1, 4).toString()).toBe('PNG');

    // An edited question asks for what is on the screen, and its cost says what that is.
    await choose(page, t('media.count'), '2');
    await page.getByRole('button', { name: t('question.edit') }).click();
    const editor = page.locator('.question-editor');
    await expect(editor.locator('.cost')).toContainText(
      `${t('media.images', { count: 2 })} · ${t('media.landscape')}`,
    );
    await expect(editor.locator('.cost')).toContainText(words.balance(25));
    await editor.getByRole('textbox').fill('Poster lain');
    await editor.getByRole('button', { name: t('question.send') }).click();
    await expect(notice(page)).toHaveText(ended(25));
    expect(asked.at(-1)?.media).toEqual({ count: 2, shape: 'landscape' });

    // The download of the conversation names every file.
    const text = await download(page, () =>
      page.getByRole('button', { name: t('export.action') }).click(),
    );
    expect(text.toString().split(`${t('created.title')}: `)).toHaveLength(6);

    // Media is not listed with the documents.
    await page.goto('/#documents');
    await expect(page.getByRole('region', { name: t('created.title') })).toContainText(
      t('created.empty'),
    );
    await page.goto('/#studio');
    const items = list(page, locale).getByRole('listitem');
    await expect(items).toHaveCount(5);
    await items
      .first()
      .getByRole('button', { name: /^(Hapus|Delete)/ })
      .click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: t('file.deleteConfirm') })
      .click();
    await expect(items).toHaveCount(4);
    await expect(list(page, locale).getByRole('heading')).toBeFocused();

    await page.goto('/#account');
    const exported = await download(page, () =>
      page.getByRole('button', { name: words.exportData }).click(),
    );
    const { server: data } = JSON.parse(exported.toString()) as { server: AccountExport };
    expect(data.artifacts).toHaveLength(4);
    expect(data.artifacts.map(({ artifact }) => artifact.sha256)).toContain(sha256(bytes));
  });

  test(`a sound as long as asked for and the prepared video (${locale})`, async ({
    page,
    server,
  }) => {
    test.setTimeout(90_000);
    await enter(page, server, { locale });
    await page.goto('/#studio');
    for (const [format, seconds, real, cost, facts] of [
      ['audio', 20, 20, 15, t('media.audioFacts', { seconds: 20 })],
      ['video', 10, 6, 25, t('media.videoFacts', { seconds: 6 })],
    ] as const) {
      await choose(page, t('composer.format'), format);
      await choose(page, t('media.length'), String(seconds));
      await expect(
        page.getByRole('combobox', { name: t('media.length') }),
      ).toHaveAccessibleDescription(
        format === 'audio' ? t('media.tones') : t('media.fixedVideo', { seconds: 6 }),
      );
      await startTask(page, locale, 'Halo');
      await expect(notice(page)).toHaveText(ended(cost));
      const tile = lastAnswer(page).locator('.artifact');
      await expect(tile).toContainText(t(`format.${format}`));
      await tile.getByRole('button', { expanded: false }).click();
      const player = tile.locator(format);
      await expect
        .poll(() => player.evaluate((element: HTMLMediaElement) => element.duration))
        .toBeCloseTo(real, 0);
      expect(
        await player.evaluate((element: HTMLMediaElement) => [
          element.paused,
          element.autoplay,
          element.controls,
          element.currentTime,
        ]),
      ).toEqual([true, false, true, 0]);
      await expect(player).toHaveAccessibleName(/\S/);
      await expect(tile.locator('figcaption')).toContainText(facts);
      await expectAccessible(page, format);
    }
  });

  test(`a stopped media task costs nothing and leaves no file (${locale})`, async ({
    page,
    server,
  }) => {
    await enter(page, server, { locale });
    await page.goto('/#studio');
    await choose(page, t('media.count'), '4');
    await startTask(page, locale, 'hang');
    await expect(page.locator('.credits')).toHaveText(words.balance(55));
    await page.getByRole('button', { name: words.stop, exact: true }).click();
    await expect(notice(page)).toHaveText(
      `${t('server.runStopped')} ${t('server.runCredits', { used: 0, released: 45 })}`,
    );
    await expect(page.locator('.credits')).toHaveText(words.balance(100));
    await expect(list(page, locale)).toContainText(t('created.empty'));
  });

  for (const [size, viewport] of [
    ['320 pixels', { width: 320, height: 800 }],
    ['a phone', { width: 390, height: 844 }],
    // What a window of 1280 by 720 has left at a zoom of 200%.
    ['a zoom of 200%', { width: 640, height: 360 }],
    ['a wide window', { width: 1440, height: 900 }],
  ] as const) {
    test(`media fits ${size} (${locale})`, async ({ page, server }) => {
      await page.setViewportSize(viewport);
      await enter(page, server, { locale });
      await page.goto('/#studio');
      await choose(page, t('composer.format'), 'audio');
      await startTask(page, locale, 'Halo');
      await expect(notice(page)).toHaveText(ended(10));
      const tile = lastAnswer(page).locator('.artifact');
      await tile.getByRole('button', { expanded: false }).click();
      await expect(tile.locator('audio')).toBeVisible();
      await choose(page, t('composer.format'), 'image');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);
      const outside = await page.evaluate(() =>
        [...document.querySelectorAll('.composer select, .artifact audio, .artifact .button')]
          .map((element) => element.getBoundingClientRect())
          .filter(({ left, right }) => left < 0 || right > innerWidth),
      );
      expect(outside).toEqual([]);
    });
  }
}
