import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuth } from '../src/auth.ts';
import { loadServerConfig } from '../src/config.ts';

const secret = randomBytes(32).toString('hex');
const valid = {
  AI_HUB_APP_DATABASE_URL: 'postgres://aihub_app:x@127.0.0.1/ai_hub',
  AI_HUB_AUTH_DATABASE_URL: 'postgres://aihub_auth:x@127.0.0.1/ai_hub',
  AI_HUB_SESSION_SECRET: secret,
};

describe('configuration of the server', () => {
  it('is mock mode on this computer unless something else is set', () => {
    expect(loadServerConfig(valid)).toMatchObject({ port: 8787 });
    expect(loadServerConfig({ ...valid, AI_HUB_API_HOST: '127.0.0.1' })).toMatchObject({
      port: 8787,
    });
  });

  it.each([
    [{ AI_HUB_LIVE_ENABLED: 'true' }, 'also needs AI_HUB_LIVE_KEY_FILE'],
    [{ AI_HUB_MODE: 'live' }, 'MODE_NOT_AVAILABLE'],
    [{ AI_HUB_MODE: 'local' }, 'MODE_NOT_AVAILABLE'],
    [{ AI_HUB_MODE: 'production' }, 'UNKNOWN_MODE'],
    [{ AI_HUB_API_HOST: '0.0.0.0' }, 'only be 127.0.0.1'],
    [{ AI_HUB_API_HOST: '::' }, 'only be 127.0.0.1'],
    [{ AI_HUB_API_HOST: '192.168.1.10' }, 'only be 127.0.0.1'],
    [{ AI_HUB_API_PORT: '0' }, 'AI_HUB_API_PORT'],
    [{ AI_HUB_API_PORT: '8787x' }, 'AI_HUB_API_PORT'],
    [{ AI_HUB_SESSION_SECRET: undefined }, 'AI_HUB_SESSION_SECRET is missing'],
    [{ AI_HUB_SESSION_SECRET: 'x'.repeat(31) }, 'at least 32 characters'],
    [{ AI_HUB_APP_DATABASE_URL: undefined }, 'AI_HUB_APP_DATABASE_URL is missing'],
    [{ BETTER_AUTH_SECRETS: '1:abc' }, 'BETTER_AUTH_SECRETS must not be set'],
    [{ BETTER_AUTH_TELEMETRY: '1' }, 'BETTER_AUTH_TELEMETRY must not be set'],
  ])('stops the start with %o', (change, message) => {
    expect(() => loadServerConfig({ ...valid, ...change })).toThrow(message);
  });
});

describe('telemetry of the sign-in library', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['BETTER_AUTH_TELEMETRY', 'BETTER_AUTH_TELEMETRY_ENDPOINT', 'better_auth_telemetry'])(
    'cannot be switched on with %s',
    (name) => {
      vi.stubEnv(name, '1');
      expect(() => createAuth({ pool: {} as never, secret, origin: 'http://127.0.0.1' })).toThrow(
        `${name} must not be set`,
      );
    },
  );
});
