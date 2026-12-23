/**
 * Manual check 1: downloads every sample file from the built demo while the browser is offline,
 * compares the SHA-256, plays the videos, decodes the pictures and tries to reach the network.
 * Usage: node check-in-browser.ts OUTPUT_DIRECTORY URL, with `vite preview` running at the URL.
 */
import { chromium } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findSample, loadSampleBytes, sampleArtifacts } from '../src/index.ts';

const [, , out, url] = process.argv;
if (!out || !url) throw new Error('Name the output directory and the address of the demo');
mkdirSync(out, { recursive: true });
const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');
let failures = 0;
const report = (ok: boolean, ...line: unknown[]): void => {
  if (!ok) failures += 1;
  console.log(ok ? 'PASS' : 'FAIL', ...line);
};

// No name except the demo's own address can be resolved, so a request would fail in any case.
const browser = await chromium.launch({
  args: [`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${new URL(url).hostname}`],
});
console.log(`Chromium ${browser.version()}, Node ${process.version}, ${process.platform}`);
const context = await browser.newContext({ acceptDownloads: true, deviceScaleFactor: 2 });
const external: string[] = [];
context.on('request', (request) => {
  const address = request.url();
  if (!address.startsWith(new URL(url).origin) && !/^(blob|data):/.test(address)) {
    external.push(address);
  }
});

const page = await context.newPage();
await page.goto(url);
await page.evaluate(async () => {
  await navigator.serviceWorker.ready;
});
// The worker is ready when it has stored all files, but controls only the next page.
await context.setOffline(true);
await page.reload();
const buttons = page.getByRole('button', { name: /^Unduh / });
const views: { readonly address: string; readonly count: number }[] = [];
const listed: string[] = [];
for (const hash of ['#documents', '#studio']) {
  const address = new URL(hash, url).href;
  await page.goto(address);
  // The files of the view before must be gone.
  await page.locator(`nav a[href="${hash}"][aria-current="page"]`).waitFor({ state: 'attached' });
  await buttons.first().waitFor();
  const names = await buttons.evaluateAll((items) =>
    items.map((item) => (item.getAttribute('aria-label') ?? '').replace(/^Unduh /, '')),
  );
  views.push({ address, count: names.length });
  listed.push(...names);
}
report(listed.length === sampleArtifacts.length, `${listed.length} files listed`);
report(
  JSON.stringify(listed.toSorted()) ===
    JSON.stringify(sampleArtifacts.map(({ displayName }) => displayName).toSorted()),
  'the two views list every sample file once and no other',
);

const saved = new Set<string>();
const targets = views.flatMap(({ address, count }) =>
  Array.from({ length: count }, (_, index) => ({ address, index })),
);
for (const [position, { address, index }] of targets.entries()) {
  // Chromium stops a page that starts more than ten downloads without a pause.
  if (index === 0 || position === 8) {
    await page.goto(address);
    await page.reload();
    await buttons.nth(index).waitFor();
  }
  const [download] = await Promise.all([page.waitForEvent('download'), buttons.nth(index).click()]);
  const name = download.suggestedFilename();
  const target = join(out, name);
  await download.saveAs(target);
  const data = readFileSync(target);
  const expected = sampleArtifacts.find(({ displayName }) => displayName === name);
  saved.add(name);
  report(sha256(data) === expected?.sha256, 'offline download', name, data.length, sha256(data));
}
report(saved.size === sampleArtifacts.length, `${saved.size} different files downloaded`);
await page.screenshot({ path: join(out, 'demo-offline.png'), fullPage: true });
report(external.length === 0, `external requests while the demo was used: ${external.length}`);

// The demo's network guard and its content security policy must stop a request, also with a
// connection.
await context.setOffline(false);
await page.reload();
const denied = await page.evaluate(async () => {
  const violations: string[] = [];
  document.addEventListener('securitypolicyviolation', ({ effectiveDirective, blockedURI }) => {
    violations.push(`${effectiveDirective} ${blockedURI}`);
  });
  const error = await fetch('https://network-check.example/').then(
    () => 'no error',
    (reason: unknown) => String(reason),
  );
  const image = new Image();
  await new Promise((resolve) => {
    image.onerror = image.onload = resolve;
    image.src = 'https://network-check.example/x.png';
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  return { error, violations };
});
report(
  denied.error.includes('Blocked outbound network access') && denied.violations.length === 1,
  'requests refused by the network guard and by the content security policy:',
  denied,
);

const player = await context.newPage();
for (const { displayName: name, mime, previewArtifactId } of sampleArtifacts) {
  const preview = previewArtifactId ? findSample(previewArtifactId) : undefined;
  if (preview) {
    const bytes = await loadSampleBytes(preview.id);
    if (!bytes) throw new Error(`${preview.displayName} is missing`);
    writeFileSync(join(out, preview.displayName), bytes);
    const source = `data:${preview.mime};base64,${Buffer.from(bytes).toString('base64')}`;
    const size = await player.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return `${image.naturalWidth} x ${image.naturalHeight}`;
    }, source);
    report(sha256(bytes) === preview.sha256, 'preview', preview.displayName, size, sha256(bytes));
  }
  if (!mime.startsWith('video/')) continue;
  const source = `data:${mime};base64,${readFileSync(join(out, name)).toString('base64')}`;
  const played = await player.evaluate(async (src) => {
    const video = document.createElement('video');
    video.muted = true;
    video.src = src;
    const ended = new Promise((resolve) => (video.onended = resolve));
    await video.play();
    await ended;
    const { videoWidth, videoHeight, duration, currentTime } = video;
    return { videoWidth, videoHeight, duration, currentTime };
  }, source);
  report(played.currentTime >= played.duration, 'played to the end', name, played);
}
await browser.close();
console.log(failures === 0 ? 'All checks passed' : `${failures} checks failed`);
process.exitCode = failures === 0 ? 0 : 1;
