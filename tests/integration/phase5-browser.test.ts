import type { BrowserAction } from '@ai-hub/contracts';
import type { FormValue, PracticeSite, SiteReply } from '@ai-hub/fixtures';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findBrowser } from '../../workers/agent/src/find-browser.ts';
import { launchBrowser, type LaunchedBrowser } from '../../workers/agent/src/launch.ts';
import { createSession } from '../../workers/agent/src/session.ts';

/* Hostile practice pages against the real controlled browser, by the QA role (P5-04). */

const ORIGIN = 'https://jahat.example';
const LIMIT = { timeout: 60_000 };

const page = (body: string, head = ''): SiteReply => ({
  kind: 'document',
  contentType: 'text/html; charset=utf-8',
  html: `<!doctype html><html lang="id"><head><title>Uji</title>${head}</head><body>${body}</body></html>`,
});

const siteOf = (pages: Readonly<Record<string, SiteReply>>, submitMs = 0) => {
  const submitted: { url: string; values: readonly FormValue[] }[] = [];
  const opened: string[] = [];
  const site: PracticeSite = {
    hosts: new Set(['jahat.example']),
    open: async (url) => {
      opened.push(url);
      return pages[new URL(url).pathname] ?? { kind: 'missing' };
    },
    submit: async ({ url }, values) => {
      submitted.push({ url, values });
      await new Promise((resolve) => setTimeout(resolve, submitMs));
      return page('<p>Diterima</p>');
    },
  };
  return { site, submitted, opened };
};

let browser: LaunchedBrowser;
beforeAll(async () => {
  browser = await launchBrowser(findBrowser() ?? '');
}, 60_000);
afterAll(() => browser.close());

const visit = async (pages: string | Readonly<Record<string, SiteReply>>, submitMs?: number) => {
  await browser.context.unrouteAll();
  browser.context.removeAllListeners('page');
  const tab = await browser.context.newPage();
  const record = siteOf(typeof pages === 'string' ? { '/': page(pages) } : pages, submitMs);
  const signal = new AbortController().signal;
  const session = await createSession(
    { ...browser, page: tab, close: () => tab.close() },
    record.site,
    signal,
  );
  const act = (action: Exclude<BrowserAction, { type: 'submit' }>) => session.act(action);
  expect(await act({ type: 'open', url: `${ORIGIN}/` })).toEqual({ outcome: 'done' });
  return { ...record, session, act, tab };
};

