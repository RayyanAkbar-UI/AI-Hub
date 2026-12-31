import {
  LIVE_BOUNDS,
  liveOffReasonOf,
  microIdr,
  type LiveApproval,
  type LiveFacts,
  type LiveHeldList,
  type LiveStatus,
  type MicroIdr,
  type Uuid,
} from '@ai-hub/contracts';
import {
  closeRealReservation,
  refuseRealCall,
  type RealClosing,
  type RealRefusal,
  type RealReservation,
  type RealUsage,
} from '@ai-hub/ledger';
import {
  actAs,
  asAccount,
  HAS_ACCESS,
  inTransaction,
  requireAccess,
  requireAdmin,
  single,
  StorageError,
  type Client,
  type Pool,
} from './database.ts';
import { claimRequestId, insertEvent, readRun, requireEpoch, type StoredRun } from './run-rows.ts';
import type { RunResult } from './runs.ts';

/*
 * Real money under an approval (ADR-027). Every function that changes an amount locks in the same
 * order: the pause, the newest approval, the approval of the call if it is an earlier one, the
 * reservation, and then the account or the run. No statement here reads or writes an amount of
 * simulated credits.
 */

/** Why no real call starts, or not this one. `LIVE_REFUSAL_CODES` has the code of each reason. */
export class RealRefusedError extends Error {
  readonly reason: RealRefusal;

  constructor(reason: RealRefusal) {
    super(reason);
    this.name = 'RealRefusedError';
    this.reason = reason;
  }
}

/** The most that one call can cost, or why nobody can prove it. */
export type RealPrice =
  | {
      readonly price: 'bounded';
      readonly amountMicroIdr: MicroIdr;
      readonly priceVersion: string;
    }
  | { readonly price: 'incomplete' | 'not_bounded' };

/** Tax, fee and exchange rate as somebody entered them. Whoever calculates with them checks them. */
export interface StoredPriceInputs {
  readonly id: Uuid;
  readonly inputs: unknown;
}

/** What the database cannot know. Asked again under the locks of every step. */
export interface RealCheck {
  readonly provider: LiveApproval['provider'];
  /** The longest that a call can take. */
  readonly callMs: number;
  /** Whether the key can be used at this moment. */
  readonly hasUsableKey: () => boolean | Promise<boolean>;
  readonly priceOf: (
    modelId: string,
    maxOutputTokens: number,
    inputs: StoredPriceInputs | undefined,
  ) => RealPrice;
}

interface FactRow {
  is_named: boolean;
  /** Null without an approval, and then nothing else about one is set. */
  id: Uuid | null;
  provider: LiveApproval['provider'];
  model_id: string;
  limit_micro_idr: MicroIdr;
  max_calls: number;
  starts_at: Date;
  ends_at: Date;
  end_reason: 'administrator' | 'replaced' | 'bill_above_reservation' | null;
  calls: number;
  reserved: MicroIdr;
  settled: MicroIdr;
  held_count: number;
  held: MicroIdr;
  differences: number;
  is_paused: boolean;
  /** Null if the approval names somebody else. An administrator sees it all the same. */
  checked_at: Date | null;
}

const toApproval = (row: FactRow): LiveApproval | null =>
  row.id === null
    ? null
    : {
        id: row.id,
        provider: row.provider,
        modelId: row.model_id,
        limitMicroIdr: row.limit_micro_idr,
        maxCalls: row.max_calls,
        startsAt: row.starts_at.toISOString(),
        endsAt: row.ends_at.toISOString(),
      };

export const readPriceInputs = async (
  client: Pool | Client,
  provider: LiveApproval['provider'],
): Promise<StoredPriceInputs | undefined> => {
  const { rows } = await client.query<StoredPriceInputs>(
    'SELECT id, inputs FROM real_price_inputs WHERE provider = $1 ORDER BY position DESC LIMIT 1',
    [provider],
  );
  return rows[0];
};

interface Reading {
  readonly isNamed: boolean;
  readonly facts: LiveFacts;
  readonly highest: RealPrice;
  readonly inputs: StoredPriceInputs | undefined;
}

/**
 * Everything that decides about a call, from one moment after the last lock. Undefined if the approval
 * names somebody else, unless an administrator asks.
 */
