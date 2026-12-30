import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadServerConfig } from '../src/config.ts';
import { readKeyFile } from '../src/key-file.ts';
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
