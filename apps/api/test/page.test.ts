import { canRunPostgres } from '@ai-hub/storage/test-cluster';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { CONTENT_SECURITY_POLICY } from '../../web-demo/build/plugins.ts';
import { PAGE_POLICY, readPage } from '../src/page.ts';
import { createTestServer, type TestServer } from './support.ts';

const SECRET = 'outside-the-folder';

/** A small page in its folder, and a file beside the folder that must stay out of reach. */
const createPage = () => {
  const root = mkdtempSync(join(tmpdir(), 'ai-hub-page-'));
  const directory = join(root, 'page');
  mkdirSync(join(directory, 'assets'), { recursive: true });
  writeFileSync(join(root, 'secret.txt'), SECRET);
  writeFileSync(join(directory, 'index.html'), '<!doctype html><title>Test</title>');
  writeFileSync(join(directory, 'assets', 'app.js'), 'export {};');
  symlinkSync(join(root, 'secret.txt'), join(directory, 'link.txt'));
  symlinkSync(root, join(directory, 'folder'));
  return { directory, remove: () => rmSync(root, { recursive: true, force: true }) };
};

describe('the folder of the page', () => {
  const read = (name: string) => {
    const { directory, remove } = createPage();
    onTestFinished(remove);
    if (name) writeFileSync(join(directory, name), '');
    return readPage(directory);
  };

  it('is read without its links', () => {
    expect([...read('').keys()].sort()).toEqual(['/', '/assets/app.js']);
  });

  it('is refused with a service worker or a file of an unknown type', () => {
    expect(() => read('sw.js')).toThrow('service worker');
    expect(() => read('.env')).toThrow('unknown type');
  });

  it('is refused without a page', () => {
    const directory = mkdtempSync(join(tmpdir(), 'ai-hub-page-'));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    expect(() => readPage(directory)).toThrow('index.html');
  });

  it('has the policy of the demo, but may connect to its own server', () => {
    const own = CONTENT_SECURITY_POLICY.replace("connect-src 'none'", "connect-src 'self'");
    expect(own).not.toBe(CONTENT_SECURITY_POLICY);
    expect(PAGE_POLICY).toBe(`${own}; frame-ancestors 'none'`);
  });
});

describe.skipIf(!canRunPostgres)('the page of the server', () => {
  const page = createPage();
  let server: TestServer;
  beforeAll(async () => {
    server = await createTestServer({ pageDirectory: page.directory });
  }, 60_000);
  afterAll(async () => {
    await server.stop();
    page.remove();
  });

  /** Sends the path as it is. `fetch` would tidy it up first. */
  const get = (path: string, headers: Record<string, string> = {}) =>
    new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
      const { hostname, port } = new URL(server.browser().origin);
      httpRequest({ hostname, port, path, headers }, (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (text: string) => (body += text));
        response.on('end', () => resolve({ status: response.statusCode, body }));
      })
        .on('error', reject)
        .end();
    });

  it('comes with its security headers', async () => {
    const { origin } = server.browser();
    const response = await fetch(origin);
    expect(await response.text()).toContain('<title>Test</title>');
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': PAGE_POLICY,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
    });
    const script = await fetch(`${origin}/assets/app.js`);
    expect(script.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
  });

  it.each([
    '/../secret.txt',
    '/%2e%2e/secret.txt',
    '/assets/../../secret.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/..\\secret.txt',
    '/..%5csecret.txt',
    '/link.txt',
    '/folder/secret.txt',
    '//secret.txt',
    '/secret.txt%00.js',
    '/%',
    '/assets',
    '/package.json',
    '/api/v1/unknown',
  ])('does not lead to %s', async (path) => {
    const { status, body } = await get(path);
    // 400 comes from the HTTP library, which refuses some addresses before they get here.
    expect([400, 404]).toContain(status);
    expect(body).not.toContain(SECRET);
  });

  it('is not shown under the name of another website', async () => {
    expect((await get('/', { host: 'rebind.example.com' })).status).toBe(403);
  });
});
