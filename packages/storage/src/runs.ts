import {
  alertPercentOf,
  BETA_LIMITS,
  simulatedCredits,
  type ErrorCode,
  type Job,
  type JobStatus,
  type RunEvent,
  type SimulatedCredits,
  type TaskType,
  type Uuid,
} from '@ai-hub/contracts';
import {
  availableCredits,
  closeReservation,
  entryKey,
  refuseReservation,
  type CreditAccount,
  type LedgerEntryType,
  type Reservation,
  type UsageOutcome,
} from '@ai-hub/ledger';
import { requireContext, type ContextNeed } from './context.ts';
import {
  actAs,
  asAccount,
  HAS_ACCESS,
  pauseFor,
  requireAdmin,
  requireAccess,
  single,
  StorageError,
  type Client,
  type Pool,
} from './database.ts';

export interface StoredRun {
  readonly id: Uuid;
  readonly epoch: Uuid;
  readonly estimateId: Uuid;
  readonly reservationId: Uuid;
  readonly taskType: TaskType;
  readonly timeoutSeconds: number;
  /** `queued` means that no work has begun. */
  readonly status: JobStatus;
  readonly errorCode: ErrorCode | null;
  readonly resultRefs: Job['resultRefs'];
  readonly cancelRequested: boolean;
  /** A note or file that this run was given is deleted, so nothing it says is stored any more. */
  readonly isContextRevoked: boolean;
  /** The run of a temporary chat, whose text does not stay. */
  readonly isTemporary: boolean;
  readonly contentDeletedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly finishedAt: Date | null;
}

const RUN = `SELECT runs.id, runs.epoch, estimate_id AS "estimateId",
  reservations.id AS "reservationId", task_type AS "taskType",
  timeout_seconds AS "timeoutSeconds", runs.status,
  error_code AS "errorCode", result_refs AS "resultRefs", cancel_requested AS "cancelRequested",
  context_revoked AS "isContextRevoked", is_temporary AS "isTemporary",
  content_deleted_at AS "contentDeletedAt",
  runs.created_at AS "createdAt", runs.updated_at AS "updatedAt", finished_at AS "finishedAt"
  FROM runs JOIN reservations ON reservations.run_id = runs.id`;

const readRun = async (client: Client, ownerId: Uuid, runId: Uuid): Promise<StoredRun> => {
  const { rows } = await client.query<StoredRun>(
    `${RUN} WHERE runs.owner_id = $1 AND runs.id = $2`,
    [ownerId, runId],
  );
  return single(rows);
};

export const findRun = (app: Pool, ownerId: Uuid, runId: Uuid): Promise<StoredRun> =>
  asAccount(app, ownerId, (client) => readRun(client, ownerId, runId));

/**
 * What stays of a temporary run: that it happened, with which models, how it ended and what it cost.
 * Everything else can hold something of the conversation, so a new kind of event does not stay
 * unless it is added here.
 */
export const KEPT_EVENTS: readonly RunEvent['kind'][] = [
  'run.started',
  'answer.started',
  'answer.completed',
  'answer.failed',
  'usage.reported',
  'run.completed',
  'run.failed',
  'run.cancelled',
];

/**
 * All runs of a person with their events, which hold the answers. Those of temporary runs hold no
 * text, also before it is deleted. Their numbers keep the gaps.
 */
export const listRuns = (
  app: Pool,
  ownerId: Uuid,
): Promise<{ readonly run: StoredRun; readonly events: readonly RunEvent[] }[]> =>
  asAccount(app, ownerId, async (client) => {
    // One statement, so that a run and its events are from the same moment.
    const { rows } = await client.query<StoredRun & { events: RunEvent[] }>(
      `SELECT found.*, (
         SELECT coalesce(jsonb_agg(event ORDER BY seq), '[]') FROM run_events
         WHERE owner_id = $1 AND run_id = found.id
           AND (NOT found."isTemporary" OR event->>'kind' = ANY ($2::text[]))
       ) AS events
       FROM (${RUN} WHERE runs.owner_id = $1) AS found ORDER BY "createdAt", id`,
      [ownerId, KEPT_EVENTS],
    );
    return rows.map(({ events, ...run }) => ({ run, events }));
  });

/** The epoch the client knows must be the one of the account. A shared lock keeps it so. */
const requireEpoch = async (client: Client, ownerId: Uuid, epoch: Uuid): Promise<void> => {
  const { rows } = await client.query<{ epoch: Uuid }>(
    "SELECT epoch FROM accounts WHERE id = $1 AND status = 'active' FOR SHARE",
    [ownerId],
  );
  if (rows[0]?.epoch !== epoch) throw new StorageError('epoch_replaced');
};

export interface NewEstimate {
  readonly id: Uuid;
  readonly ownerId: Uuid;
  readonly epoch: Uuid;
  readonly payloadHash: string;
  readonly worstCase: SimulatedCredits;
  readonly priceVersion: string;
  /** The run is stopped after this time. */
  readonly timeoutSeconds: number;
  readonly lifetimeSeconds: number;
  /** Set if the task uses the project of the person. */
  readonly context?: ContextNeed | undefined;
}

