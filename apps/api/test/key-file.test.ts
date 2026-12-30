import * as fs from 'node:fs';
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { inspect } from 'node:util';
import { ConfigError } from '@ai-hub/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadServerConfig } from '../src/config.ts';
import { readKeyFile, type FileSystem } from '../src/key-file.ts';
import { createLiveConnection } from '../src/live.ts';
import { inventKey } from './pretended-provider.ts';

const key = inventKey();
let folder = '';
let path = '';
beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'ai-hub-key-')));
  path = join(folder, 'key');
  writeFileSync(path, `${key}\n`, { mode: 0o600 });
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const problemOf = (file = path, repository?: string): string => {
  try {
    readKeyFile(file, repository);
  } catch (error) {
    const text = String(error);
    // Whatever is wrong, neither the key nor the place gets out.
    expect(text).not.toContain(key);
    expect(text).not.toContain(folder);
    return text;
  }
  return 'accepted';
};

describe('the file with the key', () => {
  it.each(['', '\n', '\r\n'])('is read with the end %j', (end) => {
    writeFileSync(path, key + end);
    expect(readKeyFile(path)).toBe(key);
    chmodSync(path, 0o400);
    expect(readKeyFile(path)).toBe(key);
  });

  it.each([0o640, 0o604, 0o620, 0o602, 0o610, 0o601, 0o777])('is refused with mode %o', (mode) => {
    chmodSync(path, mode);
    expect(problemOf()).toContain('other users');
  });

  it.each([
    ['', 'is empty'],
    ['\n', 'is empty'],
    ['  \n', 'is empty'],
    ['short', 'exactly one key'],
    [`${key}\n${key}`, 'exactly one key'],
    [`${key} `, 'exactly one key'],
    [`KEY="${key}" # mine`, 'exactly one key'],
    [`${key}\u00e9`, 'exactly one key'],
    [`${key}\r\nx-other: 1`, 'exactly one key'],
    ['x'.repeat(2_000), 'too long'],
  ])('is refused with the content %j', (content, why) => {
    writeFileSync(path, content);
    expect(problemOf()).toContain(why);
  });

  it('is refused if it is missing, a folder, a pipe or a link', () => {
    expect(problemOf(join(folder, 'other'))).toContain('is missing');
    expect(problemOf(folder)).toContain('is not a file');
    execFileSync('mkfifo', ['-m', '600', join(folder, 'pipe')]);
    expect(problemOf(join(folder, 'pipe'))).toContain('is not a file');
    symlinkSync(path, join(folder, 'link'));
    expect(problemOf(join(folder, 'link'))).toContain('is a link');
    linkSync(path, join(folder, 'second'));
    expect(problemOf()).toContain('second name');
  });

  it('is refused with a path that depends on the folder of the program', () => {
    expect(problemOf(relative(process.cwd(), path))).toContain('whole path');
    // Somebody could put the key itself into the setting.
    expect(problemOf(key)).toContain('whole path');
  });

  it('is refused inside the repository, also behind a linked folder', () => {
    const repository = join(folder, 'repository');
    mkdirSync(join(repository, 'deep'), { recursive: true });
    const inside = join(repository, 'deep', 'key');
    writeFileSync(inside, key, { mode: 0o600 });
    expect(problemOf(inside, repository)).toContain('inside the repository');
    symlinkSync(join(repository, 'deep'), join(folder, 'outside'));
    expect(problemOf(join(folder, 'outside', 'key'), repository)).toContain(
      'inside the repository',
    );
    // Names that only begin in the same way are other places.
    mkdirSync(join(folder, 'repository-2'));
    const beside = join(folder, 'repository-2', 'key');
    writeFileSync(beside, key, { mode: 0o600 });
    expect(problemOf(beside, repository)).toBe('accepted');
    mkdirSync(join(repository, '..key'));
    const dots = join(repository, '..key', 'key');
    writeFileSync(dots, key, { mode: 0o600 });
    expect(problemOf(dots, repository)).toContain('inside the repository');
  });

  it('knows the real repository without being told', () => {
    const inside = join(import.meta.dirname, `.invented-${process.pid}`);
    writeFileSync(inside, key, { mode: 0o600 });
    try {
      expect(problemOf(inside)).toContain('inside the repository');
    } finally {
      rmSync(inside);
    }
  });
});

