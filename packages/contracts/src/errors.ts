import { z } from 'zod';
import { UuidSchema } from './primitives.ts';

export const ErrorCodeSchema = z.enum([
  'INVALID_INPUT',
  'FORBIDDEN',
  'MODE_DISABLED',
  'CAPABILITY_UNAVAILABLE',
  'QUOTA_EXCEEDED',
  'ESTIMATE_EXPIRED',
  'RATE_LIMITED',
  'PROVIDER_TIMEOUT',
  'JOB_CANCELLED',
  'VALIDATION_FAILED',
  'UNKNOWN_USAGE',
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