export const saveEstimate = (app: Pool, estimate: NewEstimate): Promise<Date> =>
  asAccount(app, estimate.ownerId, async (client) => {
    await requireEpoch(client, estimate.ownerId, estimate.epoch);
    await requireAccess(client, estimate.ownerId);
    if (estimate.context) await requireContext(client, estimate.ownerId, estimate.context);
    // Most estimates are only looked at. A run keeps the ID, not the row.
    await client.query('DELETE FROM estimates WHERE owner_id = $1 AND expires_at < now()', [
      estimate.ownerId,
    ]);
    const { rows } = await client.query<{ expires_at: Date }>(
      `INSERT INTO estimates
         (id, owner_id, epoch, payload_hash, worst_case, price_version, timeout_seconds,
          expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(secs => $8)) RETURNING expires_at`,
      [
        estimate.id,
        estimate.ownerId,
        estimate.epoch,
        estimate.payloadHash,
        estimate.worstCase,
        estimate.priceVersion,
        estimate.timeoutSeconds,
        estimate.lifetimeSeconds,
      ],
    );
    return single(rows).expires_at;
  });

const readAllowance = async (client: Client, ownerId: Uuid, lock = ''): Promise<CreditAccount> => {
  const { rows } = await client.query<CreditAccount>(
    `SELECT granted AS "limit", reserved, settled FROM allowances WHERE owner_id = $1 ${lock}`,
    [ownerId],
  );
  return single(rows);
};

const addEntry = (
  client: Client,
  ownerId: Uuid,
  type: Exclude<LedgerEntryType, 'grant'>,
  reservationId: Uuid,
  amount: SimulatedCredits,
): Promise<unknown> =>
  client.query(
    `INSERT INTO ledger_entries (owner_id, type, amount, reservation_id, idempotency_key)
     VALUES ($1, $2, $3, $4, $5)`,
    [ownerId, type, amount, reservationId, entryKey[type](reservationId)],
  );

export interface NewRun {
  readonly id: Uuid;
  readonly reservationId: Uuid;
  readonly ownerId: Uuid;
  readonly epoch: Uuid;
  readonly clientRequestId: Uuid;
  readonly payloadHash: string;
  readonly estimateId: Uuid;
  readonly taskType: TaskType;
  readonly isTemporary?: boolean;
  /** Checked again, because the consent or the files may have changed since the estimate. */
  readonly context?: ContextNeed | undefined;
  /** Why the task may not begin any more. Thrown unless this request has created a run before. */
  readonly refusal?: Error | undefined;
}

/**
 * Gives the ID to one kind of chat, once. Whoever comes second with the other kind waits here until
 * the first one is stored, and is then refused.
 */