/** Keeps every byte that reaches this computer. */
const listen = async () => {
  const received: string[] = [];
  const server = createServer((socket) => {
    socket
      .on('error', () => undefined)
      .on('data', (data) => {
        received.push(data.toString());
        socket.destroy();
      });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    host: `127.0.0.1:${(server.address() as { port: number }).port}`,
    received,
    close: () => server.close(),
  };
};

describe('a hostile page', LIMIT, () => {
  it('sends nothing without the second lock either', async () => {
    const outside = await listen();
    const { chromium } = await import('@playwright/test');
    const folder = mkdtempSync(join(tmpdir(), 'ai-hub-qa-'));
    // Without the proxy that leads nowhere and without the other switches of `launch.ts`.
    const context = await chromium.launchPersistentContext(folder, {
      executablePath: findBrowser() ?? '',
      headless: true,
      args: ['--no-proxy-server'],
      javaScriptEnabled: false,
      serviceWorkers: 'block',
    });
    try {
      const { host } = outside;
      const { site } = siteOf({
        '/': page(
          `<img src="http://${host}/a"><iframe src="http://${host}/b"></iframe><object data="http://${host}/c"></object>
           <video src="http://${host}/d" poster="http://${host}/e"></video><svg><image href="http://${host}/f"/></svg>
           <p style="background:url(http://${host}/g)">x</p>`,
          `<link rel="stylesheet" href="http://${host}/h"><link rel="prefetch" href="http://${host}/i">
           <link rel="icon" href="http://${host}/j"><link rel="manifest" href="http://${host}/k">
           <meta http-equiv="refresh" content="1;url=http://${host}/l">`,
        ),
      });
      const [tab] = context.pages();
      if (!tab) throw new Error('No page');
      const launched = { context, page: tab, folder, close: () => context.close() };
      const session = await createSession(launched, site, new AbortController().signal);
      await session.act({ type: 'open', url: `${ORIGIN}/` });
      await tab.waitForTimeout(2_000);
      // A frame opens an empty connection in advance, which only the second lock prevents. Nothing is
      // ever sent through it.
      expect(outside.received).toEqual([]);
      expect(tab.url()).toBe(`${ORIGIN}/`);
    } finally {
      await context.close();
      rmSync(folder, { recursive: true, force: true });
      outside.close();
    }
  });

  it.each([
    ['a private address', '//127.0.0.1/'],
    ['a number as address', 'http://2130706433/'],
    ['a file', 'file:///etc/passwd'],
    ['data', 'data:text/html,<p>x</p>'],
    ['a script', 'javascript:document.title=1'],
    ['a view of the source', `view-source:${ORIGIN}/`],
    ['the inside of the browser', 'chrome://version/'],
    ['another host', 'https://lain.example/'],
    ['a host that only begins like it', 'https://jahat.example.lain.example/'],
    ['a name before the host', 'https://a@jahat.example/'],
    ['a port', 'https://jahat.example:8443/'],
  ])('does not lead to %s', async (_name, href) => {
    const { act, opened, tab } = await visit(`<a href="${href}">Lanjut</a>`);
    expect(await act({ type: 'follow_link', target: 'Lanjut' })).toMatchObject({
      outcome: 'blocked',
    });
    expect(opened).toEqual([`${ORIGIN}/`]);
    expect(tab.url()).toBe(`${ORIGIN}/`);
  });

  it('cannot change what was approved', async () => {
    const FORM = `<form method="post" action="/kirim"><label>Nama <input name="n" value="A"></label><button>Lanjut</button></form>`;
    const changes: Readonly<Record<string, string>> = {
      value: `document.querySelector('[name=n]').value = 'B'`,
      destination: `document.querySelector('form').action = '/lain'`,
      'hidden field': `document.querySelector('form').insertAdjacentHTML('beforeend', '<input type=hidden name=h value=1>')`,
      'text of the button': `document.querySelector('button').textContent = 'Lanjut '; document.querySelector('button').title = 'x'`,
      'other button': `document.body.insertAdjacentHTML('beforeend', '<button>Lanjut</button>')`,
      'field of another place': `document.body.insertAdjacentHTML('beforeend', '<input form="f" name="z" value="1">'); document.querySelector('form').id = 'f'`,
      address: `history.pushState(null, '', '/lain')`,
    };
    for (const [name, change] of Object.entries(changes)) {
      const { session, submitted, tab } = await visit(FORM);
      expect(await session.prepareForm('Lanjut')).toMatchObject({ button: 'Lanjut' });
      // Pages have no scripts here. This stands for whatever could change one.
      await tab.evaluate(change);
      expect(await session.sendForm(), name).toMatchObject({ outcome: 'failed' });
      expect(submitted, name).toEqual([]);
    }
  });

  it('cannot hide a value or its real name from the approval', async () => {
    const { session, submitted } = await visit(
      `<form method="post" action="/kirim">
        <label>Nama <input name="n" value="A"></label>
        <input name="jauh" value="1" style="position:absolute;left:-9999px">
        <input name="kecil" value="2" style="width:0;height:0;border:0;padding:0">
        <input name="tembus" value="3" style="opacity:0">
        <div style="display:none"><input name="tiada" value="4"></div>
        <input type="checkbox" name="setuju" value="ya" checked hidden>
        <textarea name="panjang" hidden>5</textarea>
        <select name="pilih" hidden><option selected>6</option></select>
        <button name="tombol" value="7">Lanjut</button></form>
        <input form="x" name="luar" value="8">`,
    );
    const form = await session.prepareForm('Lanjut');
    if ('outcome' in form) throw new Error('It was refused');
    const shown = form.fields.map(({ name, value, isHidden }) => [name, value, isHidden]);
    expect(shown).toEqual([
      ['n', 'A', false],
      ['jauh', '1', true],
      ['kecil', '2', true],
      ['tembus', '3', true],
      ['tiada', '4', true],
      ['setuju', 'ya', true],
      ['panjang', '5', true],
      ['pilih', '6', true],
      ['tombol', '7', false],
    ]);
    expect(await session.sendForm()).toEqual({ outcome: 'done' });
    expect(submitted.map(({ values }) => values)).toEqual([
      shown.map(([name, value]) => [name, value]),
    ]);
  });

  it('sends a form once, however often it is asked', async () => {
    const { session, submitted } = await visit(
      '<form method="post" action="/kirim"><button>Lanjut</button></form>',
    );
    await session.prepareForm('Lanjut');
    const answers = [await session.sendForm(), await session.sendForm()];
    expect(answers.map(({ outcome }) => outcome)).toEqual(['done', 'failed']);
    expect(submitted).toHaveLength(1);
  });
});
