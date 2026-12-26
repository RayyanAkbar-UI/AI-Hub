import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { findBrowser } from '../src/find-browser.ts';
import { createBrowserWorker } from '../src/index.ts';
import { launchBrowser } from '../src/launch.ts';
import { browserPath, createSite, html, openSession, ORIGIN, processesWith } from './support.ts';

const LIMIT = { timeout: 60_000 };

/** Counts everything that reaches this computer by TCP or UDP. */
const listen = async () => {
  const reached: string[] = [];
  const tcp = createServer((socket) => {
    reached.push('tcp');
    socket.on('error', () => undefined).destroy();
  });
  tcp.listen(0, '127.0.0.1');
  await once(tcp, 'listening');
  const { port } = tcp.address() as { port: number };
  const udp = createSocket('udp4').on('message', () => reached.push('udp'));
  udp.bind(port, '127.0.0.1');
  await once(udp, 'listening');
  const close = async (): Promise<void> => {
    await Promise.all([
      new Promise((done) => tcp.close(done)),
      new Promise<void>((done) => udp.close(done)),
    ]);
  };
  return { port, reached, close };
};

/** Every way in which a page can ask for something, with and without a script. */
const PAGE = (host: string): string => `<!doctype html>
<link rel="stylesheet" href="http://${host}/style"><link rel="prefetch" href="http://${host}/prefetch">
<link rel="preconnect" href="http://${host}"><link rel="dns-prefetch" href="//keluar.example"><link rel="icon" href="http://${host}/icon">
<style>@import "http://${host}/import";@font-face{font-family:x;src:url(http://${host}/font)}p{font-family:x;background:url(http://${host}/background)}</style>
<p>Halo</p><img src="http://${host}/image"><iframe src="http://${host}/frame"></iframe><video src="http://${host}/video"></video>
<object data="http://${host}/object"></object><embed src="http://${host}/embed">
<form id="f" method="post" action="http://${host}/form"><input name="a" value="1"></form>`;

const ASK_BY_SCRIPT = async (host: string): Promise<string[]> => {
  const seen: string[] = [];
  const failed = (name: string) => () => seen.push(name);
  await fetch(`http://${host}/fetch`).catch(failed('fetch'));
  await fetch(`http://${host}/no-cors`, { mode: 'no-cors', keepalive: true }).catch(
    failed('no-cors'),
  );
  navigator.sendBeacon(`http://${host}/beacon`, 'x');
  await new Promise((resolve) => {
    const socket = new WebSocket(`ws://${host}/socket`);
    socket.onopen = resolve;
    socket.onerror = () => resolve(failed('socket')());
  });
  const peer = new RTCPeerConnection({
    iceServers: [
      { urls: `stun:${host}` },
      { urls: `turn:${host}?transport=tcp`, username: 'a', credential: 'b' },
    ],
  });
  peer.createDataChannel('x');
  await peer.setLocalDescription(await peer.createOffer());
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  peer.close();
  return seen;
};

describe('the network of the browser', LIMIT, () => {
  it('is closed for a page that asks for everything', async () => {
    const outside = await listen();
    const { site, opened } = createSite({ '/': html(PAGE(`127.0.0.1:${outside.port}`)) });
    const { session, page } = await openSession(site);
    try {
      expect(await session.act({ type: 'open', url: `${ORIGIN}/` })).toEqual({ outcome: 'done' });
      await page.waitForTimeout(500);
      expect(opened).toEqual([`${ORIGIN}/`]);
      expect(outside.reached).toEqual([]);
    } finally {
      await session.close();
      await outside.close();
    }
  });

  it('stays closed without the first lock, and with scripts', async () => {
    const outside = await listen();
    const host = `127.0.0.1:${outside.port}`;
    const { context, page, close } = await launchBrowser(browserPath(), { hasScripts: true });
    try {
      // Lets everything through but the page itself.
      await context.route('**/*', (route, request) =>
        request.url() === `http://uji.example/`
          ? route.fulfill({ contentType: 'text/html', body: PAGE(host) })
          : route.continue(),
      );
      await page.goto('http://uji.example/');
      expect(await page.evaluate(ASK_BY_SCRIPT, host)).toEqual(['fetch', 'no-cors', 'socket']);
      await page.evaluate(() => document.querySelector<HTMLFormElement>('#f')?.submit());
      await page.waitForTimeout(300);
      for (const address of [
        `http://${host}/direct`,
        `http://localhost:${outside.port}/`,
        `http://[::ffff:127.0.0.1]:${outside.port}/`,
        `https://${host}/`,
      ]) {
        await expect(page.goto(address, { timeout: 5_000 })).rejects.toThrow(/ERR_/);
      }
      expect(outside.reached).toEqual([]);
    } finally {
      await close();
      await outside.close();
    }
  });

  it('would have shown a request, so the test above means something', async () => {
    const outside = await listen();
    const { chromium } = await import('playwright-core');
    const open = await chromium.launch({ executablePath: browserPath(), headless: true });
    try {
      const page = await open.newPage();
      const host = `127.0.0.1:${outside.port}`;
      await page.route('http://uji.example/', (route) =>
        route.fulfill({ contentType: 'text/html', body: PAGE(host) }),
      );
      await page.goto('http://uji.example/');
      await page.evaluate(ASK_BY_SCRIPT, host);
      expect(new Set(outside.reached)).toEqual(new Set(['tcp', 'udp']));
    } finally {
      await open.close();
      await outside.close();
    }
  });
});

