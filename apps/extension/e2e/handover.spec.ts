import type { BrowserContext, Page } from '@playwright/test';
import type { TestServer } from '../../api/test/support.ts';
import { newPerson, redeem } from '../../web-demo/e2e-server/fixtures.ts';
import { expect, test, type Extension, type Site } from './fixtures.ts';

const portOf = (hub: TestServer): number => Number(new URL(hub.browser().origin).port);

/** A page with this text selected. */
const openSource = async (
  { context }: Extension,
  site: Site,
  text: string,
  path = '',
): Promise<Page> => {
  site.show('<pre id="a"></pre>');
  const page = await context.newPage();
  await page.goto(site.url + path);
  await page.evaluate((content) => {
    const node = document.getElementById('a');
    if (!node) return;
    node.textContent = content;
    getSelection()?.selectAllChildren(node);
  }, text);
  return page;
};

const openHub = async (context: BrowserContext, hub: TestServer): Promise<Page> => {
  const page = await context.newPage();
  await page.goto(hub.browser().origin);
  return page;
};

/** Pressed once. The popup is gone afterwards if it worked, so nothing waits for it. */
const send = (popup: Page) => popup.locator('#send').click();

const panel = (page: Page) =>
  page.getByRole('region', { name: 'Teks dari ekstensi peramban' }).first();
const question = (page: Page) => page.getByRole('textbox', { name: 'Instruksi Anda' });

test('selected text reaches AI Hub, and only a click there uses it', async ({
  extension,
  site,
  hub,
}) => {
  await extension.store({ port: portOf(hub) });
  const page = await openHub(extension.context, hub);
  await redeem(page, await newPerson(hub));
  const starts: string[] = [];
  const addresses: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET') starts.push(`${request.method()} ${request.url()}`);
    addresses.push(request.url());
  });
  const source = await openSource(extension, site, 'Kopi susu\n\tpaling laku', 'berita?kunci=1#b');
  const loads = site.requests.length;
  const popup = await extension.click(source);
  // Off at first, so the page it comes from is not named.
  await expect(popup.locator('#source')).not.toBeChecked();
  await send(popup);

  await expect(panel(page)).toContainText('Kopi susu');
  await expect(page.getByText('Halaman asal tidak disertakan.')).toBeVisible();
  // The tab that was open already was used, and it is in front now.
  expect(extension.context.pages().filter((tab) => tab.url().includes('127.0.0.1'))).toHaveLength(
    1,
  );
  await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible');
  await expect(question(page)).toHaveValue('');
  expect(page.url()).not.toContain('Kopi');
  await page.getByRole('button', { name: 'Masukkan ke instruksi' }).click();
  await expect(question(page)).toHaveValue('Kopi susu\n\tpaling laku');
  await expect(question(page)).toBeFocused();
  await expect(page.getByText('Teks sudah ada di instruksi.')).toBeVisible();
  // Only costs may be asked for. No task was started, and no address has the text.
  expect(starts.filter((request) => !request.endsWith('/estimates'))).toEqual([]);
  expect(addresses.filter((address) => /kopi/i.test(address))).toEqual([]);
  expect(site.requests).toHaveLength(loads);
  expect(await extension.stored()).toEqual({ port: portOf(hub) });
});

test('without a tab of AI Hub, it opens one', async ({ extension, site, hub }) => {
  await extension.store({ port: portOf(hub) });
  const first = await openHub(extension.context, hub);
  await redeem(first, await newPerson(hub));
  await first.close();
  const source = await openSource(extension, site, 'Teks baru');
  const opened = extension.context.waitForEvent('page');
  await send(await extension.click(source));
  const page = await opened;
  await expect(panel(page)).toContainText('Teks baru');
  expect(new URL(page.url()).search).toBe('');
});

test('the title and the address go along only if the person wants it', async ({
  extension,
  site,
  hub,
}) => {
  await extension.store({ port: portOf(hub) });
  const page = await openHub(extension.context, hub);
  await redeem(page, await newPerson(hub));
  const source = await openSource(extension, site, 'Isi', 'berita/kopi?kunci=rahasia#bagian');
  await source.evaluate(() => {
    document.title = 'Berita\u202e <b>kopi</b>';
  });
  const popup = await extension.click(source);
  await popup.locator('#source').check();
  await expect(popup.getByText('Berita <b>kopi</b>')).toBeVisible();
  await expect(popup.getByText(`${site.url}berita/kopi`, { exact: true })).toBeVisible();
  await send(popup);
  await expect(panel(page)).toContainText('Berita <b>kopi</b>');
  await expect(panel(page)).toContainText(`${site.url}berita/kopi`);
  await expect(panel(page)).not.toContainText('rahasia');
  await page.getByRole('button', { name: 'Masukkan ke instruksi' }).click();
  await expect(question(page)).toHaveValue(`Isi\n\nBerita <b>kopi</b>\n${site.url}berita/kopi`);
});

