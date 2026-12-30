import { ConfigError } from '@ai-hub/config';
import * as fs from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

const REPOSITORY = join(import.meta.dirname, '../../..');
const MAX_BYTES = 1_024;
/** Printable, without spaces. Enough to notice another file or a page that was saved by mistake. */
const KEY = /^[\x21-\x7e]{20,512}$/;

/** Never has the path or the content, because somebody could mix the two up. */
const refuse = (why: string): never => {
  throw new ConfigError('INVALID_LIVE_KEY_FILE', `The file of AI_HUB_LIVE_KEY_FILE ${why}`);
};

const isInside = (path: string, folder: string): boolean => {
  const way = relative(folder, path);
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way);
};

/** What this file needs of the system. A test can pass in one that changes something in between. */
export type FileSystem = Pick<
  typeof fs,
  'openSync' | 'closeSync' | 'fstatSync' | 'lstatSync' | 'realpathSync' | 'readSync'
>;

const { O_NOFOLLOW, O_NONBLOCK, O_RDONLY, S_IFMT, S_IFREG } = fs.constants;

const open = (path: string, system: FileSystem): number => {
  try {
    // Neither follows a link nor waits for somebody who writes into a pipe.
    return system.openSync(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : null;
    if (code === 'ENOENT') return refuse('is missing');
    return refuse(code === 'ELOOP' ? 'is a link' : 'cannot be opened');
  }
};

/** Never more than one byte above the limit, however long the file has become since it was opened. */
const readBounded = (file: number, system: FileSystem): Buffer => {
  const buffer = Buffer.alloc(MAX_BYTES + 1);
  let length = 0;
  while (length < buffer.length) {
    const count = system.readSync(file, buffer, length, buffer.length - length, length);
    if (count === 0) break;
    length += count;
  }
  return length > MAX_BYTES ? refuse('is too long for a key') : buffer.subarray(0, length);
};

const readOpened = (file: number, path: string, repository: string, system: FileSystem): string => {
  const opened = system.fstatSync(file, { bigint: true });
  const mode = Number(opened.mode);
  if ((mode & S_IFMT) !== S_IFREG) return refuse('is not a file');
  if (opened.nlink !== 1n) return refuse('has a second name (a hard link)');
  if (Number(opened.uid) !== process.getuid?.()) return refuse('belongs to another user');
  if ((mode & 0o077) !== 0) {
    return refuse('can be read or changed by other users. Allow only yourself (chmod 600)');
  }
  // A folder on the way can be a link too. The place only counts if the opened file is still there.
  const place = system.realpathSync(path);
  const there = system.lstatSync(place, { bigint: true });
  if (there.dev !== opened.dev || there.ino !== opened.ino) {
    return refuse('was exchanged while it was read');
  }
  if (isInside(place, system.realpathSync(repository))) return refuse('is inside the repository');
  const content = readBounded(file, system);
  // Half of an old key and half of a new one would look like a key.
  const after = system.fstatSync(file, { bigint: true });
  const isSame = (['size', 'mtimeNs', 'ctimeNs', 'mode', 'uid', 'nlink'] as const).every(
    (part) => after[part] === opened[part],
  );
  if (!isSame || BigInt(content.length) !== opened.size) {
    return refuse('was changed while it was read');
  }
  const key = content.toString('utf8').replace(/\r?\n$/, '');
  if (key.trim() === '') return refuse('is empty');
  return KEY.test(key) ? key : refuse('does not contain exactly one key');
};

/**
 * Reads the key of a provider (ADR-027). Every check is about the opened file, so nobody can exchange
 * it between the check and the reading. Throws only `ConfigError`, without the path or the content,
 * also if the system fails.
 */
export const readKeyFile = (
  path: string,
  repository = REPOSITORY,
  system: FileSystem = fs,
): string => {
  // Windows itself cannot answer who may read a file in this way. The server runs in WSL there.
  if (process.platform === 'win32') return refuse('cannot be checked on Windows. Use WSL');
  if (!isAbsolute(path)) return refuse('needs a whole path, from the root on');
  const file = open(path, system);
  try {
    try {
      return readOpened(file, path, repository, system);
    } finally {
      system.closeSync(file);
    }
  } catch (error) {
    // An error of the system has the path in its text.
    if (error instanceof ConfigError) throw error;
    return refuse('cannot be read');
  }
};