describe('the browser of a task', LIMIT, () => {
  const worker = createBrowserWorker();
  const signal = new AbortController().signal;

  it('has a new empty profile, and leaves neither it nor a process behind', async () => {
    const { site } = createSite({ '/': html('Halo') });
    const folders: string[] = [];
    for (let round = 0; round < 2; round += 1) {
      const { browser, session } = await openSession(site);
      folders.push(browser.folder);
      expect(await browser.context.cookies()).toEqual([]);
      await browser.context.addCookies([{ name: 'a', value: '1', url: ORIGIN }]);
      expect(processesWith(browser.folder).length).toBeGreaterThan(0);
      await Promise.all([session.close(), session.close()]);
      expect(existsSync(browser.folder)).toBe(false);
      await expect.poll(() => processesWith(browser.folder)).toEqual([]);
    }
    expect(new Set(folders).size).toBe(2);
  });

  it('ends when the task is stopped, also in the middle of an action', async () => {
    const stop = new AbortController();
    const never = new Promise<never>(() => undefined);
    const { site } = createSite({ '/': html('Halo') });
    const { browser, session } = await openSession(
      { ...site, open: (url, end) => (url.endsWith('/lama') ? never : site.open(url, end)) },
      stop.signal,
    );
    await session.act({ type: 'open', url: `${ORIGIN}/` });
    const reading = session.act({ type: 'read' });
    stop.abort();
    await reading;
    await expect.poll(() => existsSync(browser.folder)).toBe(false);
    await expect.poll(() => processesWith(browser.folder)).toEqual([]);
    expect(await session.act({ type: 'read' })).toMatchObject({ outcome: 'failed' });
    await session.close();
  });

  it('ends if the task is stopped while it starts', async () => {
    const stop = new AbortController();
    const opening = worker.open(stop.signal);
    stop.abort();
    await expect(opening).rejects.toThrow();
    await expect(worker.open(stop.signal)).rejects.toThrow();
  });

  it('gets no setting of the server', async () => {
    vi.stubEnv('AI_HUB_SESSION_SECRET', 'planted-setting-5512');
    const { site } = createSite({ '/': html('Halo') });
    const { browser, session } = await openSession(site);
    try {
      const { readFileSync } = await import('node:fs');
      const seen = processesWith(browser.folder).map((id) =>
        readFileSync(`/proc/${id}/environ`, 'utf8'),
      );
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.join('\n')).not.toContain('planted-setting-5512');
    } finally {
      vi.unstubAllEnvs();
      await session.close();
    }
  });

  it('is not there on a computer without one', async () => {
    const none = createBrowserWorker({ executablePath: () => undefined });
    expect(none.isAvailable()).toBe(false);
    await expect(none.open(signal)).rejects.toThrow('no browser');
    expect(worker.isAvailable()).toBe(true);
  });

  it('is looked for where it is usually installed, and nowhere else', () => {
    const env = { PROGRAMFILES: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' };
    const asked: string[] = [];
    findBrowser('win32', env, (path) => {
      asked.push(path);
      return false;
    });
    expect(asked).toHaveLength(5);
    expect(asked[0]).toMatch(/Program Files.Google.Chrome.Application.chrome\.exe$/);
    expect(asked[1]).toMatch(/msedge\.exe$/);
    expect(findBrowser('linux', {}, () => false)).toBeUndefined();
    expect(findBrowser('linux', {}, (path) => path === '/usr/bin/chromium')).toBe(
      '/usr/bin/chromium',
    );
  });
});