const claimRequestId = async (
  client: Client,
  ownerId: Uuid,
  clientRequestId: Uuid,
  isTemporary: boolean,
): Promise<void> => {
  await client.query(
    `INSERT INTO request_ids (owner_id, client_request_id, is_temporary)
     VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [ownerId, clientRequestId, isTemporary],
  );
  // The run remembers the kind for ever, also after the row above is forgotten.
  const { rows } = await client.query<{ is_temporary: boolean }>(
    `SELECT is_temporary FROM request_ids WHERE owner_id = $1 AND client_request_id = $2
     UNION ALL
     SELECT is_temporary FROM runs WHERE owner_id = $1 AND client_request_id = $2`,
    [ownerId, clientRequestId],
  );
  if (rows.some((row) => row.is_temporary !== isTemporary)) {
    throw new StorageError('request_changed');
  }
};

/** Before a page stores a question. The same kind again changes nothing. */
export const reserveRequestId = (
  app: Pool,
  request: {
    readonly ownerId: Uuid;
    readonly epoch: Uuid;
    readonly clientRequestId: Uuid;
    readonly isTemporary: boolean;
  },
): Promise<void> =>
  asAccount(app, request.ownerId, async (client) => {
    await requireEpoch(client, request.ownerId, request.epoch);
    await requireAccess(client, request.ownerId);
    await claimRequestId(client, request.ownerId, request.clientRequestId, request.isTemporary);
  });

/** Forgets reserved IDs of everybody after this time. A task that used one still knows its kind. */
export const forgetRequestIds = async (app: Pool, ageSeconds: number): Promise<void> => {
  await app.query('SELECT forget_request_ids($1)', [ageSeconds]);
};

/**
 * Creates a run and reserves its worst case, or returns the run that the same request created
 * before. The caller may start work only after this has been stored.
 *
 * Every function that changes a balance locks in the same order: period, person, reservation.
 * That way two of them can wait for each other, but never in a circle.
 */
export const reserveRun = (
  app: Pool,
  run: NewRun,
): Promise<{
  readonly run: StoredRun;
  readonly isNew: boolean;
  /** Warnings about the period that this reservation was the first to reach. */
  readonly alerts: readonly number[];
}> =>
  asAccount(app, run.ownerId, async (client) => {
    const { ownerId } = run;
    const { rows: periods } = await client.query<CreditAccount & { id: Uuid }>(
      `SELECT id, limit_credits AS "limit", reserved, settled FROM budget_periods
       WHERE starts_at <= now() AND ends_at > now() ORDER BY starts_at LIMIT 1 FOR UPDATE`,
    );
    const person = await readAllowance(client, ownerId, 'FOR UPDATE');
    await requireEpoch(client, ownerId, run.epoch);

    const { rows: earlier } = await client.query<{ id: Uuid; is_other: boolean }>(
      // Without its text, a run no longer knows its question, but still that it was temporary. A
      // normal request that got it would put its question where the person did not want one.
      `SELECT id, is_temporary <> $4
         OR (content_deleted_at IS NULL AND payload_hash <> $3) AS is_other
       FROM runs WHERE owner_id = $1 AND client_request_id = $2`,
      [ownerId, run.clientRequestId, run.payloadHash, run.isTemporary ?? false],
    );
    if (earlier[0]) {
      if (earlier[0].is_other) {
        throw new StorageError('request_changed');
      }
      return {
        run: await readRun(client, ownerId, earlier[0].id),
        isNew: false,
        alerts: [],
      };
    }
    await requireAccess(client, ownerId);
    await claimRequestId(client, ownerId, run.clientRequestId, run.isTemporary ?? false);
    if (run.refusal) throw run.refusal;
    if (run.context) await requireContext(client, ownerId, run.context);

    const { rows: estimates } = await client.query<{
      worst_case: SimulatedCredits;
      timeout_seconds: number;
      is_expired: boolean;
      is_same: boolean;
    }>(
      // clock_timestamp(), because this transaction may have waited for the locks above.
      `SELECT worst_case, timeout_seconds, expires_at <= clock_timestamp() AS is_expired,
         payload_hash = $4 AS is_same
       FROM estimates WHERE id = $1 AND owner_id = $2 AND epoch = $3`,
      [run.estimateId, ownerId, run.epoch, run.payloadHash],
    );
    const [estimate] = estimates;
    if (!estimate) throw new StorageError('estimate_mismatch');
    // First, because an expired estimate has forgotten what it was for.
    if (estimate.is_expired) throw new StorageError('estimate_expired');
    if (!estimate.is_same) throw new StorageError('estimate_mismatch');

    const [period] = periods;
    // The shared lock makes a pause wait for this reservation, or this one for the pause.
    const { rows: states } = await client.query<{ is_paused: boolean }>(
      'SELECT pause_reason IS NOT NULL AS is_paused FROM service_state FOR SHARE',
    );
    const isPaused = single(states).is_paused;
    // Again, because this was the last lock that it may have waited for.
    await requireAccess(client, ownerId);
    if (!period) throw new StorageError(isPaused ? 'paused' : 'period_limit');
    const amount = estimate.worst_case;
    // The lock on the allowance lets only one start of this person count at a time.
    const { rows: unfinished } = await client.query<{ count: number }>(
      'SELECT count(*) AS count FROM runs WHERE owner_id = $1 AND finished_at IS NULL',
      [ownerId],
    );
    const openRuns = single(unfinished).count;
    const maxOpenRuns = BETA_LIMITS.openRunsPerPerson;
    const refusal = refuseReservation({ isPaused, openRuns, maxOpenRuns, period, person, amount });
    if (refusal) throw new StorageError(refusal);

    await client.query('UPDATE budget_periods SET reserved = reserved + $2 WHERE id = $1', [
      period.id,
      amount,
    ]);
    await client.query('UPDATE allowances SET reserved = reserved + $2 WHERE owner_id = $1', [
      ownerId,
      amount,
    ]);
    await client.query(
      `INSERT INTO runs
         (id, owner_id, client_request_id, payload_hash, estimate_id, epoch, task_type,
          timeout_seconds, is_temporary)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        run.id,
        ownerId,
        run.clientRequestId,
        run.payloadHash,
        run.estimateId,
        run.epoch,
        run.taskType,
        estimate.timeout_seconds,
        run.isTemporary ?? false,
      ],
    );
    await client.query(
      `INSERT INTO reservations (id, owner_id, period_id, run_id, amount)
       VALUES ($1, $2, $3, $4, $5)`,
      [run.reservationId, ownerId, period.id, run.id, amount],
    );
    await addEntry(client, ownerId, 'reserve', run.reservationId, amount);
    const reached = alertPercentOf({
      ...period,
      reserved: simulatedCredits(period.reserved + amount),
    });
    // The lock on the period lets nobody else record the same warning in the same moment.
    const { rows: alerts } = await client.query<{ percent: number }>(
      `INSERT INTO budget_alerts (period_id, percent)
       SELECT $1, percent FROM unnest($2::int[]) AS percent
       ON CONFLICT DO NOTHING RETURNING percent`,
      [period.id, BETA_LIMITS.alertPercents.filter((percent) => percent <= reached)],
    );
    return {
      run: await readRun(client, ownerId, run.id),
      isNew: true,
      alerts: alerts.map(({ percent }) => percent),
    };
  });

/**
 * Notes that work is about to start. False if the run has ended or was started before, or if the
 * access of the person has ended. Then the caller must not start it.
 */
