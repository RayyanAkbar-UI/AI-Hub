import { z } from 'zod';
import { MicroIdrSchema } from './money.ts';
import { CountSchema, ModelIdSchema, TimestampSchema, UuidSchema } from './primitives.ts';
import { TaskRequestSchema } from './tasks.ts';

/*
 * Answers of a real provider under an approval with an amount and a last day (ADR-027). Every amount
 * is real money in micro-rupiah. Nothing here can be added to or paid with simulated credits.
 */

/** The most that an approval can allow. An approval names its own, usually lower, numbers. */
export const LIVE_BOUNDS = {
  questionChars: 2_000,
  outputTokens: 1_500,
  calls: 100,
  days: 31,
} as const;

/** A single question. Everything that would add a call, a tool or stored content is refused. */
export const LiveTaskRequestSchema = TaskRequestSchema.refine(({ mode }) => mode === 'live', {
  error: 'Only live mode costs real money',
  path: ['mode'],
})
  .refine(({ taskType }) => taskType === 'ask', {
    error: 'A real model only answers questions',
    path: ['taskType'],
  })
  .refine(({ prompt }) => prompt.length <= LIVE_BOUNDS.questionChars, {
    error: 'The question is too long for a real model',
    path: ['prompt'],
  })
  .refine(({ maxOutputTokens }) => maxOutputTokens <= LIVE_BOUNDS.outputTokens, {
    error: 'The answer may be too long',
    path: ['maxOutputTokens'],
  })
  .refine(
    ({ toolPolicy }) => toolPolicy.allowedCapabilities.every((capability) => capability === 'text'),
    { error: 'A real model has no tools', path: ['toolPolicy'] },
  )
  .refine(({ reviewModelId }) => reviewModelId === undefined, {
    error: 'A review would be a second call',
    path: ['reviewModelId'],
  })
  .refine(({ routePreference }) => routePreference === undefined, {
    error: 'The approval names the model, so nothing is suggested',
    path: ['routePreference'],
  })
  .refine(
    ({ attachmentIds, memoryScope, projectId, instructionId, isTemporary }) =>
      attachmentIds.length === 0 &&
      memoryScope === 'none' &&
      projectId === undefined &&
      instructionId === undefined &&
      isTemporary === undefined,
    { error: 'Only the question itself is sent', path: ['memoryScope'] },
  );

/** POST /real/estimates. The routes for simulated tasks go on refusing live mode. */
export const CreateLiveEstimateRequestSchema = z.strictObject({
  request: LiveTaskRequestSchema,
  epoch: UuidSchema,
});
export type CreateLiveEstimateRequest = z.infer<typeof CreateLiveEstimateRequestSchema>;

/** POST /real/runs */
export const CreateLiveRunRequestSchema = z.strictObject({
  request: LiveTaskRequestSchema,
  estimateId: UuidSchema,
  epoch: UuidSchema,
});
export type CreateLiveRunRequest = z.infer<typeof CreateLiveRunRequestSchema>;

/** Why no real call can start. The first one that applies, in this order. */
export const LiveOffReasonSchema = z.enum([
  /** The server was started without live mode or without a usable key. */
  'not_configured',
  'not_approved',
  /** An administrator has ended the approval. It never starts again. */
  'stopped',
  /** Amounts differ from the entries, or a provider billed more than was reserved. */
  'ledger_mismatch',
  /** The time of the approval has not come yet or is over. */
  'outside_period',
  'calls_used',
  'amount_used',
  /** The price, the exchange rate or the tax is missing or too old. */
  'price_incomplete',
]);
export type LiveOffReason = z.infer<typeof LiveOffReasonSchema>;

/** Written only by a command on the computer of the server, and never changed. */
export const LiveApprovalSchema = z
  .strictObject({
    id: UuidSchema,
    provider: z.enum(['openai', 'anthropic']),
    modelId: ModelIdSchema,
    limitMicroIdr: MicroIdrSchema.refine((amount) => amount > 0),
    maxCalls: z.int().positive().max(LIVE_BOUNDS.calls),
    startsAt: TimestampSchema,
    endsAt: TimestampSchema,
  })
  .refine(
    ({ startsAt, endsAt }) => {
      const length = Date.parse(endsAt) - Date.parse(startsAt);
      return length > 0 && length <= LIVE_BOUNDS.days * 86_400_000;
    },
    { error: 'An approval needs an end, at most 31 days after its start', path: ['endsAt'] },
  );
export type LiveApproval = z.infer<typeof LiveApprovalSchema>;

/**
 * GET /real, for the account that the approval names and for an administrator, and the answer to
 * POST /real/stop. The amounts are shown as they are stored, also if they are wrong.
 */
export const LiveStatusSchema = z
  .strictObject({
    /** Null while a real call can start. */
    offReason: LiveOffReasonSchema.nullable(),
    /** The newest one. Null if there never was one. */
    approval: LiveApprovalSchema.nullable(),
    /** Every call whose money was reserved, also if it failed or was stopped. */
    calls: CountSchema,
    settledMicroIdr: MicroIdrSchema,
    /** For calls that are going on, and for those whose cost nobody knows yet. */
    reservedMicroIdr: MicroIdrSchema,
    /** The part of `reservedMicroIdr` whose cost nobody knows yet. */
    held: z.strictObject({ count: CountSchema, amountMicroIdr: MicroIdrSchema }),
  })
  .refine(
    ({ offReason, approval }) =>
      approval !== null || offReason === 'not_configured' || offReason === 'not_approved',
    { error: 'Nothing is on without an approval', path: ['offReason'] },
  )
  .refine(
    ({ offReason, approval, calls, settledMicroIdr, reservedMicroIdr, held }) =>
      offReason !== null ||
      (approval !== null &&
        calls < approval.maxCalls &&
        held.amountMicroIdr <= reservedMicroIdr &&
        BigInt(settledMicroIdr) + BigInt(reservedMicroIdr) < BigInt(approval.limitMicroIdr)),
    { error: 'Nothing is on once the calls or the amount are used', path: ['offReason'] },
  );
export type LiveStatus = z.infer<typeof LiveStatusSchema>;

/** GET /real/held, for an administrator. It names no person and no content. */
export const LiveHeldListSchema = z.strictObject({
  reservations: z.array(
    z.strictObject({
      id: UuidSchema,
      amountMicroIdr: MicroIdrSchema,
      /** What the provider reported before the call failed. Null if it reported nothing usable. */
      reportedMicroIdr: MicroIdrSchema.nullable(),
      heldSince: TimestampSchema,
    }),
  ),
});
export type LiveHeldList = z.infer<typeof LiveHeldListSchema>;

/**
 * POST /real/held/:id/settle. Books what the provider really billed, read from its own records. An
 * amount above the reservation is booked too, because the money is gone, and ends the approval.
 */
export const SettleLiveHeldRequestSchema = z.strictObject({ billedMicroIdr: MicroIdrSchema });
export type SettleLiveHeldRequest = z.infer<typeof SettleLiveHeldRequestSchema>;
