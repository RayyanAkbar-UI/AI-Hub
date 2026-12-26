import { findClipped } from '../../web-demo/e2e/layout-checks.ts';
import { expect, expectAccessible, test } from './fixtures.ts';

const text = {
  id: {
    title: 'Kirim teks ke AI Hub',
    needsAccess: 'Anda hanya perlu mengizinkannya sekali.',
    allow: 'Atur izin',
    access: 'Izinkan akses ke AI Hub',
    ask: 'Lanjutkan ke pertanyaan Chrome',
    denied: 'Izin tidak diberikan',
    granted: 'Izin diberikan.',
    close: 'Tutup halaman ini',
    invalid: 'Tulis angka dari 1 sampai 65535.',
    saved: 'Port disimpan.',
  },
  en: {
    title: 'Send text to AI Hub',
    needsAccess: 'You only need to allow it once.',
    allow: 'Set up access',
    access: 'Allow access to AI Hub',
    ask: "Continue to Chrome's question",
    denied: 'Access was not given',
    granted: 'Access was given.',
    close: 'Close this page',
    invalid: 'Enter a number from 1 to 65535.',
    saved: 'Port saved.',
  },
} as const;

test.describe('the first handover', () => {
  test.use({ isAllowed: false });

  for (const locale of ['id', 'en'] as const) {
    test(`asks for the access on a page that explains a no and a yes (${locale})`, async ({
      extension,
      site,
    }) => {
      const t = text[locale];
      if (locale === 'en') await extension.store({ locale });
      site.show('<p id="a">Teks</p>');
      const page = await extension.context.newPage();
      await page.goto(site.url);
      await page.evaluate(() => getSelection()?.selectAllChildren(document.body));
      const popup = await extension.click(page);
      await expect(popup.getByText(t.needsAccess)).toBeVisible();
      await expect(popup.locator('#send')).toHaveCount(0);
      const opened = extension.context.waitForEvent('page');
      await popup.getByRole('button', { name: t.allow }).click();
      const access = await opened;
      await expect(access.getByRole('heading', { name: t.access })).toBeVisible();
      await expectAccessible(access, 'access');
      // Nobody can answer Chrome's own question here, so its answer is a stand-in.
      const answer = (isAllowed: boolean) =>
        access.evaluate((given) => {
          const asked: unknown[] = [];
          Object.assign(window, { asked });
          Reflect.set(chrome.permissions, 'request', async (hosts: unknown) => {
            asked.push(hosts);
            return given;
          });
        }, isAllowed);
      await answer(false);
      await access.getByRole('button', { name: t.ask }).click();
      await expect(access.getByRole('status')).toContainText(t.denied);
      await expect(access.getByRole('button', { name: t.ask })).toBeFocused();
      await answer(true);
      await access.getByRole('button', { name: t.ask }).click();
      await expect(access.getByRole('status')).toContainText(t.granted);
      expect(await access.evaluate(() => Reflect.get(window, 'asked') as unknown)).toEqual([
        { origins: ['http://127.0.0.1/*'] },
      ]);
      await expectAccessible(access, 'access given');
      // Both end before the test does, the click first, so that a failure names its reason.
      const closed = access.waitForEvent('close', { timeout: 10_000 });
      // The page can be gone before the click has reported back. Every other error counts.
      const click = access.getByRole('button', { name: t.close }).click({ timeout: 8_000 });
      const clicked = click.catch((error: unknown) => {
        if (!String(error).includes('has been closed')) throw error;
      });
      await Promise.all([closed, clicked]);
      // Back on the page, where the text is still selected.
      await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible');
      expect(await page.evaluate(() => getSelection()?.toString())).toBe('Teks');
    });
  }
});

test('it starts in Indonesian and dark, and keeps another choice', async ({ extension }) => {
  const popup = await extension.openTab('popup.html');
  const html = popup.locator('html');
  await expect(popup.getByRole('heading', { level: 1 })).toHaveText(text.id.title);
  await expect(html).toHaveAttribute('lang', 'id');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(popup).toHaveTitle(`AI Hub · ${text.id.title}`);
  await popup.getByRole('radio', { name: 'English' }).check();
  await expect(popup.getByRole('heading', { level: 1 })).toHaveText(text.en.title);
  await expect(popup.getByRole('radio', { name: 'English' })).toBeFocused();
  await popup.getByRole('radio', { name: 'Light' }).check();
  await popup.reload();
  await expect(html).toHaveAttribute('lang', 'en');
  await expect(html).toHaveAttribute('data-theme', 'light');
  expect(await extension.stored()).toEqual({ locale: 'en', theme: 'light' });
});

for (const locale of ['id', 'en'] as const) {
  for (const theme of ['dark', 'light'] as const) {
    test(`the popup is accessible and fits at 200% (${locale}, ${theme})`, async ({
      extension,
      site,
    }) => {
      const t = text[locale];
      await extension.store({ locale, theme });
      site.show('<p></p>');
      const page = await extension.context.newPage();
      await page.goto(site.url);
      await page.evaluate(() => {
        document.title = 'Judul'.repeat(40);
        document.body.textContent = `Kata\u200b ${'panjang'.repeat(300)}`;
        getSelection()?.selectAllChildren(document.body);
      });
      const popup = await extension.click(page);
      // Chrome shows at most 800 pixels, so this width is also all that is left at 200%.
      expect(await popup.evaluate(() => document.body.offsetWidth)).toBe(400);
      const size = await popup.locator('#text').evaluate((node) => getComputedStyle(node).fontSize);
      expect(size).toBe('15px');
      await popup.locator('#source').check();
      await popup.locator('#settings').click();
      await expect(popup.locator('#port')).toBeVisible();
      await expectAccessible(popup, 'popup');
      expect(await findClipped(popup)).toEqual([]);
      expect(await popup.evaluate(() => document.body.scrollWidth <= 400)).toBe(true);

      // All of it works with the keyboard.
      await popup.locator('#port').fill('70000');
      await popup.keyboard.press('Enter');
      await expect(popup.getByRole('status')).toHaveText(t.invalid);
      await expect(popup.locator('#port')).toBeFocused();
      await expect(popup.locator('#port')).toHaveValue('70000');
      await expectAccessible(popup, 'popup with an error');
      await popup.keyboard.press('ControlOrMeta+a');
      await popup.keyboard.type('8790');
      await popup.keyboard.press('Enter');
      await expect(popup.getByRole('status')).toHaveText(t.saved);
      await popup.locator('#text').focus();
      await popup.keyboard.press('End');
      await expect
        .poll(() => popup.locator('#text').evaluate(({ scrollTop }) => scrollTop))
        .toBeGreaterThan(0);
      await popup.keyboard.press('Tab');
      await popup.keyboard.press('Space');
      await expect(popup.locator('#source')).not.toBeChecked();
      await popup.keyboard.press('Tab');
      await expect(popup.locator('#send')).toBeFocused();
      // Last, because it opens a tab, and that closes the popup.
      expect(await extension.stored()).toEqual({ locale, theme, port: 8790 });
    });
  }
}