export const markDispatched = (app: Pool, ownerId: Uuid, runId: Uuid): Promise<boolean> =>
  asAccount(app, ownerId, async (client) => {
    const { rowCount } = await client.query(
      `UPDATE runs SET status = 'running', dispatched_at = now(), updated_at = now()
       WHERE owner_id = $1 AND id = $2 AND status = 'queued' AND NOT cancel_requested
         AND EXISTS (SELECT FROM accounts WHERE id = $1 AND ${HAS_ACCESS})`,
      [ownerId, runId],
    );
    return rowCount === 1;
  });

/**
 * Takes a run that nobody has started, so that `markDispatched` refuses it from now on. False if the
 * work has begun or the run has ended. The lock on the run decides which of the two came first.
 */
export const claimUnstarted = (app: Pool, ownerId: Uuid, runId: Uuid): Promise<boolean> =>
  asAccount(app, ownerId, async (client) => {
    const { rowCount } = await client.query(
      `UPDATE runs SET cancel_requested = true, updated_at = now()
       WHERE owner_id = $1 AND id = $2 AND status = 'queued' AND dispatched_at IS NULL
         AND finished_at IS NULL`,
      [ownerId, runId],
    );
    return rowCount === 1;
  });

/** Has no effect on a finished run. */
export const setRunStatus = (
  app: Pool,
  ownerId: Uuid,
  runId: Uuid,
  status: 'running' | 'waiting_approval',
): Promise<void> =>
  asAccount(app, ownerId, async (client) => {
    await client.query(
      `UPDATE runs SET status = $3, updated_at = now()
       WHERE owner_id = $1 AND id = $2 AND finished_at IS NULL AND dispatched_at IS NOT NULL`,
      [ownerId, runId, status],
    );
  });

/** Idempotent. Says that the person wants to stop, and returns the run as it is now. */
export const requestCancel = (app: Pool, ownerId: Uuid, runId: Uuid): Promise<StoredRun> =>
  asAccount(app, ownerId, async (client) => {
    await client.query(
      `UPDATE runs SET cancel_requested = true, updated_at = now()
       WHERE owner_id = $1 AND id = $2 AND finished_at IS NULL AND NOT cancel_requested`,
      [ownerId, runId],
    );
    return readRun(client, ownerId, runId);
  });

/** Locks period, person and reservation, in this order. */
const lockReservation = async (
  client: Client,
  ownerId: Uuid,
  runId: Uuid,
): Promise<Reservation & { readonly periodId: Uuid }> => {
  await client.query(
    `SELECT FROM budget_periods WHERE id =
       (SELECT period_id FROM reservations WHERE owner_id = $1 AND run_id = $2) FOR UPDATE`,
    [ownerId, runId],
  );
  await client.query('SELECT FROM allowances WHERE owner_id = $1 FOR UPDATE', [ownerId]);
  const { rows } = await client.query<Reservation & { periodId: Uuid }>(
    `SELECT id, period_id AS "periodId", amount, status, settled_amount AS "settledAmount"
     FROM reservations WHERE owner_id = $1 AND run_id = $2 FOR UPDATE`,
    [ownerId, runId],
  );
  return single(rows);
};

export type Booking = ReturnType<typeof closeReservation>['kind'];

/** Runs under the locks of `lockReservation`. */
const book = async (
  client: Client,
  ownerId: Uuid,
  reservation: Reservation & { readonly periodId: Uuid },
  usage: UsageOutcome,
): Promise<Booking> => {
  const closing = closeReservation(reservation, usage);
  if (closing.kind === 'hold' || closing.kind === 'overrun') {
    await client.query(
      "UPDATE reservations SET status = 'unresolved', updated_at = now() WHERE id = $1",
      [reservation.id],
    );
  }
  if (closing.kind === 'overrun') {
    await pauseFor(client, 'charge_above_reservation');
    await client.query(
      `INSERT INTO audit_events (actor_id, action, resource_id)
       VALUES ($1, 'charge.above_reservation', $2)`,
      [ownerId, reservation.id],
    );
  }
  if (closing.kind !== 'close') return closing.kind;

  const { settled, released } = closing;
  const change = 'SET reserved = reserved - $2, settled = settled + $3';
  await client.query(`UPDATE budget_periods ${change} WHERE id = $1`, [
    reservation.periodId,
    reservation.amount,
    settled,
  ]);
  await client.query(`UPDATE allowances ${change} WHERE owner_id = $1`, [
    ownerId,
    reservation.amount,
    settled,
  ]);
  const isCharged = usage.kind === 'confirmed';
  await client.query(
    `UPDATE reservations SET status = $2, settled_amount = $3, updated_at = now() WHERE id = $1`,
    [reservation.id, isCharged ? 'settled' : 'released', isCharged ? settled : null],
  );
  if (isCharged) await addEntry(client, ownerId, 'settle', reservation.id, settled);
  if (released > 0) await addEntry(client, ownerId, 'release', reservation.id, released);
  return 'close';
};

const stopped = (runId: Uuid): Omit<RunResult, 'usage'> => ({
  status: 'cancelled',
  events: [
    {
      runId,
      seq: 1,
      timestamp: new Date().toISOString(),
      kind: 'run.cancelled',
      payload: { reason: 'user' },
    },
  ],
});

interface StopRecord {
  readonly context_revoked: boolean;
  readonly cancel_requested: boolean;
  readonly pause_expired: boolean;
}