const readFacts = async (
  client: Client,
  check: RealCheck,
  maxOutputTokens: number,
): Promise<Reading | undefined> => {
  const isUsable = await check.hasUsableKey();
  const inputs = await readPriceInputs(client, check.provider);
  const { rows } = await client.query<FactRow>('SELECT * FROM real_facts()');
  const row = single(rows);
  // Everything else is hidden from this account, so there is nothing to calculate with.
  if (!row.is_named && row.checked_at === null) return undefined;
  const approval = toApproval(row);
  // Without an approval there is no model that a price could belong to.
  const highest: RealPrice = approval
    ? check.priceOf(approval.modelId, maxOutputTokens, inputs)
    : { price: 'incomplete' };
  const facts: LiveFacts = {
    approval,
    calls: row.calls,
    settledMicroIdr: row.settled,
    reservedMicroIdr: row.reserved,
    held: { count: row.held_count, amountMicroIdr: row.held },
    // The key of one provider is of no use for an approval that names another one.
    isConfigured: isUsable && (!approval || approval.provider === check.provider),
    isStopped: row.end_reason === 'administrator' || row.end_reason === 'replaced',
    isLedgerSound: row.differences === 0 && row.end_reason !== 'bill_above_reservation',
    isPaused: row.is_paused,
    now: row.checked_at ?? new Date(Number.NaN),
    callMs: check.callMs,
    price: highest.price,
  };
  return { isNamed: row.is_named, facts, highest, inputs };
};

/**
 * Keeps a pause, a new approval and every other change of money out until the transaction ends.
 * Undefined if there never was an approval.
 */
const lockNewest = async (client: Client): Promise<Uuid | undefined> => {
  await client.query('SELECT FROM service_state FOR SHARE');
  const { rows } = await client.query<{ approval_id: Uuid }>(
    'SELECT approval_id FROM real_totals ORDER BY position DESC LIMIT 1 FOR UPDATE',
  );
  return rows[0]?.approval_id;
};

const toStatus = ({ facts }: Reading): LiveStatus => ({
  offReason: liveOffReasonOf(facts),
  approval: facts.approval,
  calls: facts.calls,
  settledMicroIdr: facts.settledMicroIdr,
  reservedMicroIdr: facts.reservedMicroIdr,
  held: facts.held,
});

/** For the account that the approval names and for an administrator. Anybody else is refused. */
export const readRealStatus = (app: Pool, accountId: Uuid, check: RealCheck): Promise<LiveStatus> =>
  asAccount(app, accountId, async (client) => {
    const reading = await readFacts(client, check, LIVE_BOUNDS.outputTokens);
    if (!reading) throw new RealRefusedError('other_account');
    return toStatus(reading);
  });

export interface NewRealEstimate {
  readonly id: Uuid;
  readonly ownerId: Uuid;
  readonly epoch: Uuid;
  readonly payloadHash: string;
  readonly modelId: string;
  readonly maxOutputTokens: number;
  /** The most that the person agreed to. */
  readonly accepted: MicroIdr;
  readonly lifetimeSeconds: number;
}

/** Whole seconds, and never fewer than the call may take. */
const secondsOf = ({ callMs }: RealCheck): number => Math.ceil(callMs / 1_000);

const requireBounded = (
  { isNamed, facts, highest }: Reading,
  modelId: string,
  accepted: MicroIdr,
): Extract<RealPrice, { price: 'bounded' }> => {
  const amount = highest.price === 'bounded' ? highest.amountMicroIdr : null;
  const refusal = refuseRealCall({ facts, isNamed, modelId, highest: amount, accepted });
  if (refusal) throw new RealRefusedError(refusal);
  if (highest.price !== 'bounded') throw new RealRefusedError('cost_not_bounded');
  return highest;
};

