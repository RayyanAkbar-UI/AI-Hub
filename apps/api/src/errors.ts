import {
  AiHubError,
  LIVE_REFUSAL_CODES,
  type AiHubErrorData,
  type ErrorCode,
  type Uuid,
} from '@ai-hub/contracts';
import type { RealRefusal } from '@ai-hub/ledger';
import { RealRefusedError, StorageError, type StorageRefusal } from '@ai-hub/storage';

/**
 * Every `details.reason` that a request or a simulated run can have. The page builds its texts from
 * these words, and `docs/04` explains each of them. The words for real calls are in the contract.
 */
export const FAILURE_REASONS = [
  'access_ended',
  'browser_not_installed',
  'content_deleted',
  'feedback_full',
  'last_administrator',
  'ledger_mismatch',
  'open_runs',
  'request_changed',
  'store_full',
  'suggestion_changed',
] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number] | RealRefusal;

/** HTTP status, English text for logs and whether the interface may offer another try. */
const ANSWERS = {
  INVALID_INPUT: [400, 'The request is not valid', false],
  NOT_SIGNED_IN: [401, 'Nobody is signed in', false],
  FORBIDDEN: [403, 'This account may not do this', false],
  MODE_DISABLED: [403, 'Only mock mode is switched on', false],
  RUNS_PAUSED: [503, 'New runs are paused for everyone', true],
  CAPABILITY_UNAVAILABLE: [422, 'The model or function is not available', false],
  QUOTA_EXCEEDED: [402, 'Not enough simulated credits or no room left', false],
  ESTIMATE_EXPIRED: [409, 'The estimate has expired', true],
  RATE_LIMITED: [429, 'Too many attempts', true],
  STATE_RESET: [409, 'The data of this account was deleted', false],
  PROVIDER_TIMEOUT: [504, 'The model did not finish in time', true],
  PROVIDER_FAILED: [502, 'The model failed', true],
  PROVIDER_INVALID_RESPONSE: [502, 'The model sent something that is not valid', true],
  UNKNOWN_USAGE: [500, 'It is not known what the run used, so its credits stay reserved', false],
  JOB_CANCELLED: [409, 'The run was stopped', false],
  VALIDATION_FAILED: [500, 'Stored data cannot be read', false],
  APP_OUTDATED: [409, 'This version is out of date', false],
  SERVER_FAILED: [500, 'The server had a problem', true],
} as const satisfies Record<ErrorCode, readonly [status: number, text: string, retryable: boolean]>;

export type FailureStatus = (typeof ANSWERS)[ErrorCode][0] | 404;

/** The text is always one of the fixed ones above, never something a model or driver said. */
export const errorData = (
  code: ErrorCode,
  requestId: Uuid,
  reason?: FailureReason,
): AiHubErrorData => {
  const [, humanMessage, retryable] = ANSWERS[code];
  return { code, humanMessage, requestId, retryable, details: reason ? { reason } : {} };
};

/** Why a real call did not start. Only `busy` passes by itself. */
export const realErrorData = (reason: RealRefusal, requestId: Uuid): AiHubErrorData => ({
  ...errorData(LIVE_REFUSAL_CODES[reason], requestId, reason),
  retryable: reason === 'busy',
});

/** The answer to a request that was refused. */
export const refusalData = (error: Refusal, requestId: Uuid): AiHubErrorData =>
  error instanceof RealCallRefusal
    ? realErrorData(error.reason, requestId)
    : errorData(error.code, requestId, error.reason);

export class Refusal extends Error {
  readonly code: ErrorCode;
  readonly status: FailureStatus;
  readonly reason: FailureReason | undefined;

  constructor(code: ErrorCode, status: FailureStatus = ANSWERS[code][0], reason?: FailureReason) {
    super(code);
    this.name = 'Refusal';
    this.code = code;
    this.status = status;
    this.reason = reason;
  }
}

export class RealCallRefusal extends Refusal {
  override readonly reason: RealRefusal;

  constructor(reason: RealRefusal) {
    super(LIVE_REFUSAL_CODES[reason], undefined, reason);
    this.reason = reason;
  }
}

const STORAGE: Readonly<
  Record<StorageRefusal, readonly [ErrorCode, FailureStatus?, FailureReason?]>
> = {
  // The same answer for a record that does not exist and one that belongs to somebody else.
  not_found: ['INVALID_INPUT', 404],
  epoch_replaced: ['STATE_RESET'],
  same_key_other_content: ['INVALID_INPUT', 409],
  request_changed: ['INVALID_INPUT', 409, 'request_changed'],
  estimate_mismatch: ['INVALID_INPUT'],
  estimate_expired: ['ESTIMATE_EXPIRED'],
  paused: ['RUNS_PAUSED'],
  ledger_mismatch: ['RUNS_PAUSED', 503, 'ledger_mismatch'],
  open_runs: ['QUOTA_EXCEEDED', 402, 'open_runs'],
  person_limit: ['QUOTA_EXCEEDED'],
  period_limit: ['QUOTA_EXCEEDED'],
  invite_refused: ['INVALID_INPUT'],
  not_an_admin: ['FORBIDDEN'],
  access_ended: ['FORBIDDEN', 403, 'access_ended'],
  last_administrator: ['INVALID_INPUT', 409, 'last_administrator'],
  unfinished_runs: ['INVALID_INPUT', 409],
  result_conflict: ['INVALID_INPUT', 409],
  above_reservation: ['INVALID_INPUT', 409],
  memory_refused: ['FORBIDDEN'],
  // The next two say no more than that something in the request is wrong.
  unknown_context: ['INVALID_INPUT'],
  id_refused: ['INVALID_INPUT'],
  store_full: ['QUOTA_EXCEEDED', 409],
  feedback_full: ['QUOTA_EXCEEDED', 409, 'feedback_full'],
  content_deleted: ['INVALID_INPUT', 409, 'content_deleted'],
  content_kept: ['INVALID_INPUT', 409],
};

/** Everything that is not a known refusal is a fault of the server. */
export const toRefusal = (error: unknown): Refusal => {
  if (error instanceof Refusal) return error;
  if (error instanceof StorageError) {
    return new Refusal(...STORAGE[error.refusal]);
  }
  if (error instanceof RealRefusedError) return new RealCallRefusal(error.reason);
  if (error instanceof AiHubError) {
    const { code, details } = error.data;
    const { reason } = details;
    const isKnown = reason === 'suggestion_changed' || reason === 'browser_not_installed';
    return new Refusal(code, undefined, isKnown ? reason : undefined);
  }
  return new Refusal('SERVER_FAILED');
};