test('what arrives is what was on the screen, whatever the page does', async ({
  extension,
  site,
  hub,
}) => {
  await extension.store({ port: portOf(hub) });
  const page = await openHub(extension.context, hub);
  await redeem(page, await newPerson(hub));
  const hostile =
    '<img src=x onerror="window.hit=1">\n[tautan](javascript:alert(1)) \u202eterbalik';
  const source = await openSource(extension, site, hostile);
  const popup = await extension.click(source);
  const seen = await popup.locator('#text > div').textContent();
  // The page changes its selection, sends messages of the same form, and fakes an answer.
  await source.evaluate(() => {
    const node = document.getElementById('a');
    if (node) node.textContent = 'Diganti diam-diam';
    getSelection()?.selectAllChildren(document.body);
    const id = '00000000-0000-4000-8000-000000000001';
    for (const kind of ['aihub.selection', 'aihub.selection_received']) {
      window.postMessage({ kind, version: 1, id, text: 'Palsu', source: null }, '*');
    }
  });
  await send(popup);
  const arrived = page.locator('.selection-text > div');
  await expect(arrived).toBeVisible();
  expect(await arrived.textContent()).toBe(seen);
  expect(seen).toBe(hostile.replace('\u202e', ''));
  expect(await arrived.locator('*').count()).toBe(0);
  expect(await page.evaluate(() => 'hit' in window)).toBe(false);
});

test('while nobody is signed in, nothing is sent', async ({ extension, site, hub }) => {
  await extension.store({ port: portOf(hub) });
  const page = await openHub(extension.context, hub);
  await expect(page.getByRole('heading', { name: 'Masuk ke AI Hub' })).toBeVisible();
  await page.evaluate(() => {
    const messages: unknown[] = [];
    Object.assign(window, { messages });
    addEventListener('message', ({ data }) => messages.push(data));
  });
  const popup = await extension.click(await openSource(extension, site, 'Teks'));
  await send(popup);
  await expect(popup.getByRole('status')).toContainText('Belum ada yang masuk ke AI Hub');
  expect(await page.evaluate(() => Reflect.get(window, 'messages') as unknown)).toEqual([]);
  // The text is still here for another try, and the way to the sign-in is one click.
  await expect(popup.locator('#text')).toHaveText('Teks');
  await popup.locator('#open-hub').click();
  await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible');
});

test('if AI Hub is not running, it says so and leaves no tab behind', async ({
  extension,
  site,
}) => {
  // Nothing listens on this port of the reserved range.
  await extension.store({ port: 1 });
  const source = await openSource(extension, site, 'Teks');
  const popup = await extension.click(source);
  await send(popup);
  await expect(popup.getByRole('status')).toContainText('AI Hub tidak menjawab di port 1.');
  await expect
    .poll(() => extension.context.pages().filter((tab) => tab.url().includes('127.0.0.1')).length)
    .toBe(0);
});

test('another page on this port gets no text', async ({ extension, site }) => {
  await extension.store({ port: site.port });
  const source = await openSource(extension, site, 'Teks');
  const popup = await extension.click(source);
  site.show(
    '<script>onmessage = (event) => { document.title = JSON.stringify(event.data); }</script>',
  );
  await send(popup);
  await expect(popup.getByRole('status')).toContainText('belum siap menerima teks', {
    timeout: 12_000,
  });
  const other = extension.context.pages().find((tab) => tab.url().includes('127.0.0.1'));
  expect(await other?.title()).toBe('Halaman contoh');
});

test('an answer that is not exactly the right one does not count', async ({ extension, site }) => {
  await extension.store({ port: site.port });
  const source = await openSource(extension, site, 'Teks');
  const popup = await extension.click(source);
  site.show(`<script>
    document.documentElement.setAttribute('data-selection', 'ready');
    addEventListener('message', ({ data }) => {
      if (data.kind !== 'aihub.selection') return;
      const id = '00000000-0000-4000-8000-000000000001';
      postMessage({ kind: 'aihub.selection_received', version: 1, id }, '*');
      postMessage('aihub.selection_received', '*');
      postMessage({ kind: 'aihub.selection_received', version: 1, id: data.id, extra: 1 }, '*');
    });
  </script>`);
  await send(popup);
  await expect(popup.getByRole('status')).toContainText('belum memastikan bahwa teks diterima', {
    timeout: 12_000,
  });
});