/**
 * A stop by the person and the end of a pause can come at the same time, and the caller can hear of
 * them in the wrong order. The one that was stored first is the reason.
 */
const withStoredReason = (event: RunEvent, stop: StopRecord): RunEvent =>
  event.kind === 'run.cancelled' && stop.cancel_requested
    ? { ...event, payload: { ...event.payload, reason: stop.pause_expired ? 'timeout' : 'user' } }
    : event;

export interface RunResult {
  readonly status: 'completed' | 'failed' | 'cancelled';
  readonly usage: UsageOutcome;
  readonly errorCode?: ErrorCode;
  readonly resultRefs?: Job['resultRefs'];
  /** The last events of the run, stored together with its result. They get their numbers here. */
  readonly events: readonly RunEvent[];
}

/**
 * Stores how a run ended, once. Whoever comes second, for example a stop during the completion,
 * changes nothing and gets the first result. A charge above the reservation turns the run into
 * a failed one, so the caller gives the events for that case as well.
 *
 * A run whose note or file was deleted before this never counts as completed, whatever the caller
 * knew. It ends as stopped, and the answers that were complete are charged. The lock on the run
 * decides which came first.
 */
export const finishRun = (
  app: Pool,
  ownerId: Uuid,
  runId: Uuid,
  result: RunResult,
  overrun: Omit<RunResult, 'usage'> = result,
): Promise<{
  readonly run: StoredRun;
  readonly isFirst: boolean;
  /** Also true for a repeat, whose first answer may have been lost. */
  readonly isAboveReservation: boolean;
}> =>
  asAccount(app, ownerId, async (client) => {
    const reservation = await lockReservation(client, ownerId, runId);
    const { rows } = await client.query<StopRecord & { finished_at: Date | null }>(
      `SELECT finished_at, context_revoked, cancel_requested, pause_expired
       FROM runs WHERE owner_id = $1 AND id = $2 FOR UPDATE`,
      [ownerId, runId],
    );
    const record = single(rows);
    const { finished_at: finishedAt, context_revoked: isRevoked } = record;
    if (finishedAt) {
      const { rowCount: overruns } = await client.query(
        `SELECT FROM audit_events
         WHERE actor_id = $1 AND action = 'charge.above_reservation' AND resource_id = $2`,
        [ownerId, reservation.id],
      );
      return {
        run: await readRun(client, ownerId, runId),
        isFirst: false,
        isAboveReservation: overruns !== 0,
      };
    }
    const booking = await book(client, ownerId, reservation, result.usage);
    const wanted = booking === 'overrun' ? overrun : result;
    const {
      status,
      errorCode,
      resultRefs = [],
      events,
    } = isRevoked && wanted.status === 'completed' ? stopped(runId) : wanted;
    await client.query(
      `UPDATE runs SET status = $3, error_code = $4, result_refs = $5, finished_at = now(), updated_at = now()
       WHERE owner_id = $1 AND id = $2`,
      [ownerId, runId, status, errorCode ?? null, JSON.stringify(resultRefs)],
    );
    const { rows: earlier } = await client.query<{ last: number }>(
      'SELECT coalesce(max(seq), 0) AS last FROM run_events WHERE run_id = $1',
      [runId],
    );
    let { last: seq } = single(earlier);
    for (const event of events) {
      seq += 1;
      await insertEvent(client, ownerId, { ...withStoredReason(event, record), seq });
    }
    // Last, because it may wait for a withdrawal of the consent. Without a consent it does nothing.
    await client.query('SELECT count_run($1)', [runId]);
    return {
      run: await readRun(client, ownerId, runId),
      isFirst: true,
      isAboveReservation: booking === 'overrun',
    };
  });

/**
 * Books what an administrator found out about a task whose credits are held. It counts as nothing
 * used if it is zero. The same amount again changes nothing.
 */
export const settleHeld = (
  app: Pool,
  adminId: Uuid,
  reservationId: Uuid,
  usedCredits: SimulatedCredits,
): Promise<void> =>
  asAccount(app, adminId, async (client) => {
    await requireAdmin(client, adminId);
    const { rows } = await client.query<{ ownerId: Uuid; runId: Uuid }>(
      'SELECT owner_id AS "ownerId", run_id AS "runId" FROM reservation_owner($1)',
      [reservationId],
    );
    const { ownerId, runId } = single(rows);
    // Row security lets only the person change their own balance.
    await actAs(client, ownerId);
    const reservation = await lockReservation(client, ownerId, runId);
    // The task still goes on and will say itself what it used.
    if (reservation.status === 'active') throw new StorageError('not_found');
    if (usedCredits > reservation.amount) throw new StorageError('above_reservation');
    const usage: UsageOutcome =
      usedCredits === 0 ? { kind: 'none' } : { kind: 'confirmed', credits: usedCredits };
    const booking = await book(client, ownerId, reservation, usage);
    if (booking === 'conflict') throw new StorageError('result_conflict');
    if (booking === 'repeated') return;
    await actAs(client, adminId);
    await client.query(
      `INSERT INTO audit_events (actor_id, action, resource_id)
       VALUES ($1, 'reservation.settled', $2)`,
      [adminId, reservationId],
    );
  });

