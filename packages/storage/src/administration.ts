import {
  alertPercentOf,
  budgetIntegrityOf,
  type BudgetStatus,
  type HeldReservation,
  type InviteState,
  type InviteSummary,
  type PauseReason,
  type Reconciliation,
  type SimulatedCredits,
  type Uuid,
} from '@ai-hub/contracts';
import type { CreditAccount } from '@ai-hub/ledger';
import {
  asAccount,
  inTransaction,
  pauseFor,
  requireAdmin,
  single,
  StorageError,
  type Client,
  type Pool,
} from './database.ts';

/** Any fixed number. The server that holds this lock is the only one on its database. */
const SERVER_LOCK = 4_812_002;

/** Stops new tasks for everyone, unless they are stopped already. The first reason stays. */
const pauseByAdmin = async (client: Client, adminId: Uuid): Promise<void> => {
  if (!(await pauseFor(client, 'administrator'))) return;
  await client.query("INSERT INTO audit_events (actor_id, action) VALUES ($1, 'service.paused')", [
    adminId,
  ]);
};

/**
 * Once this has returned, no new run can reserve credits, also not one whose request arrived
 * before. Runs that hold a reservation go on.
 */
export const pauseRuns = (app: Pool, adminId: Uuid): Promise<void> =>
  asAccount(app, adminId, async (client) => {
    await requireAdmin(client, adminId);
    await pauseByAdmin(client, adminId);
  });

/** Compares all counters with the entries, and stores the result. */
const checkLedger = async (client: Client): Promise<Differences> => {
  const { rows } = await client.query<Differences>(
    `INSERT INTO reconciliations (periods, allowances, reservations)
     SELECT periods, allowances, reservations FROM ledger_differences()
     RETURNING periods, allowances, reservations`,
  );
  return single(rows);
};

type Differences = Reconciliation['differences'];

const countOf = ({ periods, allowances, reservations }: Differences): number =>
  periods + allowances + reservations;

/** Whoever holds this lock is the only one who starts or ends a pause, and nobody reserves. */
const lockState = (client: Client): Promise<unknown> =>
  client.query('SELECT FROM service_state FOR UPDATE');

/**
 * Pauses new runs if any counter differs from the entries, and changes no counter. Returns how many
 * differ. The lock keeps an old result from undoing the end of a pause that came after it.
 */
export const reconcile = (app: Pool): Promise<number> =>
  inTransaction(app, async (client) => {
    await lockState(client);
    const found = countOf(await checkLedger(client));
    if (found > 0) await pauseFor(client, 'ledger_mismatch');
    return found;
  });

/** Whether the last check is older than this, or there was none. */
export const isCheckDue = async (app: Pool, ageSeconds: number): Promise<boolean> => {
  const { rows } = await app.query<{ is_due: boolean }>(
    `SELECT NOT EXISTS (
       SELECT FROM reconciliations WHERE checked_at > now() - make_interval(secs => $1)
     ) AS is_due`,
    [ageSeconds],
  );
  return single(rows).is_due;
};

/**
 * Ends a pause, whatever its reason, but only after a new check without a difference in the same
 * transaction. A refusal is thrown after the result of the check is stored.
 */
export const resumeRuns = async (app: Pool, adminId: Uuid): Promise<void> => {
  const found = await asAccount(app, adminId, async (client) => {
    await requireAdmin(client, adminId);
    await lockState(client);
    const { rowCount: paused } = await client.query(
      'SELECT FROM service_state WHERE pause_reason IS NOT NULL',
    );
    if (paused === 0) return 0;
    const differences = countOf(await checkLedger(client));
    if (differences > 0) return differences;
    await client.query('UPDATE service_state SET pause_reason = NULL, changed_at = now()');
    await client.query(
      "INSERT INTO audit_events (actor_id, action) VALUES ($1, 'service.resumed')",
      [adminId],
    );
    return 0;
  });
  if (found > 0) throw new StorageError('ledger_mismatch');
};

