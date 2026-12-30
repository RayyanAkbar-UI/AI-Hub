import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import {
  ConfigError,
  parseRuntimeConfig,
  parseServerRuntimeConfig,
  type ConfigInput,
  type LiveSettings,
} from './runtime-config.ts';

/** The one supported file: `.env` in the repository root. */
export const ENV_FILE = '.env';
const EXAMPLE_FILE = '.env.example';

const pick = (source: Readonly<Record<string, string | undefined>>): ConfigInput => ({
  AI_HUB_MODE: source.AI_HUB_MODE,
  AI_HUB_LIVE_ENABLED: source.AI_HUB_LIVE_ENABLED,
});

const readEnvFile = (path: string): ConfigInput => {
  const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
  // UTF-16, which older PowerShell writes, would otherwise parse as an empty file.
  if (text.includes('\0') || text.includes('\uFFFD')) {
    throw new ConfigError('UNREADABLE_ENV_FILE', `${ENV_FILE} must be saved as UTF-8`);
  }
  return pick(parseEnv(text));
};

interface ConfigSources {
  readonly rootDirectory: string;
  readonly appDirectory: string;
  readonly processEnv: Readonly<Record<string, string | undefined>>;
}

/** What the root `.env` says. Throws if a value in it, or another `.env*` file, is not allowed. */
const readRootFile = ({ rootDirectory, appDirectory }: ConfigSources): ConfigInput => {
  const isUnsupported = (name: string, allowed: readonly string[]): boolean =>
    /^\.env(?:\.|$)/.test(name) && !allowed.includes(name);
  const unsupported = [
    ...readdirSync(rootDirectory).filter((name) => isUnsupported(name, [ENV_FILE, EXAMPLE_FILE])),
    ...readdirSync(appDirectory).filter((name) => isUnsupported(name, [])),
  ];
  if (unsupported.length > 0) {
    throw new ConfigError(
      'UNSUPPORTED_ENV_FILE',
      `Unsupported file ${unsupported.join(', ')}. Use only ${ENV_FILE} in the repository root`,
    );
  }

  const path = join(rootDirectory, ENV_FILE);
  const fromFile = existsSync(path) ? readEnvFile(path) : {};
  parseRuntimeConfig(fromFile);
  return fromFile;
};

/**
 * Reads the configuration for build tools. Process variables win over the root
 * `.env`, but each source is checked by itself first, so an allowed value in one
 * place never hides a prohibited value in the other. Any other `.env*` file next to
 * the workspace or the app stops the tool, because it would look active and be ignored.
 */
export const loadConfigInput = (options: ConfigSources): ConfigInput => {
  const fromFile = readRootFile(options);
  const fromProcess = pick(options.processEnv);
  parseRuntimeConfig(fromProcess);
  return {
    AI_HUB_MODE: fromProcess.AI_HUB_MODE ?? fromFile.AI_HUB_MODE,
    AI_HUB_LIVE_ENABLED: fromProcess.AI_HUB_LIVE_ENABLED ?? fromFile.AI_HUB_LIVE_ENABLED,
  };
};

/**
 * The same checks for the local server, and `null` unless it was started for real calls. Only the
 * command that starts it can say so. In `.env` it is refused like everywhere else, so that nobody
 * forgets it there, and so that the pages can still be built.
 */
export const loadLiveSettings = (options: ConfigSources): LiveSettings | null => {
  readRootFile(options);
  const { AI_HUB_LIVE_KEY_FILE } = options.processEnv;
  return parseServerRuntimeConfig({ ...pick(options.processEnv), AI_HUB_LIVE_KEY_FILE });
};
