import type { ErrorCode, Job, JobStatus, RunEvent, TaskType, Uuid } from '@ai-hub/contracts';
import { single, StorageError, type Client } from './database.ts';

/* What simulated and real runs share. None of it touches an amount. */

export interface StoredRun {
  readonly id: Uuid;
  readonly epoch: Uuid;
  readonly estimateId: Uuid;
  readonly reservationId: Uuid;
  readonly taskType: TaskType;
  /** Decided when the run is created, and never changed. */
  readonly mode: 'mock' | 'live';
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

export const RUN = `SELECT runs.id, runs.epoch, estimate_id AS "estimateId",
  coalesce(reservations.id, real_reservations.id) AS "reservationId", task_type AS "taskType", mode,
  timeout_seconds AS "timeoutSeconds", runs.status,
  error_code AS "errorCode", result_refs AS "resultRefs", cancel_requested AS "cancelRequested",
  context_revoked AS "isContextRevoked", is_temporary AS "isTemporary",
  content_deleted_at AS "contentDeletedAt",
  runs.created_at AS "createdAt", runs.updated_at AS "updatedAt", finished_at AS "finishedAt"
  FROM runs LEFT JOIN reservations ON reservations.run_id = runs.id
  LEFT JOIN real_reservations ON real_reservations.run_id = runs.id`;

export const readRun = async (client: Client, ownerId: Uuid, runId: Uuid): Promise<StoredRun> => {
  const { rows } = await client.query<StoredRun>(
    `${RUN} WHERE runs.owner_id = $1 AND runs.id = $2`,
    [ownerId, runId],
  );
  return single(rows);
};

/** The epoch the client knows must be the one of the account. A shared lock keeps it so. */
export const requireEpoch = async (client: Client, ownerId: Uuid, epoch: Uuid): Promise<void> => {
  const { rows } = await client.query<{ epoch: Uuid }>(
    "SELECT epoch FROM accounts WHERE id = $1 AND status = 'active' FOR SHARE",
    [ownerId],
  );
  if (rows[0]?.epoch !== epoch) throw new StorageError('epoch_replaced');
};

/**
 * Gives the ID to one kind of chat, once. Whoever comes second with the other kind waits here until
 * the first one is stored, and is then refused.
 */
export const claimRequestId = async (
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

export const insertEvent = (client: Client, ownerId: Uuid, event: RunEvent): Promise<unknown> =>
  client.query('INSERT INTO run_events (run_id, seq, owner_id, event) VALUES ($1, $2, $3, $4)', [
    event.runId,
    event.seq,
    ownerId,
    JSON.stringify(event),
  ]);
