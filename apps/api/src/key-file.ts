import { ConfigError } from '@ai-hub/config';
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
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

const open = (path: string): number => {
  try {
    // Neither follows a link nor waits for somebody who writes into a pipe.
    return openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : null;
    if (code === 'ENOENT') return refuse('is missing');
    return refuse(code === 'ELOOP' ? 'is a link' : 'cannot be opened');
  }
};

/**
 * Reads the key of a provider (ADR-027). Everything is checked on the opened file, so nobody can
 * exchange it between the check and the reading. Throws `ConfigError`.
 */
export const readKeyFile = (path: string, repository = REPOSITORY): string => {
  // Windows itself cannot answer who may read a file in this way. The server runs in WSL there.
  if (process.platform === 'win32') return refuse('cannot be checked on Windows. Use WSL');
  if (!isAbsolute(path)) return refuse('needs a whole path, from the root on');
  const file = open(path);
  try {
    const { mode, nlink, size, uid } = fstatSync(file);
    if ((mode & constants.S_IFMT) !== constants.S_IFREG) return refuse('is not a file');
    if (nlink !== 1) return refuse('has a second name (a hard link)');
    if (uid !== process.getuid?.()) return refuse('belongs to another user');
    if ((mode & 0o077) !== 0) {
      return refuse('can be read or changed by other users. Allow only yourself (chmod 600)');
    }
    // A folder on the way can be a link too.
    const real = realpathSync(path);
    if (isInside(real, realpathSync(repository))) return refuse('is inside the repository');
    if (size > MAX_BYTES) return refuse('is too long for a key');
    const key = readFileSync(file, 'utf8').replace(/\r?\n$/, '');
    if (key.trim() === '') return refuse('is empty');
    return KEY.test(key) ? key : refuse('does not contain exactly one key');
  } finally {
    closeSync(file);
  }
};
