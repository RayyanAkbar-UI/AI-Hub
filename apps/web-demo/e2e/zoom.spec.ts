import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chooseLanguage, expect, guardContext, test } from './fixtures.ts';
import { expectEveryViewToFit } from './layout-checks.ts';

/** Chromium stores zoom as a power of 1.2. */
const ZOOM_200 = Math.log(2) / Math.log(1.2);

/*
 * The browser's own page zoom, set as the default zoom of a new profile. Unlike a smaller
 * window, it also enlarges borders, fonts and scroll bars the way a person's browser does.
 */
for (const locale of ['id', 'en'] as const) {
  test(`every view fits a 1440 px window at 200% browser zoom in ${locale}`, async ({
    baseURL,
  }, testInfo) => {
    test.setTimeout(60_000);
    const profile = testInfo.outputPath('profile');
    await mkdir(join(profile, 'Default'), { recursive: true });
    await writeFile(
      join(profile, 'Default/Preferences'),
      JSON.stringify({ partition: { default_zoom_level: { x: ZOOM_200 } } }),
    );
    const context = await chromium.launchPersistentContext(profile, {
      // The full browser. The smaller test browser has no page zoom.
      channel: 'chromium',
      baseURL: baseURL ?? '',
      viewport: null,
      locale: 'en-US',
      args: ['--window-size=1440,900'],
    });
    // The ordinary guard watches the browser of the fixture, which this test does not use.
    const check = await guardContext(context);
    try {
      const page = context.pages()[0] ?? (await context.newPage());
      await page.goto('/');
      const size = await page.evaluate(() => ({
        ratio: devicePixelRatio,
        zoom: outerWidth / innerWidth,
      }));
      expect(size.ratio).toBe(2);
      expect(size.zoom).toBeCloseTo(2, 1);
      await chooseLanguage(page, locale);
      await expectEveryViewToFit(page, locale);
      await page.goto('/#chat/new');
      await page.screenshot({ path: testInfo.outputPath(`zoom-200-${locale}.png`) });
      check();
    } finally {
      await context.close();
    }
  });
}
