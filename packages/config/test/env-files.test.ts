import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfigInput } from '../src/env-files.ts';
import { ConfigError, type ConfigInput } from '../src/index.ts';

let root = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ai-hub-config-'));
  mkdirSync(join(root, 'app'));
});
afterEach(() => rmSync(root, { recursive: true }));

const outcome = (processEnv: ConfigInput = {}): ConfigInput | string => {
  try {
    return loadConfigInput({
      rootDirectory: root,
      appDirectory: join(root, 'app'),
      processEnv: { ...processEnv },
    });
  } catch (error) {
    if (error instanceof ConfigError) return error.problem;
    throw error;
  }
};
const write = (path: string, content: string | Buffer) => writeFileSync(join(root, path), content);

const PROHIBITED = [
  ['AI_HUB_MODE', 'live', 'MODE_NOT_AVAILABLE'],
  ['AI_HUB_MODE', 'local', 'MODE_NOT_AVAILABLE'],
  ['AI_HUB_MODE', 'production', 'UNKNOWN_MODE'],
  ['AI_HUB_MODE', '', 'UNKNOWN_MODE'],
  ['AI_HUB_LIVE_ENABLED', 'true', 'LIVE_NOT_AUTHORIZED'],
  ['AI_HUB_LIVE_ENABLED', '1', 'INVALID_LIVE_FLAG'],
] as const;
const MOCK = { AI_HUB_MODE: 'mock', AI_HUB_LIVE_ENABLED: 'false' };

describe('configuration sources', () => {
  it('accepts no file, the example file, and mock values from either source', () => {
    write('.env.example', 'AI_HUB_MODE=mock\n');
    expect(outcome()).toEqual({});
    expect(outcome(MOCK)).toEqual(MOCK);
    write('.env', '# comment\nAI_HUB_MODE="mock"\r\nAI_HUB_LIVE_ENABLED=false\n');
    expect(outcome()).toEqual(MOCK);
  });

  it.each(PROHIBITED)(
    'refuses %s=%j from the process and from .env alike',
    (name, value, problem) => {
      expect(outcome({ [name]: value })).toBe(problem);
      write('.env', `${name}=${value}\n`);
      expect(outcome()).toBe(problem);
    },
  );

  it.each(PROHIBITED)('does not let the other source hide %s=%j', (name, value, problem) => {
    write('.env', `${name}=${value}\n`);
    expect(outcome(MOCK)).toBe(problem);
    write('.env', 'AI_HUB_MODE=mock\nAI_HUB_LIVE_ENABLED=false\n');
    expect(outcome({ ...MOCK, [name]: value })).toBe(problem);
  });

  it.each(['.env.local', '.env.production', '.env.production.local', 'app/.env', 'app/.env.local'])(
    'refuses the unsupported file %s',
    (path) => {
      write(path, 'AI_HUB_MODE=mock\n');
      expect(outcome()).toBe('UNSUPPORTED_ENV_FILE');
    },
  );

  it('reads a UTF-8 file with a byte order mark and refuses UTF-16', () => {
    write('.env', '\uFEFFAI_HUB_MODE=live\n');
    expect(outcome()).toBe('MODE_NOT_AVAILABLE');
    write('.env', Buffer.from('\uFEFFAI_HUB_MODE=live\n', 'utf16le'));
    expect(outcome()).toBe('UNREADABLE_ENV_FILE');
  });

  it('passes on the two known names only', () => {
    write('.env', 'AI_HUB_MODE=mock\nOTHER_SETTING=hidden\n');
    expect(JSON.stringify(outcome())).not.toContain('hidden');
  });
});
