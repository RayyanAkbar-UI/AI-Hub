import { RunModeSchema, type RunMode } from '@ai-hub/contracts';

export type ConfigProblem =
  | 'UNKNOWN_MODE'
  | 'MODE_NOT_AVAILABLE'
  | 'INVALID_LIVE_FLAG'
  | 'LIVE_NOT_AUTHORIZED'
  | 'INVALID_LIVE_KEY_FILE'
  | 'UNSUPPORTED_ENV_FILE'
  | 'UNREADABLE_ENV_FILE';

export class ConfigError extends Error {
  readonly problem: ConfigProblem;

  constructor(problem: ConfigProblem, message: string) {
    super(`${problem}: ${message}`);
    this.name = 'ConfigError';
    this.problem = problem;
  }
}

export interface RuntimeConfig {
  readonly mode: Extract<RunMode, 'mock'>;
  readonly liveEnabled: false;
}

export interface ConfigInput {
  readonly AI_HUB_MODE?: string | undefined;
  readonly AI_HUB_LIVE_ENABLED?: string | undefined;
}

/** Only for the local server. It names the file, and never holds the key itself. */
export interface ServerConfigInput extends ConfigInput {
  readonly AI_HUB_LIVE_KEY_FILE?: string | undefined;
}

export interface LiveSettings {
  readonly keyFile: string;
}

/**
 * Fails closed. Unset values give mock mode. Anything else that is not exactly the
 * Phase 0 configuration throws, including empty strings and different letter case.
 * Enabling another mode needs a code change, an ADR and the founder's approval, so
 * no environment variable can do it. Rejected values are never echoed.
 */
export const parseRuntimeConfig = (input: ConfigInput): RuntimeConfig => {
  const liveFlag = input.AI_HUB_LIVE_ENABLED ?? 'false';
  if (liveFlag === 'true') {
    throw new ConfigError('LIVE_NOT_AUTHORIZED', 'AI_HUB_LIVE_ENABLED=true is not authorized');
  }
  if (liveFlag !== 'false') {
    throw new ConfigError('INVALID_LIVE_FLAG', 'AI_HUB_LIVE_ENABLED must be exactly "false"');
  }

  const mode = RunModeSchema.safeParse(input.AI_HUB_MODE ?? 'mock');
  if (!mode.success) {
    throw new ConfigError('UNKNOWN_MODE', 'AI_HUB_MODE is not a known mode');
  }
  if (mode.data !== 'mock') {
    throw new ConfigError('MODE_NOT_AVAILABLE', `Mode "${mode.data}" is not available in Phase 0`);
  }
  return { mode: 'mock', liveEnabled: false };
};

/**
 * The same for the local server, which alone may be started for real calls (ADR-027). Without the
 * exact word "true" it is off. That starts no call: an approval in the database decides about each.
 * The mode stays "mock", because every task that does not ask for a real call is simulated.
 */
export const parseServerRuntimeConfig = (input: ServerConfigInput): LiveSettings | null => {
  const isLive = input.AI_HUB_LIVE_ENABLED === 'true';
  parseRuntimeConfig(isLive ? { ...input, AI_HUB_LIVE_ENABLED: 'false' } : input);
  if (!isLive) return null;
  const keyFile = input.AI_HUB_LIVE_KEY_FILE;
  if (!keyFile) {
    throw new ConfigError(
      'INVALID_LIVE_KEY_FILE',
      'AI_HUB_LIVE_ENABLED=true also needs AI_HUB_LIVE_KEY_FILE, the path of the file with the key',
    );
  }
  return { keyFile };
};
