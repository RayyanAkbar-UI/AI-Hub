import { isLoopbackHost } from '@ai-hub/config';
import type { PauseReason, Uuid } from '@ai-hub/contracts';
import pg from 'pg';

export type Client = pg.PoolClient;
export type Pool = pg.Pool;

/** Names a refusal without any value from the request, so that it is safe to log. */
export type StorageRefusal =
  | 'not_found'
  | 'epoch_replaced'
  | 'same_key_other_content'
  /** The request ID belongs to a run of another request, or of the other kind of chat. */
  | 'request_changed'
  | 'estimate_mismatch'
  | 'estimate_expired'
  | 'paused'
  | 'person_limit'
  | 'period_limit'
  | 'invite_refused'
  | 'not_an_admin'
  /** The access of the person is over, so nothing starts and nothing is added. */
  | 'access_ended'
  /** Nobody could manage the test without this one. */
  | 'last_administrator'
  /** The person has as many unfinished tasks as allowed. */
  | 'open_runs'
  /** The pause stays, because the amounts still do not fit together. */
  | 'ledger_mismatch'
  /** More than what is held for the task. */
  | 'above_reservation'
  | 'unfinished_runs'
  | 'result_conflict'
  /** No memory consent, or it was changed after the person acted. */
  | 'memory_refused'
  /** The project, an attached file or the instructions do not exist, or not for this person. */
  | 'unknown_context'
  /** A new item with the ID of a deleted one. */
  | 'id_refused'
  | 'store_full'
  /** The person has sent as much feedback as allowed. */
  | 'feedback_full'
  /** The text of a temporary run is deleted. */
  | 'content_deleted'
  /** The run has not ended, or its text stays. */
  | 'content_kept';

export class StorageError extends Error {
  readonly refusal: StorageRefusal;

  constructor(refusal: StorageRefusal) {
    super(refusal);
    this.name = 'StorageError';
    this.refusal = refusal;
  }
}

/** The driver gives BIGINT as text, because not every one fits a JavaScript number. */
const parseInt8 = (text: string): number => {
  const value = Number(text);
  if (!Number.isSafeInteger(value)) throw new RangeError('A stored number is too large');
  return value;
};

const types: pg.CustomTypesConfig = {
  getTypeParser: ((
    oid: Parameters<typeof pg.types.getTypeParser>[0],
    format?: 'text' | 'binary',
  ) =>
    oid === pg.types.builtins.INT8 && format !== 'binary'
      ? parseInt8
      : (pg.types.getTypeParser(oid, format) as unknown)) as typeof pg.types.getTypeParser,
};

export interface PoolOptions {
  readonly url: string;
  readonly maxConnections?: number;
  /** Better Auth names its tables without a schema. */
  readonly searchPath?: 'auth,public' | 'public';
}

/** Refuses a database on another computer, and every setting that the address could add. */
export const createPool = ({
  url,
  maxConnections = 10,
  searchPath = 'public',
}: PoolOptions): Pool => {
  const parsed = URL.parse(url);
  if (
    !parsed ||
    !/^postgres(?:ql)?:$/.test(parsed.protocol) ||
    !isLoopbackHost(parsed.hostname) ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    // The address holds a password, so the message must not repeat it.
    throw new Error('The database address must be postgres://role:password@127.0.0.1:port/name');
  }
  const pool = new pg.Pool({
    host: parsed.hostname.replace(/^\[|\]$/g, ''),
    port: Number(parsed.port || 5432),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: decodeURIComponent(parsed.pathname.slice(1)),
    // Without this, PGSSLMODE and similar variables of the computer would decide.
    ssl: false,
    max: maxConnections,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
    idle_in_transaction_session_timeout: 15_000,
    options: `-c search_path=${searchPath}`,
    types,
  });
  // A connection can break at any time, and Node ends the process if nobody listens. The pool
  // listens only to idle ones, so each connection also gets a listener for as long as it lives. A
  // query that was waiting fails by itself, and the pool replaces a broken connection.
  pool.on('error', () => undefined);
  pool.on('connect', (client) => {
    client.on('error', () => undefined);
  });
  return pool;
};

export const inTransaction = async <T>(
  pool: Pool,
  work: (client: Client) => Promise<T>,
): Promise<T> => {
  const client = await pool.connect();
  let broken: Error | undefined;
  // Remembers that the connection broke, also between two queries.
  const onError = (error: Error): void => {
    broken = error;
  };
  client.on('error', onError);
  try {
    await client.query('BEGIN');
    const result = await work(client);
    const { command } = await client.query('COMMIT');
    // PostgreSQL answers ROLLBACK if an error inside `work` was caught and ignored.
    if (command !== 'COMMIT') throw new Error('The transaction was not stored');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      broken = rollbackError instanceof Error ? rollbackError : new Error('Rollback failed');
    });
    throw error;
  } finally {
    client.off('error', onError);
    // A connection whose state is unknown must not serve the next person.
    client.release(broken);
  }
};

/** Row security compares every row with this person until the transaction ends. */
export const actAs = async (client: Client, accountId: Uuid): Promise<void> => {
  await client.query("SELECT set_config('app.account_id', $1, true)", [accountId]);
};

export const asAccount = <T>(
  pool: Pool,
  accountId: Uuid,
  work: (client: Client) => Promise<T>,
): Promise<T> =>
  inTransaction(pool, async (client) => {
    await actAs(client, accountId);
    return work(client);
  });

/** Of a row of `accounts`. An administrator has no end. */
export const HAS_ACCESS =
  "(status = 'active' AND coalesce(access_ends_at > clock_timestamp(), true))";

/**
 * Whoever starts or adds something asks this in the same transaction, while it holds a lock on the
 * account. A statement of its own, because the time may have passed while the caller waited.
 */
export const requireAccess = async (client: Client, accountId: Uuid): Promise<void> => {
  const { rowCount } = await client.query(`SELECT FROM accounts WHERE id = $1 AND ${HAS_ACCESS}`, [
    accountId,
  ]);
  if (rowCount !== 1) throw new StorageError('access_ended');
};

/**
 * Runs the changes of one person after the other, and refuses a page of an earlier account. The
 * lock lets the events of runs pass, which only refer to the account. Whoever adds something asks
 * `requireAccess` after this.
 */
export const lockForChange = async (
  client: Client,
  { ownerId, epoch }: { readonly ownerId: Uuid; readonly epoch: Uuid },
): Promise<void> => {
  const { rows } = await client.query<{ epoch: Uuid }>(
    "SELECT epoch FROM accounts WHERE id = $1 AND status = 'active' FOR NO KEY UPDATE",
    [ownerId],
  );
  if (rows[0]?.epoch !== epoch) throw new StorageError('epoch_replaced');
};

/** The one who asks, in this transaction. An administrator whose access was revoked is none. */
export const requireAdmin = async (client: Client, accountId: Uuid): Promise<void> => {
  const { rowCount } = await client.query(
    'SELECT FROM accounts WHERE id = $1 AND is_administrator()',
    [accountId],
  );
  if (rowCount !== 1) throw new StorageError('not_an_admin');
};

/** Refuses new runs from now on. False if they were refused already, and then the first reason stays. */
export const pauseFor = async (client: Client, reason: PauseReason): Promise<boolean> => {
  const { rowCount } = await client.query(
    'UPDATE service_state SET pause_reason = $1, changed_at = now() WHERE pause_reason IS NULL',
    [reason],
  );
  return rowCount === 1;
};

/** For statements that always give one row. */
export const single = <T>(rows: readonly T[]): T => {
  const [row] = rows;
  if (row === undefined) throw new StorageError('not_found');
  return row;
};
