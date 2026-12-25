import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, sep } from 'node:path';
import { BUILD_DIRECTORY, expect, test } from './fixtures.ts';

const names = (): string[] =>
  readdirSync(BUILD_DIRECTORY, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(BUILD_DIRECTORY.length + 1)
        .split(sep)
        .join('/'),
    )
    .sort();
const read = (name: string): string => readFileSync(join(BUILD_DIRECTORY, name), 'utf8');

test('the built manifest asks for exactly what ADR-019 names', () => {
  expect(JSON.parse(read('manifest.json'))).toEqual({
    manifest_version: 3,
    name: 'AI Hub',
    description: 'Mengirim teks yang Anda pilih di sebuah halaman ke AI Hub di komputer ini.',
    version: '0.1.0',
    minimum_chrome_version: '132',
    incognito: 'not_allowed',
    permissions: ['activeTab', 'scripting', 'storage'],
    optional_host_permissions: ['http://127.0.0.1/*'],
    action: { default_popup: 'popup.html', default_title: 'AI Hub' },
    content_security_policy: {
      extension_pages:
        "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
});

/** Names of formats and patterns in the libraries. Nothing opens one. */
const KNOWN_ADDRESSES = [
  /^https?:\/\/json-schema\.org\//,
  /^http:\/\/\[\$\{\w+\}\]$/,
  // The only address that the extension opens.
  /^http:\/\/127\.0\.0\.1(?::\$\{\w+\}|\/\*)$/,
];

test('the built folder has only files of the extension and nothing private', () => {
  const files = names();
  const others = files.filter((name) => !/^assets\/[\w-]+\.(?:js|css|woff2)$/.test(name));
  expect(others).toEqual([
    'README.md',
    'access.html',
    'manifest.json',
    'popup.html',
    'third-party-notices.txt',
  ]);
  for (const name of files.filter((file) => extname(file) !== '.woff2')) {
    const content = read(name);
    // Paths of the computer that built it, source maps and settings of the environment.
    expect(content, name).not.toMatch(/sourceMappingURL|\/home\/|\/Users\/|[A-Z]:\\|AI_HUB_/);
    expect(content, name).not.toMatch(/\bsk-[\w-]{16}|-----BEGIN|AKIA[A-Z0-9]{12}/);
  }
  const code = files.filter((name) => /\.(?:js|css|html)$/.test(name)).map(read);
  const addresses = code.flatMap(
    (content) => content.match(/\b(?:https?|wss?):\/\/[^\s"'`<>)\\]+/g) ?? [],
  );
  expect(
    addresses.filter((address) => !KNOWN_ADDRESSES.some((known) => known.test(address))),
  ).toEqual([]);
  expect(code.join('\n')).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/);
  expect(read('README.md')).toContain('has not been approved for installation');
});

test('the pages of the extension reach nothing, not even AI Hub', async ({ extension, hub }) => {
  const outside: string[] = [];
  extension.context.on('request', (request) => {
    if (!request.url().startsWith(`chrome-extension://${extension.id}/`)) {
      outside.push(request.url());
    }
  });
  for (const file of ['popup.html', 'access.html'] as const) {
    const page = await extension.openTab(file);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(outside, file).toEqual([]);
    const refused = await page.evaluate(async (address) => {
      const answer = await fetch(address).then(
        () => 'answered',
        () => 'refused',
      );
      return answer;
    }, hub.browser().origin);
    expect(refused).toBe('refused');
    await page.close();
  }
});
