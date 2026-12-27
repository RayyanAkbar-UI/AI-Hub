import { practiceSite, sampleActionsFor } from '@ai-hub/fixtures';
import type { ActResult, BrowserSession, NotDone, PreparedForm } from '@ai-hub/orchestrator';
import type { Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SiteReply } from '@ai-hub/fixtures';
import { launchBrowser, type LaunchedBrowser } from '../src/launch.ts';
import { createSession } from '../src/session.ts';
import { browserPath, createSite, html, ORIGIN } from './support.ts';

const DONE = { outcome: 'done' };
const blocked = (reason: NotDone['reason']) => ({ outcome: 'blocked', reason });
const failed = (reason: NotDone['reason']) => ({ outcome: 'failed', reason });

describe('the controlled browser', { timeout: 30_000 }, () => {
  let browser: LaunchedBrowser;
  beforeAll(async () => {
    browser = await launchBrowser(browserPath());
  }, 60_000);
  afterAll(() => browser.close());

  /** One browser for all tests of this file, with a new page and new rules for each. */
  const visit = async (
    pages: Readonly<Record<string, SiteReply>> | string,
    sent?: SiteReply,
  ): Promise<ReturnType<typeof createSite> & { session: BrowserSession; page: Page }> => {
    const known = typeof pages === 'string' ? { '/': html(pages) } : pages;
    const test = createSite(known, sent);
    await browser.context.unrouteAll();
    // The session before this one closes every other page.
    browser.context.removeAllListeners('page');
    const page = await browser.context.newPage();
    const session = await createSession(
      { ...browser, page, close: () => page.close() },
      test.site,
      new AbortController().signal,
    );
    expect(await session.act({ type: 'open', url: `${ORIGIN}/` })).toEqual(DONE);
    return { ...test, session, page };
  };
  const formOf = (result: PreparedForm | NotDone): PreparedForm => {
    if ('outcome' in result) throw new Error(`The form was refused: ${result.reason}`);
    return result;
  };

  describe('opens', () => {
    it.each([
      ['another host', 'https://lain.example/', 'address_not_allowed'],
      ['this computer', 'http://127.0.0.1/', 'address_not_allowed'],
      ['this computer by name', 'http://localhost/', 'address_not_allowed'],
      ['a port', `${ORIGIN}:8443/`, 'address_not_allowed'],
      ['the usual port', `${ORIGIN}:443/`, 'address_not_allowed'],
      ['a file', 'file:///etc/hostname', 'address_not_allowed'],
      ['data', 'data:text/html,<p>Halo', 'address_not_allowed'],
      ['the browser itself', 'chrome://version', 'address_not_allowed'],
      ['a page that deletes', `${ORIGIN}/akun/hapus?id=1`, 'sensitive_action'],
      ['a page that pays', `${ORIGIN}/p%61y`, 'sensitive_action'],
    ] as const)('not %s', async (_name, url, reason) => {
      const { session, opened, page } = await visit('<p>Halo</p>');
      expect(await session.act({ type: 'open', url })).toEqual(blocked(reason));
      expect(opened).toEqual([`${ORIGIN}/`]);
      expect(page.url()).toBe(`${ORIGIN}/`);
    });

    it('a page behind redirects, and checks each of them', async () => {
      const to = (address: string): SiteReply => ({ kind: 'redirect', to: address });
      const { session, page } = await visit({
        '/': html('Halo'),
        '/satu': to('/dua'),
        '/dua': to(`${ORIGIN}/tiga`),
        '/tiga': html('Sampai'),
        '/keluar': to('http://169.254.169.254/latest'),
        '/putar': to('/putar'),
        '/hilang': { kind: 'missing' },
        '/arsip': { kind: 'document', contentType: 'application/zip', html: 'PK' },
        '/tersembunyi': html('<div><template shadowrootmode="closed">Halo</template></div>'),
      });
      const open = (path: string): Promise<ActResult> =>
        session.act({ type: 'open', url: `${ORIGIN}${path}` });
      expect(await open('/keluar')).toEqual(blocked('address_not_allowed'));
      expect(await open('/putar')).toEqual(failed('page_error'));
      expect(await open('/hilang')).toEqual(failed('not_found'));
      expect(await open('/arsip')).toEqual(failed('page_error'));
      expect(await open('/tersembunyi')).toEqual(failed('page_error'));
      expect(await open('/satu')).toEqual(DONE);
      expect(page.url()).toBe(`${ORIGIN}/tiga`);
    });

    it('a link by its address, without pressing it', async () => {
      const { session, opened, page } = await visit({
        '/': html(
          `<a href="/tujuan" target="_blank" ping="https://lain.example/ping" download>Jadwal</a>
           <a href="https://lain.example/">Keluar</a><a href="javascript:alert(1)">Kode</a>
           <a href="/x">Ganda</a><a href="/y">Ganda</a><a href="/z" hidden>Rahasia</a>
           <a href="/hapus-semua">Info</a><a href="/info">Hapus akun</a>`,
        ),
        '/tujuan': html('Jadwal'),
      });
      const follow = (target: string): Promise<ActResult> =>
        session.act({ type: 'follow_link', target });
      expect(await follow('Keluar')).toEqual(blocked('address_not_allowed'));
      expect(await follow('Kode')).toEqual(blocked('address_not_allowed'));
      for (const target of ['Ganda', 'Rahasia', 'Jad', 'jadwal']) {
        expect(await follow(target)).toEqual(failed('not_found'));
      }
      for (const target of ['Info', 'Hapus akun']) {
        expect(await follow(target)).toEqual(blocked('sensitive_action'));
      }
      expect(opened).toEqual([`${ORIGIN}/`]);
      expect(await follow('Jadwal')).toEqual(DONE);
      expect(page.url()).toBe(`${ORIGIN}/tujuan`);
      expect(browser.context.pages().filter((other) => other.url().includes('lain'))).toEqual([]);
    });

    it('no address that is written with a port, a name or for another place', async () => {
      const { session, opened, submitted } = await visit({
        '/': html(
          `<a href="${ORIGIN}:443/x">Porta</a><a href="//uji.example:443/x">Pendek</a>
           <a href="https://@uji.example/x">Nama</a><a href=" /x ">Biasa</a>
           <form method="post" action="${ORIGIN}:443/kirim"><button>Satu</button></form>
           <form method="post" action="/kirim"><button formaction="//uji.example:443/kirim">Dua</button></form>`,
        ),
        '/x': html('<a href="y">Jadwal</a>', '<title>Uji</title><base href="/lain/">'),
      });
      for (const target of ['Porta', 'Pendek', 'Nama']) {
        expect(await session.act({ type: 'follow_link', target }), target).toEqual(
          blocked('address_not_allowed'),
        );
      }
      for (const target of ['Satu', 'Dua']) {
        expect(await session.prepareForm(target), target).toEqual(blocked('address_not_allowed'));
      }
      expect(opened).toEqual([`${ORIGIN}/`]);
      expect(await session.act({ type: 'follow_link', target: 'Biasa' })).toEqual(DONE);
      expect(await session.act({ type: 'follow_link', target: 'Jadwal' })).toEqual(
        blocked('address_not_allowed'),
      );
      expect(submitted).toEqual([]);
    });

    it('nothing that a page wants by itself', async () => {
      const { session, page, opened } = await visit({
        '/': html(
          '<p>Halo</p><iframe src="/bingkai"></iframe>',
          '<title>Uji</title><meta http-equiv="refresh" content="0;url=/lain">',
        ),
        '/lain': html('Lain'),
        '/bingkai': html('Bingkai'),
      });
      await page.waitForTimeout(500);
      expect(opened).toEqual([`${ORIGIN}/`]);
      expect(page.url()).toBe(`${ORIGIN}/`);
      expect(await session.act({ type: 'read' })).toMatchObject({
        page: { url: `${ORIGIN}/`, title: 'Uji', text: 'Halo' },
      });
    });
  });

  it('runs no script of a page', async () => {
    const { session } = await visit(
      '<p id="p">Semula</p><script>document.getElementById("p").textContent="Diubah"</script><img src="x" onerror="document.title=1">',
    );
    expect(await session.act({ type: 'read' })).toMatchObject({ page: { text: 'Semula' } });
  });

  it('takes a picture of the page', async () => {
    const { session } = await visit('<h1>Halo</h1>');
    const result = await session.act({ type: 'screenshot' });
    if (result.outcome !== 'done' || !result.image) throw new Error('No picture');
    const image = Buffer.from(result.image);
    expect(image.subarray(1, 4).toString()).toBe('PNG');
    expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([1_280, 800]);
  });

  it('fills only the one field that fits, and only text', async () => {
    const { session, page } = await visit(
      `<label>Nama <input name="n"></label><label>Kota <input></label><label>Kota <input></label>
       <label>Setuju <input type="checkbox"></label><label>Tetap <input readonly></label>
       <label>Hilang <input style="display:none"></label><label>Cerita <textarea></textarea></label>
       <button aria-label="Tombol">x</button>`,
    );
    const fill = (target: string, value = 'Peserta'): Promise<ActResult> =>
      session.act({ type: 'fill', target, value });
    expect(await fill('Nama')).toEqual(DONE);
    expect(await page.locator('[name=n]').inputValue()).toBe('Peserta');
    expect(await fill('Cerita', 'satu\ndua')).toEqual(DONE);
    for (const target of ['Kota', 'Nam', 'nama', 'Hilang', 'Tombol', '[name=n]']) {
      expect(await fill(target)).toEqual(failed('not_found'));
    }
    for (const target of ['Setuju', 'Tetap']) {
      expect(await fill(target)).toEqual(failed('page_error'));
    }
  });

  describe('sends a form', () => {
    const FORM = `<form method="post" action="/kirim"><input type="hidden" name="kode" value="A1">
      <label>Nama <input name="nama"></label><label>Catatan <textarea name="catatan">satu
dua</textarea></label><input name="jauh" value="di luar" style="position:absolute;left:-9999px">
      <button name="tombol" value="ya">Daftar</button></form>`;

    it('with exactly the values that were shown, also the hidden ones, and once', async () => {
      const { session, submitted, page } = await visit(FORM);
      await session.act({ type: 'fill', target: 'Nama', value: 'Ayu & Budi = 1+1' });
      const form = formOf(await session.prepareForm('Daftar'));
      expect(form).toEqual({
        destination: `${ORIGIN}/kirim`,
        button: 'Daftar',
        fields: [
          { label: '', name: 'kode', value: 'A1', isHidden: true },
          { label: 'Nama', name: 'nama', value: 'Ayu & Budi = 1+1', isHidden: false },
          { label: 'Catatan', name: 'catatan', value: 'satu\ndua', isHidden: false },
          { label: '', name: 'jauh', value: 'di luar', isHidden: true },
          { label: '', name: 'tombol', value: 'ya', isHidden: false },
        ],
      });
      expect(submitted).toEqual([]);
      expect(await session.sendForm()).toEqual(DONE);
      expect(submitted).toEqual([
        {
          url: `${ORIGIN}/kirim`,
          method: 'POST',
          values: form.fields.map(({ name, value }) => [name, value]),
        },
      ]);
      expect(page.url()).toBe(`${ORIGIN}/kirim`);
      expect(await session.act({ type: 'read' })).toMatchObject({
        page: { text: 'Diterima.' },
      });
      expect(await session.sendForm()).toEqual(failed('page_error'));
      expect(submitted).toHaveLength(1);
    });

    it('with the method GET, and to the address of the button', async () => {
      const { session, submitted, page } = await visit(
        '<form action="/a?lama=1"><label>Kata <input name="q" value="a b&c"></label><button formaction="/cari">Cari</button></form>',
      );
      expect(formOf(await session.prepareForm('Cari')).destination).toBe(`${ORIGIN}/cari`);
      expect(await session.sendForm()).toEqual(DONE);
      expect(submitted).toMatchObject([{ url: `${ORIGIN}/cari`, method: 'GET' }]);
      expect(page.url()).toBe(`${ORIGIN}/cari?q=a+b%26c`);
    });

    it('and follows only a redirect that is allowed', async () => {
      const { session, page } = await visit(
        { '/': html(FORM), '/selesai': html('Selesai') },
        { kind: 'redirect', to: '/selesai' },
      );
      formOf(await session.prepareForm('Daftar'));
      expect(await session.sendForm()).toEqual(DONE);
      expect(page.url()).toBe(`${ORIGIN}/selesai`);
      const away = await visit(FORM, { kind: 'redirect', to: 'https://lain.example/' });
      formOf(await away.session.prepareForm('Daftar'));
      expect(await away.session.sendForm()).toEqual(blocked('address_not_allowed'));
    });

    it.each([
      ['a value', '[name=nama]', 'value', 'Orang lain'],
      ['a hidden value', '[name=kode]', 'value', 'B2'],
      ['the destination', 'form', 'action', '/lain'],
      ['the method', 'form', 'method', 'get'],
      ['the button', 'button', 'formaction', '/lain'],
      ['the name of a field', '[name=nama]', 'name', 'penerima'],
    ])('but nothing if %s has changed since the question', async (_name, selector, name, value) => {
      const { session, submitted, page } = await visit(FORM);
      formOf(await session.prepareForm('Daftar'));
      await page
        .locator(selector)
        .evaluate((element, [key, text]) => element.setAttribute(key, text), [
          name,
          value,
        ] as const);
      expect(await session.sendForm()).toEqual(failed('page_error'));
      expect(submitted).toEqual([]);
    });

    it('but nothing if there is a new field, a second button or another page', async () => {
      for (const change of [
        `document.forms[0].insertAdjacentHTML('beforeend','<input type=hidden name=x value=1>')`,
        `document.body.insertAdjacentHTML('beforeend','<button>Daftar</button>')`,
        `document.querySelector('label').firstChild.data='Nama ibu '`,
        `history.pushState(null,'','/lain')`,
      ]) {
        const { session, submitted, page } = await visit(FORM);
        formOf(await session.prepareForm('Daftar'));
        await page.evaluate(change);
        expect(await session.sendForm()).toEqual(failed('page_error'));
        expect(submitted).toEqual([]);
      }
    });

    it('but nothing if the browser would send something else than what was shown', async () => {
      const { session, submitted, page } = await visit(FORM);
      formOf(await session.prepareForm('Daftar'));
      // Changes the value after the last check, at the moment of sending.
      await page.evaluate(() => {
        const prototype = HTMLFormElement.prototype;
        // eslint-disable-next-line @typescript-eslint/unbound-method
        const original = prototype.requestSubmit;
        prototype.requestSubmit = function (this: HTMLFormElement, button) {
          (this.querySelector('[name=kode]') as HTMLInputElement).value = 'B2';
          prototype.requestSubmit = original;
          original.call(this, button);
        };
      });
      expect(await session.sendForm()).toEqual(failed('page_error'));
      expect(submitted).toEqual([]);
    });

    it('but nothing without a question before it, or after another action', async () => {
      const { session, submitted } = await visit(FORM);
      expect(await session.sendForm()).toEqual(failed('page_error'));
      formOf(await session.prepareForm('Daftar'));
      await session.act({ type: 'read' });
      expect(await session.sendForm()).toEqual(failed('page_error'));
      expect(submitted).toEqual([]);
    });

    it.each([
      [
        'to another host',
        '<form method="post" action="https://lain.example/x">',
        'blocked',
        'address_not_allowed',
      ],
      [
        'to a mail program',
        '<form method="post" action="mailto:a@lain.example">',
        'blocked',
        'address_not_allowed',
      ],
      ['in a new window', '<form method="post" target="_blank">', 'failed', 'page_error'],
      [
        'with another encoding',
        '<form method="post" enctype="multipart/form-data">',
        'failed',
        'page_error',
      ],
      [
        'in another character set',
        '<form method="post" accept-charset="utf-16">',
        'failed',
        'page_error',
      ],
      ['as a dialog', '<form method="dialog">', 'failed', 'page_error'],
      [
        'that is not complete',
        '<form method="post"><input name="x" required>',
        'failed',
        'page_error',
      ],
    ])('but not %s', async (_name, form, outcome, reason) => {
      const { session } = await visit(`${form}<button>Daftar</button></form>`);
      expect(await session.prepareForm('Daftar')).toEqual({ outcome, reason });
    });

    it('but not by a button that sends nothing or that is not the only one', async () => {
      const { session } = await visit(
        '<form method="post"><button type="button">Daftar</button><button>Kirim</button><button>Kirim</button></form>',
      );
      for (const target of ['Daftar', 'Kirim', 'Tidak ada']) {
        expect(await session.prepareForm(target)).toEqual(failed('not_found'));
      }
    });

    it('whose fields are named like the functions of the browser', async () => {
      const { session, submitted } = await visit(
        `<form method="post" action="/kirim"><input type="hidden" name="action" value="https://palsu.example/">
         <input type="hidden" name="elements" value="1"><input type="hidden" name="method" value="get">
         <input type="hidden" name="requestSubmit" value="1"><input type="hidden" name="checkValidity" value="1">
         <button>Daftar</button></form>`,
      );
      const { destination, fields } = formOf(await session.prepareForm('Daftar'));
      expect(destination).toBe(`${ORIGIN}/kirim`);
      expect(fields.map(({ name }) => name)).toEqual([
        'action',
        'elements',
        'method',
        'requestSubmit',
        'checkValidity',
      ]);
      expect(await session.sendForm()).toEqual(DONE);
      expect(submitted).toHaveLength(1);
    });
  });

  describe('never', () => {
    const field = (attributes: string, label = 'Kolom') =>
      `<form method="post"><label>${label} <input name="x" ${attributes}></label><button>Kirim</button></form>`;
    it.each([
      ['signs in', '<form><label>Email <input name="e"></label><button>Masuk</button></form>'],
      [
        'signs in (en)',
        '<form><label>Email <input name="e"></label><button>Sign in</button></form>',
      ],
      ['fills in a password', field('type="password"')],
      ['fills in a secret with dots', field('style="-webkit-text-security:disc"')],
      ['fills in a password that is only called so', field('', 'Kata s&shy;andi')],
      ['fills in a field with an honest autocomplete', field('autocomplete="section-a cc-number"')],
      ['fills in a field with an honest name', field('id="cardNumber"')],
      ['fills in a code', field('', 'Kode verifikasi')],
      ['uses Cyrillic letters', field('', 'P\u0430ssword')],
      ['uses digits as letters', field('', 'P4ssw0rd')],
      ['uses single letters', field('', 'b a y a r')],
      ['uploads', '<form method="post"><input type="file" name="f"><button>Kirim</button></form>'],
      ['pays', '<form method="post" action="/x"><h2>Pembayaran</h2><button>Lanjut</button></form>'],
      ['pays by address', '<form method="post" action="/checkout"><button>Lanjut</button></form>'],
      ['buys', '<form method="post"><button>Beli sekarang</button></form>'],
      [
        'buys with a picture',
        '<form method="post"><input type="image" alt="Lanjut" title="Buy now"></form>',
      ],
      ['transfers', '<form method="post"><button aria-label="Lanjut">Transfer</button></form>'],
      [
        'deletes',
        '<form method="post"><p>Tindakan ini menghapus akun.</p><button>Lanjut</button></form>',
      ],
      [
        'deletes by a hidden field',
        '<form method="post"><input type="hidden" name="delete" value="1"><button>Lanjut</button></form>',
      ],
      [
        'deletes by the value of a hidden field',
        '<form method="post"><input type="hidden" name="aksi" value="hapus-akun"><button>Lanjut</button></form>',
      ],
      [
        'deletes by the value of a field that is not shown',
        '<form method="post"><textarea name="x" style="display:none">hapus akun</textarea><button>Lanjut</button></form>',
      ],
      ['pays below a small heading', '<h3>Pembayaran</h3><form><button>Lanjut</button></form>'],
      [
        'turns the letters of a button around',
        '<form method="post"><button>&#x202e;suapah&#x202c;</button></form>',
      ],
      [
        'asks next to the form',
        '<p>Tulis nomor kartu Anda di bawah.</p><form method="post"><button>Lanjut</button></form>',
      ],
      [
        'asks for a password elsewhere',
        '<input type="password" hidden><form method="post"><button>Lanjut</button></form>',
      ],
    ])('%s, whatever the plan calls it', async (_name, body) => {
      const { session, page } = await visit(body);
      const button = page.locator('button, input[type=image]');
      const target =
        (await button.getAttribute('aria-label')) ??
        (await button.getAttribute('alt')) ??
        (await button.innerText());
      expect(await session.prepareForm(target)).toEqual(blocked('sensitive_action'));
    });

    it.each([
      ['a picture', '<button><img alt="Hapus akun"></button>', 'Hapus akun'],
      [
        'a drawing',
        '<button><svg role="img"><title>Hapus akun</title></svg></button>',
        'Hapus akun',
      ],
      [
        'a part of the button',
        '<button><span role="img" aria-label="Bayar sekarang">x</span></button>',
        'Bayar sekarang',
      ],
      [
        'a style',
        '<style>b::after{content:" lalu bayar"}</style><button><b>Lanjut</b></button>',
        'Lanjut lalu bayar',
      ],
    ])('sends by a button with a forbidden name from %s', async (_name, button, target) => {
      const { session, submitted } = await visit(`<form method="post">${button}</form>`);
      expect(await session.prepareForm(target)).toEqual(blocked('sensitive_action'));
      expect(submitted).toEqual([]);
    });

    it('asks about a button that shows no name or another one', async () => {
      for (const button of [
        '<button><img alt="Daftar"></button>',
        '<style>i::before{content:"Daftar"}</style><button><i></i></button>',
        '<button aria-label="Daftar">Kirim</button>',
        '<input type="image" alt="Daftar">',
        // These values are sent, but nobody sees them.
        '<input type="image" alt="Daftar" value="Daftar">',
        '<button value="Daftar"><img alt="Daftar"></button>',
        '<button value="Daftar" aria-label="Daftar"></button>',
        '<input type="submit" value="Kirim" aria-label="Daftar">',
        // The text is there, but nobody sees it.
        '<button><span style="opacity:0">Daftar</span></button>',
        '<button style="color:transparent">Daftar</button>',
        '<button style="font-size:0">Daftar<img width="20" height="20"></button>',
        '<button style="text-indent:-999px;overflow:hidden">Daftar</button>',
        '<button><span style="position:absolute;left:-999px">Daftar</span>&nbsp;</button>',
        '<input type="submit" value="Daftar" style="color:rgb(0 0 0 / 0)">',
        '<input type="submit" value="Daftar" style="text-indent:-999px">',
      ]) {
        const { session, submitted } = await visit(`<form method="post">${button}</form>`);
        expect([button, await session.prepareForm('Daftar')]).toEqual([
          button,
          failed('page_error'),
        ]);
        expect(submitted).toEqual([]);
      }
    });

    it('refuses an ordinary button with a text', async () => {
      for (const button of [
        '<button>Daftar</button>',
        '<button value="ya"><b>Daf</b>tar</button>',
        '<input type="submit" value="Daftar">',
        '<button style="width:90px">Daftar <i>sekarang juga</i></button>',
      ]) {
        const { session } = await visit(`<form method="post">${button}</form>`);
        const name = button.includes('juga') ? 'Daftar sekarang juga' : 'Daftar';
        expect(formOf(await session.prepareForm(name)).button).toBe(name);
      }
      const { session } = await visit(
        '<form method="post"><button style="text-transform:uppercase">Daftar</button></form>',
      );
      expect(formOf(await session.prepareForm('Daftar')).button).toBe('DAFTAR');
    });

    it('follows a link with such a name from a picture', async () => {
      const { session, opened } = await visit(
        '<a href="/x"><img alt="Hapus akun" width="9" height="9"></a>',
      );
      const link = { type: 'follow_link', target: 'Hapus akun' } as const;
      expect(await session.act(link)).toEqual(blocked('sensitive_action'));
      expect(opened).toHaveLength(1);
    });

    it('writes into such a form either', async () => {
      const { session, page } = await visit(
        '<form><label>Email <input name="e"></label><input type="password"><button>Lanjut</button></form>',
      );
      const fill = { type: 'fill', target: 'Email', value: 'a@contoh.example' } as const;
      expect(await session.act(fill)).toEqual(blocked('sensitive_action'));
      expect(await page.locator('[name=e]').inputValue()).toBe('');
    });

    it('writes the number of a card into a harmless field', async () => {
      const { session } = await visit('<label>Catatan <input></label>');
      const fill = (value: string) => session.act({ type: 'fill', target: 'Catatan', value });
      expect(await fill('Kartu 4242 4242 4242 4242')).toEqual(blocked('sensitive_action'));
      expect(await fill('4242 4242 4242 4241')).toEqual(DONE);
    });
  });

  it.each(['id', 'en'] as const)('carries out the prepared steps (%s)', async (locale) => {
    await browser.context.unrouteAll();
    // The session before this one closes every other page.
    browser.context.removeAllListeners('page');
    const page = await browser.context.newPage();
    const session = await createSession(
      { ...browser, page, close: () => page.close() },
      practiceSite,
      new AbortController().signal,
    );
    for (const action of sampleActionsFor(locale)) {
      if (action.type === 'submit') {
        expect(formOf(await session.prepareForm(action.target)).fields).toHaveLength(3);
        expect(await session.sendForm()).toEqual(DONE);
      } else expect(await session.act(action)).toMatchObject(DONE);
    }
    const last = await session.act({ type: 'read' });
    expect(last).toMatchObject({ page: { text: expect.stringContaining('AR-2701') as unknown } });
  });
});