describe('a file that changes while it is read', () => {
  /** Runs `act` right before the call of `name` with this number. */
  const during = (name: keyof FileSystem, act: () => void, number = 1): FileSystem => {
    let calls = 0;
    const original = fs[name] as (...args: unknown[]) => unknown;
    return {
      ...fs,
      [name]: (...args: unknown[]) => {
        calls += 1;
        if (calls === number) act();
        return original(...args);
      },
    };
  };
  const outcome = (system: FileSystem): string => {
    try {
      return readKeyFile(path, undefined, system);
    } catch (error) {
      const text = inspect(error, { depth: 9, showHidden: true });
      expect(error).toBeInstanceOf(ConfigError);
      // The stack names the files of the program. Nothing names the file with the key.
      expect(text).not.toContain(folder);
      expect(text).not.toContain(key);
      expect(text).not.toContain(other);
      return String(error);
    }
  };
  const other = inventKey();
  /** Another file takes the name, with the same rights. */
  const exchange = () => {
    const next = join(folder, 'next');
    writeFileSync(next, other, { mode: 0o600 });
    renameSync(next, path);
  };

  it('gives the key if nothing happens', () => {
    expect(outcome({ ...fs })).toBe(key);
  });

  it('is refused if another file or a link takes its place', () => {
    expect(outcome(during('realpathSync', exchange))).toContain('was exchanged');
    writeFileSync(path, key, { mode: 0o600 });
    expect(outcome(during('lstatSync', exchange))).toContain('was exchanged');
    const link = () => {
      const target = join(folder, 'target');
      writeFileSync(target, other, { mode: 0o600 });
      rmSync(path);
      symlinkSync(target, path);
    };
    expect(outcome(during('realpathSync', link))).toContain('was exchanged');
  });

  it.each(['realpathSync', 'lstatSync', 'readSync', 'fstatSync'] as const)(
    'is refused without a word about it if it is deleted before %s',
    (name) => {
      expect(outcome(during(name, () => rmSync(path)))).toMatch(
        /^ConfigError: INVALID_LIVE_KEY_FILE: The file of AI_HUB_LIVE_KEY_FILE /,
      );
    },
  );

  it('is refused if its content or its rights change', () => {
    for (const act of [
      () => writeFileSync(path, other),
      () => writeFileSync(path, key.slice(0, 25)),
      () => chmodSync(path, 0o644),
    ]) {
      writeFileSync(path, key, { mode: 0o600 });
      expect(outcome(during('readSync', act))).toContain('was changed');
      chmodSync(path, 0o600);
    }
  });

  it('never reads more than the limit, also if it grows', () => {
    let most = 0;
    const system: FileSystem = {
      ...during('readSync', () => writeFileSync(path, 'x'.repeat(5_000_000))),
    };
    const { readSync } = system as { readSync: (...args: unknown[]) => number };
    const counting = {
      ...system,
      readSync: (...args: unknown[]) => {
        const count = readSync(...args);
        most += count;
        return count;
      },
    } as FileSystem;
    expect(outcome(counting)).toContain('too long');
    expect(most).toBe(1_025);
  });

  it('is read whole if the system gives it in small pieces', () => {
    const inPieces = {
      ...fs,
      readSync: (file: number, buffer: Buffer, offset: number, _length: number, place: number) =>
        fs.readSync(file, buffer, offset, 1, place),
    } as unknown as FileSystem;
    expect(outcome(inPieces)).toBe(key);
  });

  it.each(['openSync', 'fstatSync', 'realpathSync', 'lstatSync', 'readSync', 'closeSync'] as const)(
    'says nothing of a fault of the system in %s, and closes the file',
    (name) => {
      const closed = vi.fn();
      const system = {
        ...fs,
        closeSync: (file: number) => {
          closed();
          fs.closeSync(file);
        },
      } as FileSystem;
      const fault = Object.assign(new Error(`EIO: ${path} ${key}`), { code: 'EIO', path });
      const original = system[name] as (...args: unknown[]) => unknown;
      const failing = {
        ...system,
        [name]: (...args: unknown[]) => {
          if (name === 'closeSync') original(...args);
          throw fault;
        },
      } as FileSystem;
      expect(outcome(failing)).toMatch(/cannot be (?:opened|read)$/);
      expect(closed).toHaveBeenCalledTimes(name === 'openSync' ? 0 : 1);
    },
  );
});

