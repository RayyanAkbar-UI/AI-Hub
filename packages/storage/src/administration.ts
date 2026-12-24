import type { SimulatedCredits, Uuid } from '@ai-hub/contracts';
import type { CreditAccount } from '@ai-hub/ledger';
import { asAccount, single, StorageError, type Client, type Pool } from './database.ts';

/** Any fixed number. The server that holds this lock is the only one on its database. */
const SERVER_LOCK = 4_812_002;

const requireAdmin = async (client: Client, accountId: Uuid): Promise<void> => {
  const { rowCount } = await client.query(
    "SELECT FROM accounts WHERE id = $1 AND role = 'admin' AND status = 'active'",
    [accountId],
  );
  if (rowCount !== 1) throw new StorageError('not_an_admin');
};

/**
 * Once this has returned, no new run can reserve credits, also not one whose request arrived
 * before. Runs that hold a reservation go on. Row security refuses to resume for others.
 */
export const setPaused = (app: Pool, adminId: Uuid, isPaused: boolean): Promise<void> =>
  asAccount(app, adminId, async (client) => {
    await requireAdmin(client, adminId);
    const { rowCount } = await client.query(
      'UPDATE service_state SET is_paused = $1, changed_at = now() WHERE is_paused <> $1',
      [isPaused],
    );
    if (rowCount === 0) return;
    await client.query('INSERT INTO audit_events (actor_id, action) VALUES ($1, $2)', [
      adminId,
      isPaused ? 'service.paused' : 'service.resumed',
    ]);
  });

export interface Spend extends CreditAccount {
  readonly isPaused: boolean;
}

/** Totals only. An administrator sees no person, request or answer here. */
export const readSpend = (app: Pool, adminId: Uuid): Promise<Spend> =>
  asAccount(app, adminId, async (client) => {
    await requireAdmin(client, adminId);
    const { rows } = await client.query<Spend>(
      `SELECT limit_credits AS "limit", reserved, settled, is_paused AS "isPaused"
       FROM budget_periods CROSS JOIN service_state
       WHERE starts_at <= now() AND ends_at > now() ORDER BY starts_at LIMIT 1`,
    );
    return single(rows);
  });

export interface NewPeriod {
  readonly id: Uuid;
  readonly limit: SimulatedCredits;
  readonly days: number;
}

/** Only for the setup command. False if a period is running already, which then stays as it is. */
export const openPeriod = async (owner: Pool, period: NewPeriod): Promise<boolean> => {
  const { rowCount } = await owner.query(
    `INSERT INTO budget_periods (id, starts_at, ends_at, limit_credits)
     SELECT $1, now(), now() + make_interval(days => $3), $2
     WHERE NOT EXISTS (SELECT FROM budget_periods WHERE ends_at > now())`,
    [period.id, period.limit, period.days],
  );
  return rowCount === 1;
};

/** Only for the setup command. The roles come without a password, so nobody can use them yet. */
export const setRolePassword = async (
  owner: Pool,
  role: 'aihub_app' | 'aihub_auth',
  password: string,
): Promise<void> => {
  const client = await owner.connect();
  try {
    // ALTER ROLE takes no parameters. The driver quotes the text.
    await client.query(`ALTER ROLE ${role} PASSWORD ${client.escapeLiteral(password)}`);
  } finally {
    client.release();
  }
};

/** Row security does nothing for a superuser or an owner, so the server must not be one. */
export const assertLimitedRole = async (
  pool: Pool,
  expected: 'aihub_app' | 'aihub_auth',
): Promise<void> => {
  const { rows } = await pool.query<{ is_limited: boolean }>(
    `SELECT current_user = $1 AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole
       AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member = pg_roles.oid)
       AND NOT EXISTS (SELECT FROM pg_class WHERE relowner = pg_roles.oid) AS is_limited
     FROM pg_roles WHERE rolname = current_user`,
    [expected],
  );
  if (!rows[0]?.is_limited) {
    throw new Error(`The server must connect as ${expected}, without any further rights`);
  }
};

/**
 * Only one server may work on a database, because each ends the unfinished runs it finds at the
 * start. Returns a function that gives the place back. `onLost` is called if the connection
 * breaks, and then the server has to stop.
 */
export const claimDatabase = async (
  app: Pool,
  onLost: () => void,
): Promise<() => Promise<void>> => {
  const client = await app.connect();
  const { rows } = await client.query<{ claimed: boolean }>(
    'SELECT pg_try_advisory_lock($1) AS claimed',
    [SERVER_LOCK],
  );
  if (!rows[0]?.claimed) {
    client.release();
    throw new Error('Another server is using this database');
  }
  let isOpen = true;
  const end = (): boolean => {
    const wasOpen = isOpen;
    isOpen = false;
    return wasOpen;
  };
  client.on('error', () => {
    if (!end()) return;
    client.release(true);
    onLost();
  });
  return async () => {
    if (!end()) return;
    await client.query('SELECT pg_advisory_unlock($1)', [SERVER_LOCK]);
    client.release();
  };
};