/** Changes no amount. Whether the call may start is decided again when it does. */
export const saveRealEstimate = (
  app: Pool,
  estimate: NewRealEstimate,
  check: RealCheck,
): Promise<{
  readonly highestMicroIdr: MicroIdr;
  readonly priceVersion: string;
  readonly timeoutSeconds: number;
  readonly expiresAt: Date;
}> =>
  asAccount(app, estimate.ownerId, async (client) => {
    const { ownerId } = estimate;
    const reading = await readFacts(client, check, estimate.maxOutputTokens);
    if (!reading?.isNamed) throw new RealRefusedError('other_account');
    await requireEpoch(client, ownerId, estimate.epoch);
    await requireAccess(client, ownerId);
    const highest = requireBounded(reading, estimate.modelId, estimate.accepted);
    await client.query('DELETE FROM real_estimates WHERE owner_id = $1 AND expires_at < now()', [
      ownerId,
    ]);
    const timeoutSeconds = secondsOf(check);
    const { rows } = await client.query<{ expires_at: Date }>(
      `INSERT INTO real_estimates
         (id, owner_id, epoch, payload_hash, worst_case, price_version, timeout_seconds, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(secs => $8)) RETURNING expires_at`,
      [
        estimate.id,
        ownerId,
        estimate.epoch,
        estimate.payloadHash,
        highest.amountMicroIdr,
        highest.priceVersion,
        timeoutSeconds,
        estimate.lifetimeSeconds,
      ],
    );
    return {
      highestMicroIdr: highest.amountMicroIdr,
      priceVersion: highest.priceVersion,
      timeoutSeconds,
      expiresAt: single(rows).expires_at,
    };
  });

export interface NewRealRun {
  readonly id: Uuid;
  readonly reservationId: Uuid;
  readonly ownerId: Uuid;
  readonly epoch: Uuid;
  readonly clientRequestId: Uuid;
  readonly payloadHash: string;
  readonly estimateId: Uuid;
  readonly modelId: string;
  readonly maxOutputTokens: number;
  readonly accepted: MicroIdr;
}

const addEntry = (
  client: Client,
  of: { readonly ownerId: Uuid; readonly approvalId: Uuid; readonly reservationId: Uuid },
  type: 'reserve' | 'send' | 'settle' | 'release' | 'excess',
  amount: MicroIdr,
): Promise<unknown> =>
  client.query(
    `INSERT INTO real_entries (owner_id, approval_id, reservation_id, type, amount)
     VALUES ($1, $2, $3, $4, $5)`,
    [of.ownerId, of.approvalId, of.reservationId, type, amount],
  );

const NOTHING = microIdr(0);

/**
 * Step 1. Checks every condition and reserves the highest cost, or returns the run that the same
 * request has created before. Nothing may be sent before this is stored, nor because of it: that
 * needs `markRealRun`.
 */
