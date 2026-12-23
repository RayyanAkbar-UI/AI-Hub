import AxeBuilder from '@axe-core/playwright';
import { chooseLanguage, chooseTheme, expect, runTask, test, text, VIEWS } from './fixtures.ts';
import { expectEveryViewToFit } from './layout-checks.ts';

for (const locale of ['id', 'en'] as const) {
  // zoom.spec.ts checks the same at a real browser zoom of 200%.
  for (const width of [1440, 1280, 1024, 768, 720, 390]) {
    test(`every view fits ${width} px in ${locale}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await chooseLanguage(page, locale);
      await expectEveryViewToFit(page, locale);
    });
  }

  for (const theme of ['dark', 'light'] as const) {
    test(`no view has automatic accessibility findings in ${locale}, ${theme}`, async ({
      page,
    }) => {
      const scan = async (where: string): Promise<void> => {
        expect((await new AxeBuilder({ page }).analyze()).violations, where).toEqual([]);
      };
      await page.goto('/');
      await chooseTheme(page, theme === 'dark' ? 'Gelap' : 'Terang');
      await chooseLanguage(page, locale);
      await scan('introduction');
      await runTask(page, locale, 'Halo');
      await page.goto('/#projects');
      await page.getByRole('textbox').fill('Proyek contoh');
      await page.getByRole('textbox').press('Enter');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Proyek contoh');
      await page.getByRole('textbox').fill('Catatan');
      await page
        .getByRole('button', { name: locale === 'id' ? 'Simpan catatan' : 'Save note' })
        .click();
      await scan('consent dialog');
      await page.keyboard.press('Escape');
      for (const view of [...VIEWS, new URL(page.url()).hash]) {
        await page.goto(`/${view}`);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await scan(view);
      }
      await page.goto('/#settings');
      await page
        .getByRole('button', { name: locale === 'id' ? 'Hapus data demo' : 'Delete demo data' })
        .click();
      await scan('reset dialog');
    });
  }
}

test('shows no text of the other language in any view', async ({ page }) => {
  await page.goto('/');
  // The same words are correct in both languages, or they are names, also of sample files.
  const shared =
    /^(?:[\w-]+\.(?:md|docx|xlsx|pptx|pdf|png|webm)|Studio|Model|Mock Model [AB]|AI Hub|Bahasa Indonesia|English|[\W\d]*)$/;
  const read = async (): Promise<string[]> => {
    const found: string[] = [];
    for (const view of VIEWS) {
      await page.goto(`/${view}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('.estimate')).toHaveCount(
        await page.locator('form.composer').count(),
      );
      found.push(
        ...(await page.evaluate(() => {
          const texts: string[] = [];
          for (const element of document.querySelectorAll('body *')) {
            for (const node of element.childNodes) {
              if (node.nodeType === Node.TEXT_NODE) texts.push(node.textContent ?? '');
            }
            for (const name of ['aria-label', 'title', 'alt', 'placeholder']) {
              texts.push(element.getAttribute(name) ?? '');
            }
          }
          return texts.map((item) => item.trim());
        })),
      );
    }
    return found.filter((item) => !shared.test(item));
  };
  const indonesian = await read();
  await page.goto('/#chat');
  await chooseLanguage(page, 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(text.en.title);
  const english = new Set(await read());
  expect(indonesian.length).toBeGreaterThan(100);
  expect(indonesian.filter((item) => english.has(item))).toEqual([]);
  // A raw key would look like "nav.settings".
  expect([...indonesian, ...english].filter((item) => /^[a-z]+\.\w+$/i.test(item))).toEqual([]);
});
