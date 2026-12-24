import { AiHubError, type AiHubErrorData, type ErrorCode, type Uuid } from '@ai-hub/contracts';
import { StorageError, type StorageRefusal } from '@ai-hub/storage';

/** Codes of contract 2.3.0. Until it is in the base branch, the old ones on the right are sent. */
const PENDING = {
  NOT_SIGNED_IN: 'FORBIDDEN',
  RUNS_PAUSED: 'MODE_DISABLED',
  SERVER_FAILED: 'CAPABILITY_UNAVAILABLE',
} as const satisfies Record<string, ErrorCode>;
type PendingCode = keyof typeof PENDING;
type Code = ErrorCode | PendingCode;

const isPending = (code: Code): code is PendingCode => Object.hasOwn(PENDING, code);
export const toContractCode = (code: Code): ErrorCode => (isPending(code) ? PENDING[code] : code);

/** HTTP status, English text for logs and whether the interface may offer another try. */
const ANSWERS = {
  INVALID_INPUT: [400, 'The request is not valid', false],
  NOT_SIGNED_IN: [401, 'Nobody is signed in', false],
  FORBIDDEN: [403, 'This account may not do this', false],
  MODE_DISABLED: [403, 'Only mock mode is switched on', false],
  RUNS_PAUSED: [503, 'New runs are paused for everyone', true],
  CAPABILITY_UNAVAILABLE: [422, 'The model or function is not available', false],
  QUOTA_EXCEEDED: [402, 'Not enough simulated credits', false],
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
} as const satisfies Record<Code, readonly [status: number, text: string, retryable: boolean]>;

export type FailureStatus = (typeof ANSWERS)[Code][0] | 404;

/** The text is always one of the fixed ones above, never something a model or driver said. */
export const errorData = (code: Code, requestId: Uuid): AiHubErrorData => {
  const [, humanMessage, retryable] = ANSWERS[code];
  return { code: toContractCode(code), humanMessage, requestId, retryable, details: {} };
};

export class Refusal extends Error {
  readonly code: Code;
  readonly status: FailureStatus;

  constructor(code: Code, status: FailureStatus = ANSWERS[code][0]) {
    super(code);
    this.name = 'Refusal';
    this.code = code;
    this.status = status;
  }
}

const STORAGE: Readonly<Record<StorageRefusal, readonly [Code, FailureStatus?]>> = {
  // The same answer for a record that does not exist and one that belongs to somebody else.
  not_found: ['INVALID_INPUT', 404],
  epoch_replaced: ['STATE_RESET'],
  same_key_other_content: ['INVALID_INPUT', 409],
  estimate_mismatch: ['INVALID_INPUT'],
  estimate_expired: ['ESTIMATE_EXPIRED'],
  paused: ['RUNS_PAUSED'],
  person_limit: ['QUOTA_EXCEEDED'],
  period_limit: ['QUOTA_EXCEEDED'],
  invite_refused: ['INVALID_INPUT'],
  not_an_admin: ['FORBIDDEN'],
  unfinished_runs: ['INVALID_INPUT', 409],
  result_conflict: ['INVALID_INPUT', 409],
};

/** Everything that is not a known refusal is a fault of the server. */
export const toRefusal = (error: unknown): Refusal => {
  if (error instanceof Refusal) return error;
  if (error instanceof StorageError) return new Refusal(...STORAGE[error.refusal]);
  if (error instanceof AiHubError) return new Refusal(error.data.code);
  return new Refusal('SERVER_FAILED');
};
