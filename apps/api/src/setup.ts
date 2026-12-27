import { simulatedCredits } from '@ai-hub/contracts';
import {
  createFirstInvite,
  createPool,
  hashInvite,
  migrate,
  openPeriod,
  setRolePassword,
} from '@ai-hub/storage';
import { randomBytes, randomUUID } from 'node:crypto';

export interface SetupOptions {
  readonly ownerDatabaseUrl: string;
  readonly appDatabaseUrl: string;
  readonly authDatabaseUrl: string;
  /** Simulated credits that all people together may use in the period. */
  readonly periodCredits: number;
  readonly periodDays: number;
}

const passwordFor = (url: string, role: string): string => {
  const { username, password } = URL.parse(url) ?? {};
  if (username !== role || !password) {
    throw new Error(`The database address of ${role} needs this role and a password`);
  }
  return decodeURIComponent(password);
};

/**
 * Prepares the database. Can be repeated: it applies only what is missing. Returns an invite for
 * an administrator for as long as there is none, so that a lost one can be replaced.
 */
export const setUp = async (options: SetupOptions): Promise<string | undefined> => {
  const passwords = {
    aihub_app: passwordFor(options.appDatabaseUrl, 'aihub_app'),
    aihub_auth: passwordFor(options.authDatabaseUrl, 'aihub_auth'),
  };
  const owner = createPool({ url: options.ownerDatabaseUrl, maxConnections: 1 });
  try {
    await migrate(owner);
    await setRolePassword(owner, 'aihub_app', passwords.aihub_app);
    await setRolePassword(owner, 'aihub_auth', passwords.aihub_auth);
    await openPeriod(owner, {
      id: randomUUID(),
      limit: simulatedCredits(options.periodCredits),
      days: options.periodDays,
    });
    const { rowCount } = await owner.query(
      `SELECT FROM accounts
       WHERE role = 'admin' AND status = 'active' AND access_ends_at IS NULL LIMIT 1`,
    );
    if (rowCount) return undefined;
    // An earlier invite that nobody has used must not stay valid next to the new one.
    await owner.query("DELETE FROM invites WHERE role = 'admin' AND used_by IS NULL");
    const invite = randomBytes(32).toString('base64url');
    await createFirstInvite(owner, {
      id: randomUUID(),
      tokenHash: hashInvite(invite),
      role: 'admin',
      credits: simulatedCredits(1_000),
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    return invite;
  } finally {
    await owner.end();
  }
};
