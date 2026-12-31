import { createHash } from 'node:crypto';
import {
  BETA_LIMITS,
  type AccountAccess,
  type Locale,
  type SimulatedCredits,
  type Uuid,
} from '@ai-hub/contracts';
import { entryKey } from '@ai-hub/ledger';
import {
  actAs,
  asAccount,
  HAS_ACCESS,
  inTransaction,
  single,
  StorageError,
  type Pool,
} from './database.ts';

export type Role = 'tester' | 'admin';

export interface StoredAccount {
  readonly id: Uuid;
  readonly role: Role;
  readonly epoch: Uuid;
  readonly access: AccountAccess;
}

export interface StoredConsent {
  readonly consentVersion: string;
  readonly displayedLocale: Locale;
  readonly grantedAt: Date;
  readonly revokedAt: Date | null;
}

const DAY_MS = 86_400_000;

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** An invite is 256 random bits, so a plain hash cannot be guessed back. */
export const hashInvite = sha256;

export interface NewInvite {
  readonly id: Uuid;
  readonly tokenHash: string;
  readonly role: Role;
  readonly credits: SimulatedCredits;
  readonly expiresAt: Date;
}

const insertInvite = `INSERT INTO invites
  (id, token_hash, role, simulated_credits, created_by, expires_at)
  VALUES ($1, $2, $3, $4, $5, $6)`;

/** `auth` is the pool of the role aihub_auth. The app role cannot see invites. */
export const createInvite = (auth: Pool, adminId: Uuid, invite: NewInvite): Promise<void> =>
  asAccount(auth, adminId, async (client) => {
    const { rowCount } = await client.query(
      `SELECT FROM accounts
       WHERE id = $1 AND role = 'admin' AND status = 'active' AND access_ends_at IS NULL`,
      [adminId],
    );
    if (rowCount !== 1) throw new StorageError('not_an_admin');
    await client.query(insertInvite, [
      invite.id,
      invite.tokenHash,
      invite.role,
      invite.credits,
      adminId,
      invite.expiresAt,
    ]);
    await client.query(
      "INSERT INTO audit_events (actor_id, action, resource_id) VALUES ($1, 'invite.created', $2)",
      [adminId, invite.id],
    );
  });

/** Only for the setup command, which has the rights of the owner. */
export const createFirstInvite = async (owner: Pool, invite: NewInvite): Promise<void> => {
  await owner.query(insertInvite, [
    invite.id,
    invite.tokenHash,
    invite.role,
    invite.credits,
    null,
    invite.expiresAt,
  ]);
};

export interface Redemption {
  readonly tokenHash: string;
  readonly accountId: Uuid;
  readonly epoch: Uuid;
  readonly displayName: string;
  readonly email: string;
  readonly passwordHash: string;
  readonly consentVersion: string;
  readonly displayedLocale: Locale;
}

const UNIQUE_VIOLATION = '23505';

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === UNIQUE_VIOLATION;

/**
 * Uses up the invite and creates the account with its first credits, all or nothing. An unknown,
 * used, revoked or expired invite and an address that is taken give the same refusal, so that nobody can
 * find out which one it was.
 */
