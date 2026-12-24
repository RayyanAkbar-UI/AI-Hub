import { z } from 'zod';
import { UuidSchema } from './primitives.ts';

export const ErrorCodeSchema = z.enum([
  'INVALID_INPUT',
  /** Nobody is signed in, or the session has ended. */
  'NOT_SIGNED_IN',
  /** Signed in, but without the right to do this. */
  'FORBIDDEN',
  'MODE_DISABLED',
  /** An administrator has paused new runs for everyone. */
  'RUNS_PAUSED',
  'CAPABILITY_UNAVAILABLE',
  'QUOTA_EXCEEDED',
  'ESTIMATE_EXPIRED',
  'RATE_LIMITED',
  'PROVIDER_TIMEOUT',
  /** The provider reported or caused a failure that no other code describes. */
  'PROVIDER_FAILED',
  /** The provider sent something that breaks the contract, so its answer was not accepted. */
  'PROVIDER_INVALID_RESPONSE',
  'JOB_CANCELLED',
  'VALIDATION_FAILED',
  'UNKNOWN_USAGE',
  /** The local server itself had a fault. It may not know whether credits were charged. */
  'SERVER_FAILED',
  /** The stored data was reset after the work began, so nothing was written or charged. */
  'STATE_RESET',
  /** A newer version of the app has upgraded the stored data. This one must be closed. */
  'APP_OUTDATED',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ErrorSchema = z.strictObject({
  code: ErrorCodeSchema,
  /** English diagnostic for logs. The interface shows localized text mapped from `code`. */
  humanMessage: z.string().max(500),
  requestId: UuidSchema,
  retryable: z.boolean(),
  /** Safe interpolation values only. Never raw provider errors, prompts or secrets. */
  details: z.record(z.string().max(64), z.union([z.string().max(200), z.number(), z.boolean()])),
});
export type AiHubErrorData = z.infer<typeof ErrorSchema>;

export class AiHubError extends Error {
  readonly data: AiHubErrorData;

  constructor(data: AiHubErrorData) {
    super(`${data.code}: ${data.humanMessage}`);
    this.name = 'AiHubError';
    this.data = data;
  }
}
