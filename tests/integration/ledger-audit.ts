import { createPool, type Pool } from '../../packages/storage/src/index.ts';

/**
 * Recomputes the simulated ledger from its entries alone (P2-04). It shares no code with the
 * product and knows only the tables, so a mistake in the product cannot hide itself here.
 */
export interface Audit {
  /** What does not add up. Empty if everything does. */
  readonly problems: readonly string[];
  /** The credits of each person as the entries give them. */
  readonly people: ReadonlyMap<
    string,
    { readonly granted: number; readonly reserved: number; readonly settled: number }
  >;
}

interface Row {
  readonly problem: string;
}

const CHECKS: readonly (readonly [name: string, sql: string])[] = [
  [
    'a balance differs from the sum of its entries',
    `SELECT a.owner_id::text AS problem FROM allowances a
     LEFT JOIN ledger_entries e ON e.owner_id = a.owner_id
     GROUP BY a.owner_id, a.granted, a.reserved, a.settled
     HAVING a.granted <> coalesce(sum(e.amount) FILTER (WHERE e.type = 'grant'), 0)
       OR a.settled <> coalesce(sum(e.amount) FILTER (WHERE e.type = 'settle'), 0)
       OR a.reserved <> coalesce(sum(CASE e.type WHEN 'reserve' THEN e.amount
         WHEN 'grant' THEN 0 ELSE -e.amount END), 0)`,
  ],
  [
    'the period differs from the sum of the entries of everybody',
    `SELECT p.id::text AS problem FROM budget_periods p, (
       SELECT coalesce(sum(amount) FILTER (WHERE type = 'settle'), 0) AS settled,
         coalesce(sum(CASE type WHEN 'reserve' THEN amount
           WHEN 'grant' THEN 0 ELSE -amount END), 0) AS reserved
       FROM ledger_entries) e
     WHERE (p.reserved, p.settled) IS DISTINCT FROM (e.reserved, e.settled)`,
  ],
  [
    'a reservation and its entries tell different stories',
    `SELECT r.id::text || ' ' || r.status AS problem FROM reservations r
     LEFT JOIN ledger_entries e ON e.reservation_id = r.id
     GROUP BY r.id
     HAVING count(*) FILTER (WHERE e.type = 'reserve' AND e.amount = r.amount) <> 1
       OR count(*) FILTER (WHERE e.type = 'reserve') <> 1
       OR count(*) FILTER (WHERE e.type = 'settle') <> (r.status = 'settled')::int
       OR count(*) FILTER (WHERE e.type = 'release') > 1
       OR coalesce(sum(e.amount) FILTER (WHERE e.type = 'settle'), 0)
         <> coalesce(r.settled_amount, 0)
       OR coalesce(sum(e.amount) FILTER (WHERE e.type IN ('settle', 'release')), 0)
         <> CASE WHEN r.status IN ('settled', 'released') THEN r.amount ELSE 0 END`,
  ],
  [
    'a person had less than nothing at some moment',
    `SELECT owner_id::text AS problem FROM (
       SELECT owner_id, sum(CASE type WHEN 'grant' THEN amount WHEN 'reserve' THEN -amount
         WHEN 'release' THEN amount ELSE 0 END) OVER (PARTITION BY owner_id ORDER BY position)
         AS available
       FROM ledger_entries) moments
     WHERE available < 0 GROUP BY owner_id`,
  ],
  [
    'the limit of the period was exceeded at some moment',
    `SELECT max(taken)::text AS problem FROM (
       SELECT sum(CASE type WHEN 'reserve' THEN amount WHEN 'release' THEN -amount ELSE 0 END)
         OVER (ORDER BY position) AS taken
       FROM ledger_entries) moments
     HAVING max(taken) > (SELECT sum(limit_credits) FROM budget_periods)`,
  ],
  [
    'a run has no reservation, or a request has two runs',
    `SELECT runs.id::text AS problem FROM runs
     LEFT JOIN reservations ON reservations.run_id = runs.id WHERE reservations.id IS NULL
     UNION ALL
     SELECT client_request_id::text FROM runs
     GROUP BY owner_id, client_request_id HAVING count(*) > 1`,
  ],
  [
    'a finished run does not say what became of its credits',
    `SELECT runs.id::text || ' ' || runs.status || ' ' || reservations.status AS problem
     FROM runs JOIN reservations ON reservations.run_id = runs.id
     WHERE finished_at IS NOT NULL AND (reservations.status = 'active'
       OR (runs.status = 'completed' AND reservations.status = 'unresolved')
       OR (runs.status = 'failed' AND reservations.status = 'unresolved'
         AND runs.error_code <> 'UNKNOWN_USAGE'))`,
  ],
  [
    'the events of a run have a gap, or an end that is missing, doubled or not the last',
    `SELECT runs.id::text AS problem FROM runs LEFT JOIN (
       SELECT run_id, seq, event->>'kind' IN
         ('run.completed', 'run.failed', 'run.cancelled') AS is_end FROM run_events
     ) e ON e.run_id = runs.id
     GROUP BY runs.id
     HAVING count(*) FILTER (WHERE e.is_end) <> (runs.finished_at IS NOT NULL)::int
       -- The deleted text of a finished temporary run leaves gaps, and only there (ADR-020).
       OR (coalesce(max(e.seq), 0) <> count(e.seq) AND NOT (runs.is_temporary
         AND runs.finished_at IS NOT NULL AND runs.content_deleted_at IS NOT NULL))
       OR max(e.seq) FILTER (WHERE e.is_end) <> max(e.seq)`,
  ],
];

export const auditLedger = async (owner: Pick<Pool, 'query'>): Promise<Audit> => {
  const problems: string[] = [];
  for (const [name, sql] of CHECKS) {
    const { rows } = await owner.query<Row>(sql);
    for (const { problem } of rows) problems.push(`${name}: ${problem}`);
  }
  const { rows } = await owner.query<{
    id: string;
    granted: number;
    reserved: number;
    settled: number;
  }>(
    `SELECT owner_id AS id,
       coalesce(sum(amount) FILTER (WHERE type = 'grant'), 0)::int AS granted,
       coalesce(sum(CASE type WHEN 'reserve' THEN amount
         WHEN 'grant' THEN 0 ELSE -amount END), 0)::int AS reserved,
       coalesce(sum(amount) FILTER (WHERE type = 'settle'), 0)::int AS settled
     FROM ledger_entries GROUP BY owner_id`,
  );
  return {
    problems,
    people: new Map(rows.map(({ id, ...credits }) => [id, credits])),
  };
};

/** With the rights of the owner, so that row security hides nothing from the audit. */
export const openAsOwner = (ownerUrl: string): Pool =>
  createPool({ url: ownerUrl, maxConnections: 2 });
