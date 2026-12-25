import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

const shown = (popup: Page) => popup.locator('#text');
const problem = (popup: Page) => popup.locator('#problem');

test('without a click on its button, the extension can read nothing', async ({
  extension,
  site,
}) => {
  site.show('<p id="a">Teks rahasia</p>');
  const page = await extension.context.newPage();
  await page.goto(site.url);
  await page.evaluate(() => getSelection()?.selectAllChildren(document.body));
  const answer = await (
    await extension.openTab('access.html')
  ).evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    return Promise.all(
      tabs.map(async ({ id = 0, url, title }) => ({
        url,
        title,
        read: await chrome.scripting
          .executeScript({ target: { tabId: id }, func: () => getSelection()?.toString() })
          .then(
            ([frame]) => frame?.result,
            () => 'refused',
          ),
      })),
    );
  });
  const seen = answer.filter(({ url }) => !url?.startsWith('chrome-extension://'));
  expect(seen.length).toBeGreaterThan(0);
  for (const tab of seen) expect(tab).toEqual({ read: 'refused' });
});

test('after a click, it shows only the selected text', async ({ extension, site }) => {
  site.show('<p>Tidak dipilih</p><p id="a">Halo <b>dunia</b></p><p>Juga tidak</p>');
  const page = await extension.context.newPage();
  await page.goto(site.url);
  const before = await page.content();
  await page.evaluate(() => {
    const node = document.getElementById('a');
    if (node) getSelection()?.selectAllChildren(node);
  });
  const popup = await extension.click(page);
  await expect(shown(popup)).toHaveText('Halo dunia');
  await expect(popup.getByText('Jumlah karakter: 10')).toBeVisible();
  // The page can't notice it, and its other text is not in the popup.
  expect(await page.content()).toBe(before);
  expect(await popup.locator('body').innerText()).not.toContain('idak dipilih');
});

const SELECTIONS: readonly (readonly [string, string, () => void, string])[] = [
  [
    'a text field',
    '<textarea id="a">Tulisan saya</textarea>',
    () => {
      document.querySelector('textarea')?.select();
      document.querySelector('textarea')?.focus();
    },
    'Tulisan saya',
  ],
  [
    'a frame of the same site',
    '<p>Luar</p><iframe src="/frame"></iframe>',
    () => {
      const frame = document.querySelector('iframe');
      const inner = frame?.contentDocument?.getElementById('inner');
      frame?.contentWindow?.focus();
      if (inner) frame?.contentWindow?.getSelection()?.selectAllChildren(inner);
    },
    'Teks di dalam bingkai',
  ],
  [
    'the frame with the focus, not the page',
    '<p id="a">Pilihan lama</p><iframe src="/frame"></iframe>',
    () => {
      const old = document.getElementById('a');
      if (old) getSelection()?.selectAllChildren(old);
      const frame = document.querySelector('iframe');
      const inner = frame?.contentDocument?.getElementById('inner');
      frame?.contentWindow?.focus();
      if (inner) frame?.contentWindow?.getSelection()?.selectAllChildren(inner);
    },
    'Teks di dalam bingkai',
  ],
  [
    'text around a password field',
    '<div id="a">Sebelum <input type="password" value="kunci-contoh"> sesudah</div>',
    () => {
      const node = document.getElementById('a');
      if (node) getSelection()?.selectAllChildren(node);
    },
    'Sebelum sesudah',
  ],
];
for (const [name, body, select, text] of SELECTIONS) {
  test(`it reads the selection in ${name}`, async ({ extension, site }) => {
    site.show(body);
    const page = await extension.context.newPage();
    await page.goto(site.url);
    await page.evaluate(select);
    await expect(shown(await extension.click(page))).toHaveText(text);
  });
}