export const reserveRealRun = (
  app: Pool,
  run: NewRealRun,
  check: RealCheck,
): Promise<{ readonly run: StoredRun; readonly isNew: boolean }> =>
  asAccount(app, run.ownerId, async (client) => {
    const { ownerId } = run;
    await lockNewest(client);
    const reading = await readFacts(client, check, run.maxOutputTokens);
    if (!reading?.isNamed) throw new RealRefusedError('other_account');
    await requireEpoch(client, ownerId, run.epoch);
    const { rows: earlier } = await client.query<{ id: Uuid; is_same: boolean }>(
      `SELECT id, mode = 'live' AND payload_hash = $3 AS is_same
       FROM runs WHERE owner_id = $1 AND client_request_id = $2`,
      [ownerId, run.clientRequestId, run.payloadHash],
    );
    if (earlier[0]) {
      if (!earlier[0].is_same) throw new StorageError('request_changed');
      return { run: await readRun(client, ownerId, earlier[0].id), isNew: false };
    }
    await requireAccess(client, ownerId);
    await claimRequestId(client, ownerId, run.clientRequestId, false);

    const { rows: estimates } = await client.query<{
      worst_case: MicroIdr;
      is_expired: boolean;
      is_same: boolean;
    }>(
      `SELECT worst_case, expires_at <= clock_timestamp() AS is_expired, payload_hash = $4 AS is_same
       FROM real_estimates WHERE id = $1 AND owner_id = $2 AND epoch = $3`,
      [run.estimateId, ownerId, run.epoch, run.payloadHash],
    );
    // Whether real calls are on comes first, because nothing about the request can change that.
    requireOn(reading, run.modelId);
    const [estimate] = estimates;
    if (!estimate) throw new StorageError('estimate_mismatch');
    if (estimate.is_expired) throw new StorageError('estimate_expired');
    if (!estimate.is_same) throw new StorageError('estimate_mismatch');
    // The person has seen the estimate, so a price that has risen since needs a new one.
    const accepted = microIdr(Math.min(run.accepted, estimate.worst_case));
    const highest = requireBounded(reading, run.modelId, accepted);
    const approvalId = reading.facts.approval?.id;
    if (approvalId === undefined) throw new RealRefusedError('not_approved');

    const amount = highest.amountMicroIdr;
    await client.query('UPDATE real_totals SET reserved = reserved + $2 WHERE approval_id = $1', [
      approvalId,
      amount,
    ]);
    await client.query(
      `INSERT INTO runs (id, owner_id, client_request_id, payload_hash, estimate_id, epoch,
         task_type, timeout_seconds, mode)
       VALUES ($1, $2, $3, $4, $5, $6, 'ask', $7, 'live')`,
      [
        run.id,
        ownerId,
        run.clientRequestId,
        run.payloadHash,
        run.estimateId,
        run.epoch,
        secondsOf(check),
      ],
    );
    await client.query(
      `INSERT INTO real_reservations (id, owner_id, approval_id, run_id, amount, price_version)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [run.reservationId, ownerId, approvalId, run.id, amount, highest.priceVersion],
    );
    const { reservationId } = run;
    await addEntry(client, { ownerId, approvalId, reservationId }, 'reserve', amount);
    return { run: await readRun(client, ownerId, run.id), isNew: true };
  });

/** Only the reasons that do not depend on the estimate. */
const requireOn = ({ facts }: Reading, modelId: string): void => {
  const reason = liveOffReasonOf(facts);
  if (reason) throw new RealRefusedError(reason);
  if (facts.approval?.modelId !== modelId) throw new RealRefusedError('other_model');
};

interface LockedReservation extends RealReservation {
  readonly id: Uuid;
  readonly approvalId: Uuid;
  readonly priceVersion: string;
}

const LOCKED = `SELECT id, approval_id AS "approvalId", amount, price_version AS "priceVersion",
  status, sent_at IS NOT NULL AS "isSent", settled_amount AS "settledAmount" FROM real_reservations`;

/** After `lockNewest`. An earlier approval is locked after the newest one, by everybody. */
const lockReservation = async (
  client: Client,
  newest: Uuid | undefined,
  column: 'id' | 'run_id',
  value: Uuid,
): Promise<LockedReservation> => {
  // Row security shows only those of the person in whose name this runs. The approval never changes.
  const { rows: known } = await client.query<{ approval_id: Uuid }>(
    `SELECT approval_id FROM real_reservations WHERE ${column} = $1`,
    [value],
  );
  const { approval_id: approvalId } = single(known);
  if (approvalId !== newest) {
    await client.query('SELECT FROM real_totals WHERE approval_id = $1 FOR UPDATE', [approvalId]);
  }
  const { rows } = await client.query<LockedReservation>(
    `${LOCKED} WHERE ${column} = $1 FOR UPDATE`,
    [value],
  );
  return single(rows);
};

const countCall = async (
  client: Client,
  ownerId: Uuid,
  { id: reservationId, approvalId }: LockedReservation,
): Promise<void> => {
  await client.query(
    'UPDATE real_reservations SET sent_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = $1',
    [reservationId],
  );
  await client.query('UPDATE real_totals SET calls = calls + 1 WHERE approval_id = $1', [
    approvalId,
  ]);
  await addEntry(client, { ownerId, approvalId, reservationId }, 'send', NOTHING);
};

/** What a reserved call is prepared with: how much it may cost, and the entries to calculate with. */
export const findRealCall = (
  app: Pool,
  ownerId: Uuid,
  runId: Uuid,
  provider: LiveApproval['provider'],
): Promise<{ readonly amount: MicroIdr; readonly inputs: StoredPriceInputs | undefined }> =>
  asAccount(app, ownerId, async (client) => {
    const { rows } = await client.query<{ amount: MicroIdr }>(
      'SELECT amount FROM real_reservations WHERE owner_id = $1 AND run_id = $2',
      [ownerId, runId],
    );
    return { amount: single(rows).amount, inputs: await readPriceInputs(client, provider) };
  });

export type RealMark =
  | { readonly isMarked: true }
  /** Without a reason, the run was stopped, has ended, or was marked before. */
  | { readonly isMarked: false; readonly reason?: RealRefusal };

/**
 * Step 2. Reads everything again, without counting the reservation of this call against itself, and
 * marks the call as sent. Only after `isMarked` may something be sent, and only once: a second mark
 * of the same call is refused.
 */
export const markRealRun = (
  app: Pool,
  ownerId: Uuid,
  runId: Uuid,
  call: { readonly maxOutputTokens: number; readonly inputsId: Uuid | undefined },
  check: RealCheck,
): Promise<RealMark> =>
  asAccount(app, ownerId, async (client): Promise<RealMark> => {
    const newest = await lockNewest(client);
    const reservation = await lockReservation(client, newest, 'run_id', runId);
    const { rows: runs } = await client.query<{ is_open: boolean }>(
      `SELECT finished_at IS NULL AND NOT cancel_requested AND dispatched_at IS NULL AS is_open
       FROM runs WHERE owner_id = $1 AND id = $2 AND mode = 'live' FOR UPDATE`,
      [ownerId, runId],
    );
    const isOpen = single(runs).is_open;
    if (!isOpen || reservation.status !== 'active' || reservation.isSent) {
      return { isMarked: false };
    }
    const { rowCount: active } = await client.query(
      `SELECT FROM accounts WHERE id = $1 AND ${HAS_ACCESS} FOR SHARE`,
      [ownerId],
    );
    if (active !== 1) return { isMarked: false };
    const reading = await readFacts(client, check, call.maxOutputTokens);
    if (!reading?.isNamed) return { isMarked: false, reason: 'other_account' };
    const { isNamed, facts, highest, inputs } = reading;
    // Not possible, because a new approval waits for the call.
    if (facts.approval?.id !== reservation.approvalId)
      return { isMarked: false, reason: 'stopped' };
    const others = microIdr(Math.max(0, facts.reservedMicroIdr - reservation.amount));
    const reason = refuseRealCall({
      facts: { ...facts, reservedMicroIdr: others },
      isNamed,
      modelId: facts.approval.modelId,
      highest: highest.price === 'bounded' ? highest.amountMicroIdr : null,
      // What was reserved is all that this call may cost.
      accepted: reservation.amount,
    });
    if (reason) return { isMarked: false, reason };
    // The adapter calculates with the entries that the call was prepared with.
    if (inputs?.id !== call.inputsId) return { isMarked: false, reason: 'price_incomplete' };
    await countCall(client, ownerId, reservation);
    await client.query(
      `UPDATE runs SET status = 'running', dispatched_at = clock_timestamp(), updated_at = now()
       WHERE owner_id = $1 AND id = $2`,
      [ownerId, runId],
    );
    return { isMarked: true };
  });

/** Nothing starts under this approval again. False if it had ended before, and that reason stays. */
const endNewest = async (
  client: Client,
  approvalId: Uuid,
  reason: 'administrator' | 'bill_above_reservation',
  actorId: Uuid,
): Promise<boolean> => {
  const { rowCount } = await client.query(
    `INSERT INTO real_approval_ends (approval_id, reason) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [approvalId, reason],
  );
  if (rowCount !== 1) return false;
  await client.query(
    `INSERT INTO audit_events (actor_id, action, resource_id) VALUES ($1, $2, $3)`,
    [actorId, `real.ended_by_${reason}`, approvalId],
  );
  return true;
};

/** Runs under the locks of `lockReservation`, in the name of the person. */
const book = async (
  client: Client,
  ownerId: Uuid,
  newest: Uuid | undefined,
  reservation: LockedReservation,
  usage: RealUsage,
  reported: MicroIdr | null = null,
): Promise<RealClosing> => {
  const { id: reservationId, approvalId, amount } = reservation;
  const of = { ownerId, approvalId, reservationId };
  const closing = closeRealReservation(reservation, usage);
  if (closing.kind === 'hold') {
    await client.query(
      `UPDATE real_reservations SET status = 'unresolved', reported_amount = $2,
         updated_at = clock_timestamp() WHERE id = $1`,
      [reservationId, reported],
    );
  } else if (closing.kind === 'release') {
    await client.query(
      `UPDATE real_reservations SET status = 'released', updated_at = clock_timestamp()
       WHERE id = $1`,
      [reservationId],
    );
    await client.query('UPDATE real_totals SET reserved = reserved - $2 WHERE approval_id = $1', [
      approvalId,
      amount,
    ]);
    await addEntry(client, of, 'release', amount);
  } else if (closing.kind === 'settle') {
    // Somebody billed a call that nobody has marked. It cost money, so it counts all the same.
    if (!reservation.isSent) await countCall(client, ownerId, reservation);
    const { settled, released, excess } = closing;
    await client.query(
      `UPDATE real_reservations SET status = 'settled', settled_amount = $2,
         updated_at = clock_timestamp() WHERE id = $1`,
      [reservationId, settled],
    );
    await client.query(
      `UPDATE real_totals SET reserved = reserved - $2, settled = settled + $3
       WHERE approval_id = $1`,
      [approvalId, amount, settled],
    );
    if (excess > 0) await addEntry(client, of, 'excess', excess);
    await addEntry(client, of, 'settle', settled);
    if (released > 0) await addEntry(client, of, 'release', released);
    if (excess > 0 && newest !== undefined) {
      await endNewest(client, newest, 'bill_above_reservation', ownerId);
    }
  }
  return closing;
};

export type RealEnding = Omit<RunResult, 'usage'>;
/** How the call was booked. The storage decides it, from the mark. */
export type RealBooking =
  | { readonly kind: 'settled'; readonly isAbove: boolean }
  /** Nothing was sent. */
  | { readonly kind: 'released' }
  | { readonly kind: 'held' };

export interface RealResult {
  readonly usage: RealUsage;
  /** What the provider said about a call whose cost is not certain. */
  readonly reported?: MicroIdr | null;
  /** The end that fits what was booked. Its events get their numbers here. */
  readonly endingFor: (booking: RealBooking) => RealEnding;
}

/**
 * Step 4. Books the result and ends the run, once. Whoever comes second changes nothing. Without a
 * known cost, the mark of step 2 decides: with it the money stays held, and without it everything is
 * given back, whatever the caller believes.
 */
export const finishRealRun = (
  app: Pool,
  ownerId: Uuid,
  runId: Uuid,
  result: RealResult,
  /** Changes nothing if the call is marked. */
  { onlyUnstarted = false }: { readonly onlyUnstarted?: boolean } = {},
): Promise<{
  readonly run: StoredRun;
  readonly isFirst: boolean;
  readonly booking: RealBooking | undefined;
}> =>
  asAccount(app, ownerId, async (client) => {
    const newest = await lockNewest(client);
    const reservation = await lockReservation(client, newest, 'run_id', runId);
    const { rows } = await client.query<{ is_finished: boolean }>(
      `SELECT finished_at IS NOT NULL AS is_finished
       FROM runs WHERE owner_id = $1 AND id = $2 AND mode = 'live' FOR UPDATE`,
      [ownerId, runId],
    );
    if (single(rows).is_finished || (onlyUnstarted && reservation.isSent)) {
      return { run: await readRun(client, ownerId, runId), isFirst: false, booking: undefined };
    }
    const { usage, reported = null } = result;
    const closing = await book(client, ownerId, newest, reservation, usage, reported);
    const booking: RealBooking =
      closing.kind === 'settle'
        ? { kind: 'settled', isAbove: closing.excess > 0 }
        : closing.kind === 'release'
          ? { kind: 'released' }
          : { kind: 'held' };
    const { status, errorCode, resultRefs = [], events } = result.endingFor(booking);
    await client.query(
      `UPDATE runs SET status = $3, error_code = $4, result_refs = $5, finished_at = now(),
         updated_at = now() WHERE owner_id = $1 AND id = $2`,
      [ownerId, runId, status, errorCode ?? null, JSON.stringify(resultRefs)],
    );
    const { rows: earlier } = await client.query<{ last: number }>(
      'SELECT coalesce(max(seq), 0) AS last FROM run_events WHERE run_id = $1',
      [runId],
    );
    let { last: seq } = single(earlier);
    for (const event of events) {
      seq += 1;
      await insertEvent(client, ownerId, { ...event, seq });
    }
    return { run: await readRun(client, ownerId, runId), isFirst: true, booking };
  });

/** Calls whose cost nobody knows, also of earlier approvals. Without any person or run. */
export const listRealHeld = (app: Pool, adminId: Uuid): Promise<LiveHeldList['reservations']> =>
  asAccount(app, adminId, async (client) => {
    await requireAdmin(client, adminId);
    const { rows } = await client.query<{
      id: Uuid;
      approval_id: Uuid;
      amount: MicroIdr;
      reported: MicroIdr | null;
      held_since: Date;
    }>('SELECT * FROM real_held()');
    return rows.map((row) => ({
      id: row.id,
      approvalId: row.approval_id,
      amountMicroIdr: row.amount,
      reportedMicroIdr: row.reported,
      heldSince: row.held_since.toISOString(),
    }));
  });

/**
 * Books what the provider really billed for a held call, at the approval that it belongs to. The same
 * amount again changes nothing, and another one is refused. An amount above the reservation ends the
 * current approval, and then the caller has to stop the call that is going on.
 */
export const settleRealHeld = (
  app: Pool,
  adminId: Uuid,
  reservationId: Uuid,
  billed: MicroIdr,
): Promise<{ readonly isAbove: boolean }> =>
  asAccount(app, adminId, async (client) => {
    await requireAdmin(client, adminId);
    const newest = await lockNewest(client);
    const { rows } = await client.query<{ owner_id: Uuid | null }>(
      'SELECT real_reservation_owner($1) AS owner_id',
      [reservationId],
    );
    const { owner_id: ownerId } = single(rows);
    if (!ownerId) throw new StorageError('not_found');
    // Row security lets only the person change what belongs to their calls.
    await actAs(client, ownerId);
    const reservation = await lockReservation(client, newest, 'id', reservationId);
    // The call still goes on and will say itself what it cost.
    if (reservation.status === 'active') throw new StorageError('not_found');
    const usage: RealUsage = { kind: 'known', amount: billed };
    const closing = await book(client, ownerId, newest, reservation, usage);
    if (closing.kind === 'conflict') throw new StorageError('result_conflict');
    if (closing.kind !== 'settle') return { isAbove: false };
    await actAs(client, adminId);
    await client.query(
      `INSERT INTO audit_events (actor_id, action, resource_id) VALUES ($1, 'real.settled', $2)`,
      [adminId, reservationId],
    );
    return { isAbove: closing.excess > 0 };
  });

/**
 * Ends the newest approval for good. Once this has returned, no call gets its mark any more. The
 * caller then sets the signal of the one that may have it already.
 */
export const endRealApproval = (app: Pool, adminId: Uuid): Promise<void> =>
  asAccount(app, adminId, async (client) => {
    await requireAdmin(client, adminId);
    const newest = await lockNewest(client);
    if (newest !== undefined) await endNewest(client, newest, 'administrator', adminId);
  });

/** How many counters and calls of real money do not fit their entries. Nothing is repaired. */
export const countRealDifferences = async (app: Pool): Promise<number> => {
  const { rows } = await app.query<{ count: number }>('SELECT real_differences() AS count');
  return single(rows).count;
};

/* Only for the commands, which connect as the owner of the database. ------------------------- */

export interface RealOverview {
  /** Undefined if there never was an approval. */
  readonly approval:
    (LiveApproval & { readonly ownerId: Uuid; readonly endReason: string | null }) | undefined;
  readonly calls: number;
  readonly settledMicroIdr: MicroIdr;
  readonly reservedMicroIdr: MicroIdr;
  readonly isPaused: boolean;
  readonly differences: number;
  /** Money of calls whose cost nobody knows, by approval, the newest one first. */
  readonly held: readonly {
    readonly approvalId: Uuid;
    readonly count: number;
    readonly amountMicroIdr: MicroIdr;
  }[];
}

export const readRealOverview = async (owner: Pool): Promise<RealOverview> => {
  const { rows } = await owner.query<FactRow & { owner_id: Uuid }>('SELECT * FROM real_state()');
  const row = single(rows);
  const approval = toApproval(row);
  const { rows: held } = await owner.query<RealOverview['held'][number]>(
    `SELECT approval_id AS "approvalId", count(*) AS count,
       sum(amount)::bigint AS "amountMicroIdr"
     FROM real_reservations JOIN real_approvals ON real_approvals.id = approval_id
     WHERE status = 'unresolved' GROUP BY approval_id, position ORDER BY position DESC`,
  );
  return {
    approval: approval
      ? { ...approval, ownerId: row.owner_id, endReason: row.end_reason }
      : undefined,
    calls: row.calls,
    settledMicroIdr: row.settled,
    reservedMicroIdr: row.reserved,
    isPaused: row.is_paused,
    differences: row.differences,
    held,
  };
};

export type ApprovalRefusal =
  | 'unknown_account'
  /** A call of the approval before is going on. */
  | 'busy'
  | 'ledger_mismatch'
  | 'too_small'
  | 'too_late';

export class ApprovalRefusedError extends Error {
  readonly reason: ApprovalRefusal;

  constructor(reason: ApprovalRefusal) {
    super(reason);
    this.name = 'ApprovalRefusedError';
    this.reason = reason;
  }
}

/**
 * Writes an approval, and ends the one before in the same transaction. What is held stays with the
 * earlier one for ever.
 */
export const writeRealApproval = (
  owner: Pool,
  approval: LiveApproval & { readonly ownerId: Uuid },
  /** The most that a single call costs. */
  highest: MicroIdr,
): Promise<void> =>
  inTransaction(owner, async (client) => {
    // Waits for every step of a call, and lets none begin.
    await client.query('SELECT FROM service_state FOR UPDATE');
    const { rows } = await client.query<{
      is_known: boolean;
      is_busy: boolean;
      differences: number;
      is_late: boolean;
    }>(
      `SELECT EXISTS (SELECT FROM accounts WHERE id = $1 AND ${HAS_ACCESS}) AS is_known,
         EXISTS (SELECT FROM real_reservations WHERE status = 'active') AS is_busy,
         real_differences() AS differences, $2::timestamptz <= clock_timestamp() AS is_late`,
      [approval.ownerId, approval.endsAt],
    );
    const state = single(rows);
    if (!state.is_known) throw new ApprovalRefusedError('unknown_account');
    if (state.is_busy) throw new ApprovalRefusedError('busy');
    if (state.differences > 0) throw new ApprovalRefusedError('ledger_mismatch');
    if (highest <= 0 || approval.limitMicroIdr < highest) {
      throw new ApprovalRefusedError('too_small');
    }
    if (state.is_late) throw new ApprovalRefusedError('too_late');
    await client.query(
      `INSERT INTO real_approval_ends (approval_id, reason)
       SELECT id, 'replaced' FROM real_approvals ORDER BY position DESC LIMIT 1
       ON CONFLICT DO NOTHING`,
    );
    const { rows: stored } = await client.query<{ position: number }>(
      `INSERT INTO real_approvals
         (id, owner_id, provider, model_id, limit_micro_idr, max_calls, starts_at, ends_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING position`,
      [
        approval.id,
        approval.ownerId,
        approval.provider,
        approval.modelId,
        approval.limitMicroIdr,
        approval.maxCalls,
        approval.startsAt,
        approval.endsAt,
      ],
    );
    await client.query('INSERT INTO real_totals (approval_id, position) VALUES ($1, $2)', [
      approval.id,
      single(stored).position,
    ]);
    await client.query(
      "INSERT INTO audit_events (action, resource_id) VALUES ('real.approved', $1)",
      [approval.id],
    );
  });

/** A new entry. The ones before stay, so that it is known what a call was calculated with. */
export const writePriceInputs = async (
  owner: Pool,
  provider: LiveApproval['provider'],
  { id, inputs }: StoredPriceInputs,
): Promise<void> => {
  await owner.query('INSERT INTO real_price_inputs (id, provider, inputs) VALUES ($1, $2, $3)', [
    id,
    provider,
    JSON.stringify(inputs),
  ]);
};