/** The running period, or the last one if none is running. Totals only, as they are stored. */
const readStoredBudget = (app: Pool, adminId: Uuid): Promise<BudgetStatus> =>
  asAccount(app, adminId, async (client) => {
    await requireAdmin(client, adminId);
    // One statement, and with it one snapshot. So a task that ends now is in all numbers or in none.
    const { rows } = await client.query<
      CreditAccount & {
        startsAt: Date;
        endsAt: Date;
        heldCount: number;
        heldCredits: SimulatedCredits;
        pauseReason: PauseReason | null;
        checkedAt: Date | null;
      } & Differences
    >(
      `SELECT starts_at AS "startsAt", ends_at AS "endsAt", limit_credits AS "limit", reserved,
         settled, held.count AS "heldCount", held.credits AS "heldCredits",
         pause_reason AS "pauseReason", checked_at AS "checkedAt", periods, allowances, reservations
       FROM (
         SELECT * FROM budget_periods WHERE starts_at <= now()
         ORDER BY ends_at > now() DESC, CASE WHEN ends_at > now() THEN starts_at END, ends_at DESC
         LIMIT 1
       ) AS period
       CROSS JOIN service_state
       CROSS JOIN LATERAL (
         SELECT count(*) AS count, coalesce(sum(credits), 0)::bigint AS credits
         FROM held_reservations() WHERE period_id = period.id
       ) AS held
       LEFT JOIN (SELECT * FROM reconciliations ORDER BY id DESC LIMIT 1) AS last ON true`,
    );
    const stored = single(rows);
    const { limit, reserved, settled, pauseReason, checkedAt } = stored;
    const { periods, allowances, reservations } = stored;
    const facts = {
      limit,
      reserved,
      settled,
      held: { count: stored.heldCount, credits: stored.heldCredits },
      reconciliation: checkedAt && {
        checkedAt: checkedAt.toISOString(),
        differences: { periods, allowances, reservations },
      },
    };
    return {
      startsAt: stored.startsAt.toISOString(),
      endsAt: stored.endsAt.toISOString(),
      ...facts,
      alertPercent: alertPercentOf(facts),
      pauseReason,
      integrity: budgetIntegrityOf(facts),
    };
  });

/**
 * The budget for an administrator, without any person, request or answer. Amounts that cannot be
 * right are found here as well, before the next check. Then this checks at once, which pauses.
 */
export const readBudget = async (app: Pool, adminId: Uuid): Promise<BudgetStatus> => {
  const budget = await readStoredBudget(app, adminId);
  if (budget.integrity === 'consistent' || budget.pauseReason !== null) return budget;
  await reconcile(app);
  return readStoredBudget(app, adminId);
};

export const listHeld = (app: Pool, adminId: Uuid): Promise<HeldReservation[]> =>
  asAccount(app, adminId, async (client) => {
    await requireAdmin(client, adminId);
    const { rows } = await client.query<{ id: Uuid; credits: SimulatedCredits; heldSince: Date }>(
      'SELECT id, credits, held_since AS "heldSince" FROM held_reservations()',
    );
    return rows.map(({ heldSince, ...held }) => ({ ...held, heldSince: heldSince.toISOString() }));
  });

export const listInvites = (app: Pool, adminId: Uuid): Promise<InviteSummary[]> =>
  asAccount(app, adminId, async (client) => {
    await requireAdmin(client, adminId);
    const { rows } = await client.query<{
      id: Uuid;
      credits: SimulatedCredits;
      createdAt: Date;
      expiresAt: Date;
      state: InviteState;
      accessEndsAt: Date | null;
    }>(
      `SELECT id, credits, created_at AS "createdAt", expires_at AS "expiresAt", state,
         access_ends_at AS "accessEndsAt" FROM list_invites()`,
    );
    return rows.map(({ createdAt, expiresAt, accessEndsAt, ...invite }) => ({
      ...invite,
      createdAt: createdAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      accessEndsAt: accessEndsAt?.toISOString() ?? null,
    }));
  });

/**
 * Makes an unused invite useless, or ends the access and the sessions of the person who used it.
 * After that, no task of this person can start. The caller stops the unfinished ones.
 */
export const revokeInvite = (app: Pool, adminId: Uuid, inviteId: Uuid): Promise<void> =>
  asAccount(app, adminId, async (client) => {
    const { rows } = await client.query<{ outcome: RevokeOutcome }>(
      'SELECT revoke_invite($1) AS outcome',
      [inviteId],
    );
    const { outcome } = single(rows);
    if (outcome !== 'done') throw new StorageError(outcome);
  });

type RevokeOutcome = 'done' | 'not_found' | 'not_an_admin' | 'last_administrator';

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
