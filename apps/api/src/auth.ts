import type { Pool } from '@ai-hub/storage';
import { APIError, betterAuth } from 'better-auth';
import { assertNoForeignSettings } from './config.ts';

export interface SignedIn {
  readonly accountId: string;
  readonly displayName: string;
  readonly email: string;
}

export interface Auth {
  /** The headers that set the session cookie, or undefined if address or password are wrong. */
  readonly signIn: (email: string, password: string) => Promise<readonly string[] | undefined>;
  readonly signOut: (request: Headers) => Promise<readonly string[]>;
  readonly find: (request: Headers) => Promise<SignedIn | undefined>;
}

const SESSION_SECONDS = 24 * 60 * 60;

/** The account was deleted after its password was checked and before the session was stored. */
const isAccountGone = (error: unknown): boolean =>
  error instanceof Error &&
  'code' in error &&
  error.code === '23503' &&
  'constraint' in error &&
  error.constraint === 'session_userId_fkey';

/**
 * Only these three functions of Better Auth are used. Its own routes, such as registration, are
 * not connected to the server at all.
 */
export const createAuth = (options: {
  readonly pool: Pool;
  readonly secret: string;
  readonly origin: string;
}): Auth => {
  assertNoForeignSettings(process.env);
  const { api } = betterAuth({
    database: options.pool,
    secret: options.secret,
    baseURL: options.origin,
    telemetry: { enabled: false },
    // Its messages are not under our control. The server logs each request itself.
    logger: { disabled: true },
    emailAndPassword: { enabled: true, disableSignUp: true },
    session: { expiresIn: SESSION_SECONDS },
    // The server counts attempts itself, also across restarts.
    rateLimit: { enabled: false },
    advanced: {
      cookiePrefix: 'ai-hub',
      // There is no HTTPS on this computer. See the limits in ADR-013.
      useSecureCookies: false,
      defaultCookieAttributes: { httpOnly: true, sameSite: 'strict', path: '/' },
      database: { generateId: 'uuid' },
      ipAddress: { disableIpTracking: true },
    },
  });
  /** Better Auth needs only the cookie. Nothing else of the request is stored. */
  const cookieOnly = (request: Headers): Headers =>
    new Headers({ cookie: request.get('cookie') ?? '' });

  return {
    signIn: async (email, password) => {
      try {
        const { headers } = await api.signInEmail({
          body: { email, password },
          headers: new Headers(),
          returnHeaders: true,
        });
        return headers.getSetCookie();
      } catch (error) {
        if (error instanceof APIError && error.statusCode < 500) return undefined;
        if (isAccountGone(error)) return undefined;
        throw error;
      }
    },
    signOut: async (request) => {
      const { headers } = await api.signOut({ headers: cookieOnly(request), returnHeaders: true });
      return headers.getSetCookie();
    },
    find: async (request) => {
      if (!request.has('cookie')) return undefined;
      const session = await api.getSession({ headers: cookieOnly(request) });
      if (!session) return undefined;
      const { id, name, email } = session.user;
      return { accountId: id, displayName: name, email };
    },
  };
};
