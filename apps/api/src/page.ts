import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';

/**
 * The policy of the web demo, except that the page may connect to the server it came from. As a
 * header, it can also keep other pages from showing this one in a frame.
 */
export const PAGE_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  'media-src data:',
  "manifest-src 'self'",
  "worker-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

export interface PageFile {
  readonly type: string;
  readonly content: Uint8Array<ArrayBuffer>;
}

/** Every file of the page by its address. */
export type Page = ReadonlyMap<string, PageFile>;

/** Not `recursive: true`, because that also enters linked folders. */
const listFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return listFiles(path);
    return entry.isFile() ? [path] : [];
  });

/**
 * Reads the whole folder once. A request is only looked up in the result and never reaches the
 * file system, so no address can lead out of the folder. Links are left out, because they could.
 */
export const readPage = (directory: string): Page => {
  const files = new Map<string, PageFile>();
  for (const path of listFiles(directory)) {
    const name = relative(directory, path).split(sep).join('/');
    // The worker of the demo would keep an old page in front of a new server.
    if (name === 'sw.js') throw new Error('The page must not have a service worker');
    const type = TYPES[extname(name)];
    if (!type) throw new Error(`The page has a file of an unknown type: ${name}`);
    files.set(name === 'index.html' ? '/' : `/${name}`, {
      type,
      content: Uint8Array.from(readFileSync(path)),
    });
  }
  if (!files.has('/')) throw new Error('The page has no index.html');
  return files;
};