export const redeemInvite = async (auth: Pool, redemption: Redemption): Promise<void> => {
  const { accountId, tokenHash } = redemption;
  try {
    await inTransaction(auth, async (client) => {
      await actAs(client, accountId);
      // A second attempt waits here until the first one is stored, and then finds nothing.
      const { rows } = await client.query<{ id: Uuid; role: Role; simulated_credits: number }>(
        `SELECT id, role, simulated_credits FROM invites
         WHERE token_hash = $1 AND used_by IS NULL AND revoked_at IS NULL
           AND expires_at > clock_timestamp()
         FOR UPDATE`,
        [tokenHash],
      );
      const [invite] = rows;
      if (!invite) throw new StorageError('invite_refused');
      await client.query(
        `INSERT INTO accounts (id, role, epoch, access_ends_at) VALUES ($1, $2, $3,
           CASE WHEN $2 = 'admin' THEN NULL ELSE clock_timestamp() + make_interval(hours => $4) END)`,
        [accountId, invite.role, redemption.epoch, BETA_LIMITS.accessDays * 24],
      );
      await client.query('INSERT INTO auth."user" (id, name, email) VALUES ($1, $2, $3)', [
        accountId,
        redemption.displayName,
        redemption.email,
      ]);
      await client.query(
        `INSERT INTO auth.account (id, "userId", "accountId", "providerId", password)
         VALUES (gen_random_uuid(), $1, $2, 'credential', $3)`,
        [accountId, accountId, redemption.passwordHash],
      );
      await client.query('INSERT INTO allowances (owner_id, granted) VALUES ($1, $2)', [
        accountId,
        invite.simulated_credits,
      ]);
      await client.query(
        `INSERT INTO ledger_entries (owner_id, type, amount, idempotency_key)
         VALUES ($1, 'grant', $2, $3)`,
        [accountId, invite.simulated_credits, entryKey.grant(invite.id)],
      );
      await client.query(
        `INSERT INTO consents (owner_id, consent_version, displayed_locale)
         VALUES ($1, $2, $3)`,
        [accountId, redemption.consentVersion, redemption.displayedLocale],
      );
      await client.query(
        'UPDATE invites SET used_by = $1, used_at = clock_timestamp() WHERE id = $2',
        [accountId, invite.id],
      );
      await client.query(
        `INSERT INTO audit_events (actor_id, action, resource_id)
         VALUES ($1, 'invite.redeemed', $2)`,
        [accountId, invite.id],
      );
    });
  } catch (error) {
    throw isUniqueViolation(error) ? new StorageError('invite_refused') : error;
  }
};

/**
 * Adds credits once for each `grantId`. Repeating it changes nothing, and the same ID with
 * another amount or person is refused.
 */
export const grantCredits = (
  auth: Pool,
  accountId: Uuid,
  grant: { readonly grantId: Uuid; readonly credits: SimulatedCredits },
): Promise<void> =>
  asAccount(auth, accountId, async (client) => {
    const { rowCount: known } = await client.query(
      'SELECT FROM allowances WHERE owner_id = $1 FOR UPDATE',
      [accountId],
    );
    if (known !== 1) throw new StorageError('not_found');
    const key = entryKey.grant(grant.grantId);
    const { rowCount: added } = await client.query(
      `INSERT INTO ledger_entries (owner_id, type, amount, idempotency_key)
       VALUES ($1, 'grant', $2, $3) ON CONFLICT (idempotency_key) DO NOTHING`,
      [accountId, grant.credits, key],
    );
    if (added === 1) {
      await client.query('UPDATE allowances SET granted = granted + $2 WHERE owner_id = $1', [
        accountId,
        grant.credits,
      ]);
      return;
    }
    // Row security hides the entry if it belongs to somebody else.
    const { rowCount: same } = await client.query(
      'SELECT FROM ledger_entries WHERE owner_id = $1 AND idempotency_key = $2 AND amount = $3',
      [accountId, key, grant.credits],
    );
    if (same !== 1) throw new StorageError('same_key_other_content');
  });

/** Undefined if the account was deleted, even if a session is left. */
export const findAccount = (app: Pool, accountId: Uuid): Promise<StoredAccount | undefined> =>
  asAccount(app, accountId, async (client) => {
    const { rows } = await client.query<
      Omit<StoredAccount, 'access'> & {
        readonly state: AccountAccess['state'];
        readonly endsAt: Date | null;
      }
    >(
      `SELECT id, role, epoch, access_ends_at AS "endsAt", CASE WHEN ${HAS_ACCESS} THEN 'active'
         WHEN access_revoked_at IS NULL THEN 'expired' ELSE 'revoked' END AS state
       FROM accounts WHERE id = $1 AND status = 'active'`,
      [accountId],
    );
    const [found] = rows;
    if (!found) return undefined;
    const { state, endsAt, ...account } = found;
    const deletesAt = endsAt && new Date(endsAt.getTime() + BETA_LIMITS.contentDays * DAY_MS);
    const access = {
      state,
      endsAt: endsAt?.toISOString() ?? null,
      deletesAt: deletesAt?.toISOString() ?? null,
    };
    return { ...account, access };
  });