const PASSWORD = 'Kolom kata sandi tidak pernah dibaca.';
const NOTHING = 'Belum ada teks yang dipilih.';
const PROBLEMS: readonly (readonly [string, string, () => void, string])[] = [
  ['nothing is selected', '<p>Teks</p>', () => undefined, NOTHING],
  [
    'only hidden signs are selected',
    '<p id="a">\u200b\u2060\u202e</p>',
    () => getSelection()?.selectAllChildren(document.body),
    NOTHING,
  ],
  [
    'a password is selected',
    '<input type="password" value="kunci-contoh">',
    () => {
      document.querySelector('input')?.focus();
      document.querySelector('input')?.select();
    },
    PASSWORD,
  ],
  [
    'a password is shown as plain text',
    '<input type="text" autocomplete="section-a current-password" value="kunci-contoh">',
    () => {
      document.querySelector('input')?.focus();
      document.querySelector('input')?.select();
    },
    PASSWORD,
  ],
  [
    'the page hides which field has the focus',
    '<img name="activeElement"><form name="getSelection"></form><input type="password" value="kunci-contoh">',
    () => {
      document.querySelector('input')?.focus();
      document.querySelector('input')?.select();
    },
    PASSWORD,
  ],
  [
    'the password is in a closed part of the page',
    '<div id="a"></div>',
    () => {
      const root = document.getElementById('a')?.attachShadow({ mode: 'closed' });
      if (root) root.innerHTML = '<input type="password" value="kunci-contoh">';
      root?.querySelector('input')?.focus();
      root?.querySelector('input')?.select();
    },
    PASSWORD,
  ],
];
for (const [name, body, select, message] of PROBLEMS) {
  test(`it sends nothing and explains it if ${name}`, async ({ extension, site }) => {
    site.show(body);
    const page = await extension.context.newPage();
    await page.goto(site.url);
    await page.evaluate(select);
    const popup = await extension.click(page);
    await expect(problem(popup)).toContainText(message);
    await expect(popup.locator('#send')).toHaveCount(0);
    expect(await popup.locator('body').innerText()).not.toMatch(/kunci|•/);
  });
}

test('a password that lost the focus is not read either', async ({ extension, site }) => {
  site.show('<input type="password" value="kunci-contoh"><button>Lain</button>');
  const page = await extension.context.newPage();
  await page.goto(site.url);
  await page.evaluate(() => {
    document.querySelector('input')?.focus();
    document.querySelector('input')?.select();
    document.querySelector('button')?.focus();
  });
  const popup = await extension.click(page);
  await expect(problem(popup)).toBeVisible();
  expect(await popup.locator('body').innerText()).not.toMatch(/kunci|•/);
});

test.describe('without access to 127.0.0.1', () => {
  test.use({ isAllowed: false });
});

