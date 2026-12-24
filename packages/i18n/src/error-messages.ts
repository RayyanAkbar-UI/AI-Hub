import type { ErrorCode } from '@ai-hub/contracts';
import type { ParamsFor } from './params.ts';
import type { MessageKey } from './types.ts';

type PlainKey = { [K in MessageKey]: ParamsFor<K> extends undefined ? K : never }[MessageKey];

/** Adding an error code without a message in both languages fails type checking. */
export const ERROR_MESSAGE_KEYS = {
  INVALID_INPUT: 'error.invalidInput',
  NOT_SIGNED_IN: 'error.notSignedIn',
  FORBIDDEN: 'error.forbidden',
  MODE_DISABLED: 'error.modeDisabled',
  RUNS_PAUSED: 'error.runsPaused',
  CAPABILITY_UNAVAILABLE: 'error.unavailable',
  QUOTA_EXCEEDED: 'error.quotaExceeded',
  ESTIMATE_EXPIRED: 'error.estimateExpired',
  RATE_LIMITED: 'error.rateLimited',
  PROVIDER_TIMEOUT: 'error.providerTimeout',
  PROVIDER_FAILED: 'error.providerFailed',
  PROVIDER_INVALID_RESPONSE: 'error.providerInvalidResponse',
  JOB_CANCELLED: 'error.jobCancelled',
  VALIDATION_FAILED: 'error.validationFailed',
  UNKNOWN_USAGE: 'error.unknownUsage',
  SERVER_FAILED: 'error.serverFailed',
  STATE_RESET: 'error.stateReset',
  APP_OUTDATED: 'error.appOutdated',
} as const satisfies Record<ErrorCode, PlainKey>;