export const listConsents = (app: Pool, accountId: Uuid): Promise<StoredConsent[]> =>
  listOwnConsents(app, accountId, 'consents');

/** The oldest one first. */
export const listOwnConsents = (
  app: Pool,
  accountId: Uuid,
  table: 'consents' | 'statistics_consents',
): Promise<StoredConsent[]> =>
  asAccount(app, accountId, async (client) => {
    const { rows } = await client.query<StoredConsent>(
      `SELECT consent_version AS "consentVersion", displayed_locale AS "displayedLocale",
         granted_at AS "grantedAt", revoked_at AS "revokedAt"
       FROM ${table} WHERE owner_id = $1 ORDER BY id`,
      [accountId],
    );
    return rows;
  });

/**
 * Deletes the name, address, password, sessions, estimates, reserved request IDs, runs with their events, projects,
 * notes, files, instructions, feedback, statistics and everything about the consents to memory and
 * statistics. Both ledgers, reservations, consents to the test and audit records stay under an ID that
 * leads to nobody.
 * Repeating it changes nothing.
 */
export const deleteAccountData = (
  app: Pool,
  accountId: Uuid,
  /** Who wanted it: the person, or the rule that content goes some time after the access. */
  reason: 'deleted' | 'expired' = 'deleted',
): Promise<void> =>
  asAccount(app, accountId, async (client) => {
    // The same locks in the same order as a new reservation. An estimate takes the second one.
    // So whatever adds data is either stored before this, or sees an account that is deleted.
    await client.query('SELECT FROM budget_periods ORDER BY id FOR UPDATE');
    const { rowCount: active } = await client.query(
      "SELECT FROM accounts WHERE id = $1 AND status = 'active' FOR UPDATE",
      [accountId],
    );
    if (active !== 1) return;
    const { rowCount: unfinished } = await client.query(
      'SELECT FROM runs WHERE owner_id = $1 AND finished_at IS NULL LIMIT 1',
      [accountId],
    );
    if (unfinished) throw new StorageError('unfinished_runs');
    // Notes and uploads go with their projects.
    const tables = [
      'artifacts',
      'projects',
      'instructions',
      'feedback',
      'deleted_items',
      'memory_consents',
      'statistics_consents',
    ];
    await client.query('SELECT leave_statistics()');
    for (const table of tables) {
      await client.query(`DELETE FROM ${table} WHERE owner_id = $1`, [accountId]);
    }
    for (const table of ['runs', 'estimates', 'real_estimates', 'request_ids']) {
      await client.query(`DELETE FROM ${table} WHERE owner_id = $1`, [accountId]);
    }
    await client.query(
      'UPDATE consents SET revoked_at = now() WHERE owner_id = $1 AND revoked_at IS NULL',
      [accountId],
    );
    await client.query(
      `UPDATE accounts SET status = 'deleted', deleted_at = now(), epoch = gen_random_uuid(),
         memory_revision = 0
       WHERE id = $1`,
      [accountId],
    );
    await client.query('INSERT INTO audit_events (actor_id, action) VALUES ($1, $2)', [
      accountId,
      `account.${reason}`,
    ]);
    await client.query('SELECT delete_own_sign_in()');
  });

/** Counts an attempt and says whether it is still within the limit. */
export const takeAttempt = async (
  auth: Pool,
  limit: {
    readonly scope: string;
    readonly subject: string;
    readonly max: number;
    readonly windowSeconds: number;
  },
): Promise<boolean> => {
  await auth.query("DELETE FROM auth.rate_limits WHERE window_start < now() - interval '1 day'");
  const { rows } = await auth.query<{ attempts: number }>(
    `INSERT INTO auth.rate_limits AS known (key, window_start, attempts) VALUES ($1, now(), 1)
     ON CONFLICT (key) DO UPDATE SET
       attempts = CASE WHEN known.window_start <= now() - make_interval(secs => $2)
         THEN 1 ELSE known.attempts + 1 END,
       window_start = CASE WHEN known.window_start <= now() - make_interval(secs => $2)
         THEN now() ELSE known.window_start END
     RETURNING attempts`,
    [sha256(`${limit.scope}\n${limit.subject}`), limit.windowSeconds],
  );
  return single(rows).attempts <= limit.max;
};