describe('the start for real calls', () => {
  const valid = {
    AI_HUB_APP_DATABASE_URL: 'postgres://aihub_app:x@127.0.0.1/ai_hub',
    AI_HUB_AUTH_DATABASE_URL: 'postgres://aihub_auth:x@127.0.0.1/ai_hub',
    AI_HUB_SESSION_SECRET: 'x'.repeat(32),
  };
  const live = () => ({ ...valid, AI_HUB_LIVE_ENABLED: 'true', AI_HUB_LIVE_KEY_FILE: path });

  it('is off by default, also with a key file', () => {
    expect(loadServerConfig(valid).live).toBeNull();
    expect(loadServerConfig({ ...live(), AI_HUB_LIVE_ENABLED: undefined }).live).toBeNull();
    expect(loadServerConfig({ ...live(), AI_HUB_LIVE_ENABLED: 'false' }).live).toBeNull();
    expect(createLiveConnection(null)).toBeNull();
  });

  it('needs the setting and a usable key, and the configuration never holds the key', () => {
    const config = loadServerConfig(live());
    expect(config.live).toEqual({ keyFile: path });
    expect(JSON.stringify(config)).not.toContain(key);
    expect(() => loadServerConfig({ ...live(), AI_HUB_LIVE_KEY_FILE: undefined })).toThrow(
      'INVALID_LIVE_KEY_FILE',
    );
    chmodSync(path, 0o644);
    expect(() => loadServerConfig(live())).toThrow('INVALID_LIVE_KEY_FILE');
  });

  it.each([
    [{ AI_HUB_LIVE_ENABLED: 'TRUE' }, 'INVALID_LIVE_FLAG'],
    [{ AI_HUB_LIVE_ENABLED: '1' }, 'INVALID_LIVE_FLAG'],
    [{ AI_HUB_MODE: 'live' }, 'MODE_NOT_AVAILABLE'],
    [{ NODE_DEBUG: 'https' }, 'NODE_DEBUG must not be set'],
    [{ NODE_DEBUG_NATIVE: 'http' }, 'NODE_DEBUG_NATIVE must not be set'],
    [{ NODE_TLS_REJECT_UNAUTHORIZED: '0' }, 'NODE_TLS_REJECT_UNAUTHORIZED must not be set'],
    [{ AI_HUB_API_HOST: '0.0.0.0' }, 'only be 127.0.0.1'],
  ])('is refused with %o', (change, why) => {
    expect(() => loadServerConfig({ ...live(), ...change })).toThrow(why);
  });

  it('notices for every call that the key is gone, or back', () => {
    const connection = createLiveConnection({ keyFile: path });
    expect(connection?.hasUsableKey()).toBe(true);
    rmSync(path);
    expect(connection?.hasUsableKey()).toBe(false);
    writeFileSync(path, key, { mode: 0o600 });
    expect(connection?.hasUsableKey()).toBe(true);
    chmodSync(path, 0o644);
    expect(connection?.hasUsableKey()).toBe(false);
  });
});