/**
 * Books usage that became known after the run had ended without it. The same result again
 * changes nothing. Another one is refused, because entries are never changed.
 */
export const resolveUsage = (
  app: Pool,
  ownerId: Uuid,
  runId: Uuid,
  usage: Exclude<UsageOutcome, { kind: 'unknown' }>,
): Promise<Booking> =>
  asAccount(app, ownerId, async (client) => {
    const booking = await book(
      client,
      ownerId,
      await lockReservation(client, ownerId, runId),
      usage,
    );
    if (booking === 'conflict') throw new StorageError('result_conflict');
    return booking;
  });

const insertEvent = (client: Client, ownerId: Uuid, event: RunEvent): Promise<unknown> =>
  client.query('INSERT INTO run_events (run_id, seq, owner_id, event) VALUES ($1, $2, $3, $4)', [
    event.runId,
    event.seq,
    ownerId,
    JSON.stringify(event),
  ]);

/**
 * False if the run has ended, so that no event can follow the last one, or if something that the
 * run was given is deleted. The lock on the run puts this and a deletion in one order.
 */
export const appendEvent = (app: Pool, ownerId: Uuid, event: RunEvent): Promise<boolean> =>
  asAccount(app, ownerId, async (client) => {
    const { rowCount } = await client.query(
      `SELECT FROM runs WHERE owner_id = $1 AND id = $2 AND finished_at IS NULL
         AND NOT context_revoked FOR SHARE`,
      [ownerId, event.runId],
    );
    if (rowCount !== 1) return false;
    await insertEvent(client, ownerId, event);
    return true;
  });

export type DecidedEvent = Extract<RunEvent, { kind: 'tool.decided' }>;

/**
 * Stores what was decided about an action, once, and returns the decision that counts. That is
 * an earlier one if there is one, and `expired` if the time is over. Undefined if there is nothing
 * to decide: the run never asked, has ended or is being stopped.
 *
 * The lock on the run puts this and a stop in one order. Only after this has returned may the
 * caller confirm the decision or let the action happen. It locks nothing else, so it cannot wait
 * in a circle with a function that also locks a balance.
 *
 * Only the server itself wants `expired`. A person needs an access that has not ended.
 */
export const decideAction = (
  app: Pool,
  ownerId: Uuid,
  runId: Uuid,
  toolCallId: Uuid,
  wanted: DecidedEvent['payload']['outcome'],
): Promise<DecidedEvent | undefined> =>
  asAccount(app, ownerId, async (client) => {
    const { rows: runs } = await client.query<{ is_open: boolean }>(
      `SELECT finished_at IS NULL AND NOT cancel_requested AS is_open FROM runs
       WHERE owner_id = $1 AND id = $2 FOR UPDATE`,
      [ownerId, runId],
    );
    const { is_open: isOpen } = single(runs);
    // A new statement, so it sees what was stored while this one waited for the lock.
    const { rows } = await client.query<{ event: RunEvent; last: number; now: Date }>(
      `SELECT event, (SELECT max(seq) FROM run_events WHERE run_id = $2) AS last,
         clock_timestamp() AS now
       FROM run_events WHERE owner_id = $1 AND run_id = $2
         AND event->>'kind' IN ('tool.approval_required', 'tool.decided')
         AND event->'payload'->>'toolCallId' = $3`,
      [ownerId, runId, toolCallId],
    );
    for (const { event } of rows) if (event.kind === 'tool.decided') return event;
    if (wanted !== 'expired') await requireAccess(client, ownerId);
    const [asked] = rows;
    if (!isOpen || asked?.event.kind !== 'tool.approval_required') return undefined;
    const isLate = asked.now.getTime() >= Date.parse(asked.event.payload.expiresAt);
    const decided: DecidedEvent = {
      runId,
      seq: asked.last + 1,
      timestamp: asked.now.toISOString(),
      kind: 'tool.decided',
      payload: { toolCallId, outcome: isLate ? 'expired' : wanted },
    };
    await insertEvent(client, ownerId, decided);
    await client.query(
      "UPDATE runs SET status = 'running', updated_at = now() WHERE owner_id = $1 AND id = $2",
      [ownerId, runId],
    );
    return decided;
  });

type PausedEvent = Extract<RunEvent, { kind: 'run.paused' }>;
export type ResumedEvent = Extract<RunEvent, { kind: 'run.resumed' }>;

interface PauseState {
  readonly status: JobStatus;
  /** Neither ended nor being stopped, and nothing that the run was given is deleted. */
  readonly isOpen: boolean;
  /** Its time was over, and that is why it is being stopped. */
  readonly hasExpired: boolean;
  readonly seq: number;
  readonly now: Date;
  /** The last pause or its end. */
  readonly last: PausedEvent | ResumedEvent | undefined;
}