// With the access to 127.0.0.1, Chrome itself opens such a frame inside any page.
for (const isAllowed of [false, true]) {
  test.describe(isAllowed ? 'with access to 127.0.0.1' : 'without access to 127.0.0.1', () => {
    test.use({ isAllowed });

    const FRAMES: readonly (readonly [
      string,
      (own: string, other: string, otherPort: string) => string[],
      boolean,
    ])[] = [
      ['a frame of the same address', (own) => [`${own}frame`], true],
      ['a frame in a frame of the same address', (own) => [`${own}around`, `${own}frame`], true],
      ['a frame of another site', (_own, other) => [`${other}frame`], false],
      ['a frame of another port', (_own, _other, otherPort) => [`${otherPort}frame`], false],
      [
        'a frame of another site in a frame of the same address',
        (own, other) => [`${own}around`, `${other}frame`],
        false,
      ],
      [
        'a frame of the same address in a frame of another site',
        (own, other) => [`${other}around`, `${own}frame`],
        false,
      ],
    ];
    for (const [name, addresses, isRead] of FRAMES) {
      test(`${isRead ? 'it reads' : 'it does not read'} ${name}`, async ({ extension, site }) => {
        const [first = '', second] = addresses(
          site.url,
          `http://127.0.0.1:${site.port}/`,
          site.otherPortUrl,
        );
        const src = second ? `${first}?inner=${encodeURIComponent(second)}` : first;
        site.show(`<p id="outer">Luar</p><iframe src="${src}"></iframe>`);
        const page = await extension.context.newPage();
        await page.goto(site.url);
        const frame = page.frameLocator('iframe');
        await (second ? frame.frameLocator('iframe') : frame).locator('#inner').dblclick();
        const popup = await extension.click(page);
        if (isRead) {
          await expect(shown(popup)).toHaveText(/^(?:Teks|di|dalam|bingkai)$/);
          return;
        }
        await expect(problem(popup)).toContainText('bagian halaman yang berasal dari situs lain');
        expect(await popup.locator('body').innerText()).not.toMatch(/Teks di|dalam bingkai/);
        await expect(popup.locator('#text')).toHaveCount(0);
      });
    }

    test('a selection in another site never takes the place of the own one', async ({
      extension,
      site,
    }) => {
      site.show(
        `<iframe src="http://127.0.0.1:${site.port}/frame"></iframe><p id="outer">Luar</p>`,
      );
      const page = await extension.context.newPage();
      await page.goto(site.url);
      await page.frameLocator('iframe').locator('#inner').dblclick();
      // The focus is back in the page, and nothing is selected there.
      await page.locator('#outer').click();
      const popup = await extension.click(page);
      await expect(problem(popup)).toContainText(NOTHING);
      await popup.close();
      await page.locator('#outer').dblclick();
      await expect(shown(await extension.click(page))).toHaveText('Luar');
    });
  });
}

test('a long selection is refused and never cut', async ({ extension, site }) => {
  site.show('<p id="a"></p>');
  const page = await extension.context.newPage();
  await page.goto(site.url);
  const select = (length: number) =>
    page.evaluate((count) => {
      const node = document.getElementById('a');
      if (!node) return;
      node.textContent = 'x'.repeat(count);
      getSelection()?.selectAllChildren(node);
    }, length);
  await select(8_001);
  const popup = await extension.click(page);
  await expect(problem(popup)).toContainText('8.001 karakter, sedangkan batasnya 8.000');
  await expect(popup.locator('#send')).toHaveCount(0);
  await popup.close();
  await select(150_000);
  const second = await extension.click(page);
  await expect(problem(second)).toContainText('150.000 karakter');
  await second.close();
  await select(8_000);
  await expect(shown(await extension.click(page))).toHaveText('x'.repeat(8_000));
});

test("Chrome's own pages can't be read, and it says so", async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.goto('chrome://version');
  await expect(problem(await extension.click(page))).toContainText(
    'Chrome tidak mengizinkan ekstensi membaca halaman ini.',
  );
});

test('a PDF file gives an explanation and nothing else', async ({ extension, site }) => {
  const page = await extension.context.newPage();
  await page.goto(`${site.url}contoh.pdf`);
  const popup = await extension.click(page);
  await expect(problem(popup)).toBeVisible();
  await expect(popup.locator('#text')).toHaveCount(0);
});

test('it shows hostile text as text and says what it left out', async ({ extension, site }) => {
  const hostile =
    '<img src=x onerror="window.hit=1"><script>window.hit=1</script> a\u202eb\u{e0041}';
  site.show('<pre id="a"></pre>');
  const page = await extension.context.newPage();
  await page.goto(site.url);
  await page.evaluate((text) => {
    const node = document.getElementById('a');
    if (!node) return;
    node.textContent = text;
    getSelection()?.selectAllChildren(node);
  }, hostile);
  const popup = await extension.click(page);
  const clean = '<img src=x onerror="window.hit=1"><script>window.hit=1</script> ab';
  await expect(shown(popup)).toHaveText(clean);
  await expect(popup.getByText('Karakter tak terlihat yang dibuang: 2.')).toBeVisible();
  expect(await popup.locator('main img, main script').count()).toBe(0);
  expect(await popup.evaluate(() => 'hit' in window)).toBe(false);
});
