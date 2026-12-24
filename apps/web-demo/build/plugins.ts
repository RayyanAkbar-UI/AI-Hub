import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

/**
 * The built page may load only its own files. Inline scripts and styles are blocked too. The
 * scripts of the demo may open no connection at all, and those of the page for the local server
 * only to that server.
 */
const createPolicy = (connections: "'none'" | "'self'"): string =>
  [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "img-src 'self' data:",
    // Previews of sample media. A data: address opens no connection. See ADR-010.
    'media-src data:',
    "manifest-src 'self'",
    "worker-src 'self'",
    `connect-src ${connections}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');

export const CONTENT_SECURITY_POLICY = createPolicy("'none'");
export const SERVER_PAGE_POLICY = createPolicy("'self'");

/** Added to the build only, because the Vite dev server needs a socket and inline styles. */
export const contentSecurityPolicy = (policy = CONTENT_SECURITY_POLICY): Plugin => ({
  name: 'ai-hub:csp',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
      injectTo: 'head-prepend',
    },
  ],
});

const workerSource = (
  cacheName: string,
  files: readonly string[],
): string => `// Generated at build time.
const CACHE = ${JSON.stringify(cacheName)};
const FILES = ${JSON.stringify(files)};
const scoped = (path) => new URL(path, self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map(scoped))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(
        names
          .filter((name) => name.startsWith('ai-hub-') && name !== CACHE)
          .map((name) => caches.delete(name)),
      ),
    ),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  let key = request.url;
  if (request.mode === 'navigate') {
    const address = new URL(request.url);
    address.search = '';
    address.hash = '';
    key = address.href;
    // The app loads its files by relative path, so it can't start from another address.
    if (!FILES.some((file) => scoped(file) === key)) {
      event.respondWith(Response.redirect(scoped('./')));
      return;
    }
  }
  event.respondWith(
    caches.open(CACHE).then(async (cache) => (await cache.match(key)) ?? fetch(request)),
  );
});
`;

/**
 * Writes sw.js, which keeps the app usable without a network after the first visit.
 * Opening one of the build's own files shows that file. Any other address leads to the app.
 * A new build gets a new cache and takes over once every open tab is closed.
 */
export const offlineWorker = (): Plugin => {
  let publicDirectory = '';
  return {
    name: 'ai-hub:offline-worker',
    apply: 'build',
    configResolved: (config) => {
      publicDirectory = config.publicDir;
    },
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const files = new Map<string, string | Uint8Array>();
        for (const file of Object.values(bundle)) {
          files.set(file.fileName, file.type === 'chunk' ? file.code : file.source);
        }
        for (const name of readdirSync(publicDirectory)) {
          files.set(name, readFileSync(join(publicDirectory, name)));
        }
        if (!files.has('index.html')) this.error('index.html is missing from the bundle');

        const hash = createHash('sha256');
        const names = [...files.keys()].sort();
        for (const name of names) hash.update(name).update(files.get(name) ?? '');
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: workerSource(
            `ai-hub-${hash.digest('hex').slice(0, 16)}`,
            names.map((name) => (name === 'index.html' ? './' : name)),
          ),
        });
      },
    },
  };
};