/** Locks the run and nothing else, like `decideAction`. */
const lockPause = async (client: Client, ownerId: Uuid, runId: Uuid): Promise<PauseState> => {
  const { rows: runs } = await client.query<{
    status: JobStatus;
    is_open: boolean;
    pause_expired: boolean;
  }>(
    `SELECT status, pause_expired, finished_at IS NULL AND NOT cancel_requested AND NOT context_revoked AS is_open
     FROM runs WHERE owner_id = $1 AND id = $2 FOR UPDATE`,
    [ownerId, runId],
  );
  const { status, is_open: isOpen, pause_expired: hasExpired } = single(runs);
  // A new statement, so it sees what was stored while this one waited for the lock.
  const { rows } = await client.query<{
    seq: number;
    now: Date;
    last: PausedEvent | ResumedEvent | null;
  }>(
    `SELECT coalesce(max(seq), 0) AS seq, clock_timestamp() AS now, (
       SELECT event FROM run_events WHERE owner_id = $1 AND run_id = $2
         AND event->>'kind' IN ('run.paused', 'run.resumed') ORDER BY seq DESC LIMIT 1
     ) AS last FROM run_events WHERE owner_id = $1 AND run_id = $2`,
    [ownerId, runId],
  );
  const { seq, now, last } = single(rows);
  return { status, isOpen, hasExpired, seq, now, last: last ?? undefined };
};

/** Undefined if the run does not work any more, or waits for something else. */
export const pauseRun = (
  app: Pool,
  ownerId: Uuid,
  runId: Uuid,
  limitSeconds: number,
): Promise<PausedEvent | undefined> =>
  asAccount(app, ownerId, async (client) => {
    const { status, isOpen, seq, now, last } = await lockPause(client, ownerId, runId);
    // An earlier try was stored, but reported a failure.
    if (isOpen && status === 'paused' && last?.kind === 'run.paused') return last;
    if (!isOpen || status !== 'running') return undefined;
    const paused: PausedEvent = {
      runId,
      seq: seq + 1,
      timestamp: now.toISOString(),
      kind: 'run.paused',
      payload: { expiresAt: new Date(now.getTime() + limitSeconds * 1_000).toISOString() },
    };
    await insertEvent(client, ownerId, paused);
    await client.query(
      "UPDATE runs SET status = 'paused', updated_at = now() WHERE owner_id = $1 AND id = $2",
      [ownerId, runId],
    );
    return paused;
  });

export type PauseEnd =
  | { readonly kind: 'resumed'; readonly event: ResumedEvent }
  /** The time was over first. The run is being stopped, and cannot go on any more. */
  | { readonly kind: 'expired' }
  /** The run is not paused, was never resumed, or is being stopped. */
  | { readonly kind: 'none' };

/**
 * Ends a pause, once. The lock on the run decides whether the person came before the end of the
 * time. Whoever comes second learns what counts. `isTimeOver` is asked by the server itself. A
 * person needs an access that has not ended.
 */
export const endPause = (
  app: Pool,
  ownerId: Uuid,
  runId: Uuid,
  { isTimeOver, isPerson = false }: { readonly isTimeOver: boolean; readonly isPerson?: boolean },
): Promise<PauseEnd> =>
  asAccount(app, ownerId, async (client) => {
    const pause = await lockPause(client, ownerId, runId);
    const { status, isOpen, seq, now, last } = pause;
    // An earlier try was stored, but reported a failure.
    if (pause.hasExpired) return { kind: 'expired' };
    if (!isOpen || !last) return { kind: 'none' };
    if (status !== 'paused') {
      return last.kind === 'run.resumed' ? { kind: 'resumed', event: last } : { kind: 'none' };
    }
    if (isPerson) await requireAccess(client, ownerId);
    const isLate =
      last.kind === 'run.paused' && now.getTime() >= Date.parse(last.payload.expiresAt);
    if (isTimeOver || isLate) {
      await client.query(
        `UPDATE runs SET cancel_requested = true, pause_expired = true, updated_at = now()
         WHERE owner_id = $1 AND id = $2`,
        [ownerId, runId],
      );
      return { kind: 'expired' };
    }
    const event: ResumedEvent = {
      runId,
      seq: seq + 1,
      timestamp: now.toISOString(),
      kind: 'run.resumed',
      payload: {},
    };
    await insertEvent(client, ownerId, event);
    await client.query(
      "UPDATE runs SET status = 'running', updated_at = now() WHERE owner_id = $1 AND id = $2",
      [ownerId, runId],
    );
    return { kind: 'resumed', event };
  });

/** Refuses if the text of the run is deleted, so that nobody takes what is left for the answer. */
export const listEvents = (
  app: Pool,
  ownerId: Uuid,
  runId: Uuid,
  afterSeq = 0,
): Promise<readonly RunEvent[]> =>
  asAccount(app, ownerId, async (client) => {
    // One statement. It sees either all events or the deletion.
    const { rows } = await client.query<{ is_deleted: boolean; events: RunEvent[] }>(
      `SELECT content_deleted_at IS NOT NULL AS is_deleted, (
         SELECT coalesce(jsonb_agg(event ORDER BY seq), '[]') FROM run_events
         WHERE owner_id = $1 AND run_id = runs.id AND seq > $3
       ) AS events
       FROM runs WHERE owner_id = $1 AND id = $2`,
      [ownerId, runId, afterSeq],
    );
    const { is_deleted: isDeleted, events } = single(rows);
    if (isDeleted) throw new StorageError('content_deleted');
    return events;
  });

