import type { LiveSettings } from '@ai-hub/config';
import { loadLiveSettings } from '@ai-hub/config/env-files';
import { join } from 'node:path';
import { readKeyFile } from './key-file.ts';

export const HOST = '127.0.0.1';
const DEFAULT_PORT = 8787;
const MIN_SECRET_LENGTH = 32;

type Environment = Readonly<Record<string, string | undefined>>;

export interface ServerConfig {
  readonly port: number;
  readonly appDatabaseUrl: string;
  readonly authDatabaseUrl: string;
  /** Signs the session cookie. */
  readonly sessionSecret: string;
  /** `null` unless the server was started for real calls. An approval decides about each of them. */
  readonly live: LiveSettings | null;
}

/** The message names the variable, never its value. */
const required = (env: Environment, name: string): string => {
  const value = env[name];
  if (!value) throw new Error(`${name} is missing`);
  return value;
};

/**
 * Better Auth reads settings of its own. BETTER_AUTH_SECRETS would replace our secret, and
 * BETTER_AUTH_TELEMETRY would switch on its reports to a server outside, even though our code
 * switches them off. None of them is needed, so all are refused.
 */
export const assertNoForeignSettings = (env: Environment): void => {
  const found = Object.keys(env).filter((name) => /^BETTER_AUTH_/i.test(name));
  if (found.length > 0) throw new Error(`${found.join(', ')} must not be set`);
};

const parsePort = (text: string | undefined): number => {
  if (text === undefined) return DEFAULT_PORT;
  const port = Number(text);
  if (!/^\d{1,5}$/.test(text) || port < 1 || port > 65_535) {
    throw new Error('AI_HUB_API_PORT is not a port');
  }
  return port;
};

/**
 * With these, Node writes what it sends into the output, the header with the key too, or accepts
 * every certificate. The transport asks for the normal check anyway.
 */
const UNSAFE_FOR_LIVE = ['NODE_DEBUG', 'NODE_DEBUG_NATIVE', 'NODE_TLS_REJECT_UNAUTHORIZED'];

const assertReadyForLive = (env: Environment, { keyFile }: LiveSettings): void => {
  const found = UNSAFE_FOR_LIVE.filter((name) => env[name]);
  if (found.length > 0) throw new Error(`${found.join(', ')} must not be set for real calls`);
  // Read again for each call. Here it only has to be usable.
  readKeyFile(keyFile);
};

/** Throws unless this is a server for this computer only, and off for real calls or ready for them. */
export const loadServerConfig = (env: Environment): ServerConfig => {
  const live = loadLiveSettings({
    rootDirectory: join(import.meta.dirname, '../../..'),
    appDirectory: join(import.meta.dirname, '..'),
    processEnv: env,
  });
  if (live) assertReadyForLive(env, live);
  assertNoForeignSettings(env);
  if ((env.AI_HUB_API_HOST ?? HOST) !== HOST) {
    throw new Error(`AI_HUB_API_HOST can only be ${HOST}. The server is for this computer only`);
  }
  const sessionSecret = required(env, 'AI_HUB_SESSION_SECRET');
  if (sessionSecret.length < MIN_SECRET_LENGTH) {
    throw new Error(`AI_HUB_SESSION_SECRET needs at least ${MIN_SECRET_LENGTH} characters`);
  }
  return {
    port: parsePort(env.AI_HUB_API_PORT),
    appDatabaseUrl: required(env, 'AI_HUB_APP_DATABASE_URL'),
    authDatabaseUrl: required(env, 'AI_HUB_AUTH_DATABASE_URL'),
    sessionSecret,
    live,
  };
};
