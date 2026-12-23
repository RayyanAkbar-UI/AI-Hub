import { describe, expect, it } from 'vitest';
import { parseRuntimeConfig, type ConfigError, type ConfigInput } from '../src/index.ts';

const problemOf = (input: ConfigInput): string => {
  try {
    parseRuntimeConfig(input);
  } catch (error) {
    return (error as ConfigError).problem;
  }
  return 'accepted';
};

describe('runtime configuration', () => {
  it('is mock by default and when set explicitly', () => {
    expect(parseRuntimeConfig({})).toEqual({ mode: 'mock', liveEnabled: false });
    expect(parseRuntimeConfig({ AI_HUB_MODE: 'mock', AI_HUB_LIVE_ENABLED: 'false' })).toEqual({
      mode: 'mock',
      liveEnabled: false,
    });
  });

  it.each([
    [{ AI_HUB_MODE: 'live' }, 'MODE_NOT_AVAILABLE'],
    [{ AI_HUB_MODE: 'live', AI_HUB_LIVE_ENABLED: 'true' }, 'LIVE_NOT_AUTHORIZED'],
    [{ AI_HUB_MODE: 'mock', AI_HUB_LIVE_ENABLED: 'true' }, 'LIVE_NOT_AUTHORIZED'],
    [{ AI_HUB_MODE: 'local' }, 'MODE_NOT_AVAILABLE'],
    [{ AI_HUB_MODE: 'production' }, 'UNKNOWN_MODE'],
    [{ AI_HUB_MODE: 'MOCK' }, 'UNKNOWN_MODE'],
    [{ AI_HUB_MODE: '' }, 'UNKNOWN_MODE'],
    [{ AI_HUB_LIVE_ENABLED: '' }, 'INVALID_LIVE_FLAG'],
    [{ AI_HUB_LIVE_ENABLED: '1' }, 'INVALID_LIVE_FLAG'],
    [{ AI_HUB_LIVE_ENABLED: 'FALSE' }, 'INVALID_LIVE_FLAG'],
  ])('refuses %j', (input, problem) => {
    expect(problemOf(input)).toBe(problem);
  });

  it('does not echo a rejected value, which could be a misplaced secret', () => {
    expect(() => parseRuntimeConfig({ AI_HUB_MODE: 'misplaced-value' })).toThrow(
      expect.not.objectContaining({
        message: expect.stringContaining('misplaced-value') as string,
      }),
    );
  });
});