/**
 * Deletes the text of a finished temporary run, and what could confirm a guess of its question: the
 * hash of the request, here and in every estimate for it. The run, its remaining events and the
 * credits stay. Repeating it changes nothing.
 */
export const deleteRunContent = (app: Pool, ownerId: Uuid, runId: Uuid): Promise<void> =>
  asAccount(app, ownerId, async (client) => {
    const { rows } = await client.query<{
      payload_hash: string;
      is_deletable: boolean;
      is_deleted: boolean;
    }>(
      `SELECT payload_hash, is_temporary AND finished_at IS NOT NULL AS is_deletable,
         content_deleted_at IS NOT NULL AS is_deleted
       FROM runs WHERE owner_id = $1 AND id = $2 FOR UPDATE`,
      [ownerId, runId],
    );
    const { payload_hash: hash, is_deletable: isDeletable, is_deleted: isDeleted } = single(rows);
    if (isDeleted) return;
    if (!isDeletable) throw new StorageError('content_kept');
    await client.query(
      `DELETE FROM run_events
       WHERE owner_id = $1 AND run_id = $2 AND event->>'kind' <> ALL ($3::text[])`,
      [ownerId, runId, KEPT_EVENTS],
    );
    await client.query('DELETE FROM estimates WHERE owner_id = $1 AND payload_hash = $2', [
      ownerId,
      hash,
    ]);
    await client.query(
      `UPDATE runs SET payload_hash = hash_of_id(id), content_deleted_at = now()
       WHERE owner_id = $1 AND id = $2`,
      [ownerId, runId],
    );
  });

/** Unfinished runs of people whose access has ended. */
export const listRunsWithoutAccess = async (
  app: Pool,
): Promise<{ readonly runId: Uuid; readonly ownerId: Uuid }[]> => {
  const { rows } = await app.query<{ runId: Uuid; ownerId: Uuid }>(
    'SELECT run_id AS "runId", owner_id AS "ownerId" FROM runs_without_access()',
  );
  return rows;
};

/** Temporary runs of everybody that ended at least this long ago and still have their text. */
export const listDueTemporaryRuns = async (
  app: Pool,
  ageSeconds: number,
): Promise<{ readonly runId: Uuid; readonly ownerId: Uuid }[]> => {
  const { rows } = await app.query<{ runId: Uuid; ownerId: Uuid }>(
    'SELECT run_id AS "runId", owner_id AS "ownerId" FROM due_temporary_runs($1)',
    [ageSeconds],
  );
  return rows;
};

/** An estimate that was never used holds a hash of its question until it expires. */
export const forgetExpiredEstimates = async (app: Pool): Promise<void> => {
  await app.query('SELECT forget_expired_estimates()');
};

export interface UnfinishedRun {
  readonly runId: Uuid;
  readonly ownerId: Uuid;
  /** Work may have begun, so it is not known what it used. */
  readonly wasDispatched: boolean;
}

/** Runs of everybody that a stopped server has left behind. */
export const listUnfinishedRuns = async (app: Pool): Promise<UnfinishedRun[]> => {
  const { rows } = await app.query<{ run_id: Uuid; owner_id: Uuid }>(
    'SELECT run_id, owner_id FROM unfinished_runs()',
  );
  const found: UnfinishedRun[] = [];
  for (const { run_id: runId, owner_id: ownerId } of rows) {
    const details = await asAccount(app, ownerId, async (client) => {
      const { rows: states } = await client.query<{ wasDispatched: boolean }>(
        `SELECT dispatched_at IS NOT NULL AS "wasDispatched" FROM runs WHERE owner_id = $1 AND id = $2`,
        [ownerId, runId],
      );
      return single(states);
    });
    found.push({ runId, ownerId, ...details });
  }
  return found;
};

export interface CreditOverview {
  readonly balance: CreditAccount & { readonly available: SimulatedCredits };
  readonly isPaused: boolean;
  readonly entries: readonly {
    readonly id: Uuid;
    readonly type: LedgerEntryType;
    readonly amount: SimulatedCredits;
    readonly runId: Uuid | null;
    readonly createdAt: Date;
  }[];
}

/** The newest entries first. Without a limit, all of them. */
export const readCredits = (app: Pool, ownerId: Uuid, limit?: number): Promise<CreditOverview> =>
  asAccount(app, ownerId, async (client) => {
    const balance = await readAllowance(client, ownerId);
    const { rows: states } = await client.query<{ is_paused: boolean }>(
      'SELECT pause_reason IS NOT NULL AS is_paused FROM service_state',
    );
    const { rows: entries } = await client.query<CreditOverview['entries'][number]>(
      `SELECT ledger_entries.id, type, ledger_entries.amount, run_id AS "runId",
         ledger_entries.created_at AS "createdAt"
       FROM ledger_entries LEFT JOIN reservations ON reservations.id = reservation_id
       WHERE ledger_entries.owner_id = $1 ORDER BY position DESC LIMIT $2`,
      [ownerId, limit ?? null],
    );
    return {
      balance: { ...balance, available: availableCredits(balance) },
      isPaused: single(states).is_paused,
      entries,
    };
  });
