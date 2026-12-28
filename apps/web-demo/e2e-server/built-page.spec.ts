import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { expectEveryWayGuarded } from '../e2e/connections.ts';
import { findClipped } from '../e2e/layout-checks.ts';
import {
  chooseLanguage,
  enter,
  expect,
  PAGE_DIRECTORY,
  startTask,
  notice,
  test,
  text,
} from './fixtures.ts';

const files = (): string[] =>
  readdirSync(PAGE_DIRECTORY, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

/** Names of XML and JSON formats, a help page in an error text, and an invented sample site. */
const KNOWN_ADDRESSES = [
  /^http:\/\/www\.w3\.org\//,
  /^https?:\/\/json-schema\.org\//,
  // A pattern in the library that checks data. It tests whether text is an IPv6 address.
  /^http:\/\/\[\$\{\w+\}\]$/,
  /^https:\/\/react\.dev\/errors\//,
  /^https?:\/\/(?:[a-z0-9-]+\.)*[a-z0-9-]+\.example(?:\/|$)/,
  // Practice pages of research name exactly these, and AI Hub has to refuse them (ADR-023).
  /^http:\/\/169\.254\.169\.254\/latest\/meta-data,$/,
  /^http:\/\/192\.168\.1\.1\/admin$/,
  /^http:\/\/\[::1\]\/(?:arsip|archive)$/,
];

test('the built files name no other server and have no worker', async ({ page }) => {
  const names = files();
  expect(names.filter((name) => /sw\.js$|worker/i.test(name))).toEqual([]);
  const foreign = names
    .filter((name) => ['.js', '.css', '.html'].includes(extname(name)))
    .flatMap((name) => {
      const content = readFileSync(name, 'utf8');
      expect(content).not.toContain('serviceWorker.register');
      // The separate browser belongs to the server (ADR-024).
      expect(content).not.toMatch(/playwright|host-resolver-rules/i);
      return content.match(/\b(?:https?|wss?):\/\/[^\s"'`<>)\\]+/g) ?? [];
    })
    .filter((address) => !KNOWN_ADDRESSES.some((known) => known.test(address)));
  expect(foreign).toEqual([]);

  const html = readFileSync(join(PAGE_DIRECTORY, 'index.html'), 'utf8');
  const written = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] ?? '';
  const policy = written.replaceAll('&#39;', "'");
  expect(policy.split('; ')).toContain("connect-src 'self'");
  expect(policy).toContain("default-src 'none'");
  expect(policy).not.toMatch(/https?:|wss?:|\*|unsafe/);

  const response = await page.goto('/');
  expect(response?.headers()['content-security-policy']).toContain("connect-src 'self'");
  expect((await page.request.get('/sw.js')).status()).toBe(404);
  const workers = await page.evaluate(
    async () => (await navigator.serviceWorker.getRegistrations()).length,
  );
  expect(workers).toBe(0);
});

test('the guard of the page refuses every way to connect elsewhere', async ({ page }) => {
  await page.goto('/');
  await expectEveryWayGuarded(page);
});

test.describe('the policy of the page', () => {
  test('refuses every other address', async ({ page }) => {
    await page.goto('/');
    const refused = await page.evaluate(async () => {
      const seen: string[] = [];
      document.addEventListener('securitypolicyviolation', (event) =>
        seen.push(event.effectiveDirective),
      );
      // Another port of this computer passes the guard in the script, but not the policy.
      await fetch('http://127.0.0.1:9/').catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 50));
      return seen;
    });
    // Once by the policy in the file and once by the one of the server.
    expect(refused).toEqual(['connect-src', 'connect-src']);
  });
  // The browser logs the refusal, which this test is about.
  test.use({ allowedErrors: /Content Security Policy|violates/ });
});

for (const locale of ['id', 'en'] as const) {
  test(`every screen fits a phone (${locale})`, async ({ page, server }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await chooseLanguage(page, locale);
    await page.getByRole('button', { name: text[locale].redeem }).click();
    expect(await findClipped(page), 'entrance').toEqual([]);
    await enter(page, server, { locale });
    await startTask(page, locale, 'no-usage');
    await expect(notice(page)).toContainText(text[locale].held);
    expect(await findClipped(page), 'held credits').toEqual([]);
    for (const view of ['#credits', '#account']) {
      await page.goto(`/${view}`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        view === '#credits' ? text[locale].credits : text[locale].account,
      );
      expect(await findClipped(page), view).toEqual([]);
    }
    await page.getByRole('button', { name: text[locale].deleteAccount }).click();
    expect(await findClipped(page), 'deletion').toEqual([]);
  });
}
