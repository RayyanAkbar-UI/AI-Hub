import { z } from 'zod';
import type { ErrorCode } from './errors.ts';
import { MicroIdrSchema, type MicroIdr } from './money.ts';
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

/**
 * Why no real call can start now, whatever the question is. If several apply, the first one in this
 * order is named (`liveOffReasonOf`).
 */
export const LiveOffReasonSchema = z.enum([
  /** The server was started without live mode or without a usable key. */
  'not_configured',
  'not_approved',
  /** An administrator has ended the approval. It never starts again. */
  'stopped',
  /** Amounts differ from the entries, or a provider billed more than was reserved. */
  'ledger_mismatch',
  /** An administrator or the server has paused everything, also simulated tasks. */
  'paused',
  /** The time of the approval has not come yet, or a call could last longer than it. */
  'outside_period',
  'calls_used',
  'amount_used',
  /** The price, the exchange rate or the tax is missing or too old. */
  'price_incomplete',
  /** Nobody can prove the most that a call to this model costs. */
  'cost_not_bounded',
  /** Another real call is going on. This one passes by itself. */
  'busy',
]);
export type LiveOffReason = z.infer<typeof LiveOffReasonSchema>;

/** Why this question is refused although real calls are on. The state never shows these. */
export const LiveRequestRefusalSchema = z.enum([
  /** The approval names another account. Checked before everything else, and tells nothing more. */
  'other_account',
  'other_model',
  /** The highest cost is above what the person accepted. */
  'above_accepted',
  /** The highest cost does not fit into what is left of the approval. */
  'above_remaining',
]);
export type LiveRequestRefusal = z.infer<typeof LiveRequestRefusalSchema>;

/** The code of a refusal. Its reason stands in `details.reason`. Only `busy` may be tried again. */
export const LIVE_REFUSAL_CODES = {
  not_configured: 'MODE_DISABLED',
  not_approved: 'MODE_DISABLED',
  stopped: 'MODE_DISABLED',
  ledger_mismatch: 'MODE_DISABLED',
  paused: 'RUNS_PAUSED',
  outside_period: 'MODE_DISABLED',
  calls_used: 'QUOTA_EXCEEDED',
  amount_used: 'QUOTA_EXCEEDED',
  price_incomplete: 'CAPABILITY_UNAVAILABLE',
  cost_not_bounded: 'CAPABILITY_UNAVAILABLE',
  busy: 'RATE_LIMITED',
  other_account: 'FORBIDDEN',
  other_model: 'CAPABILITY_UNAVAILABLE',
  above_accepted: 'QUOTA_EXCEEDED',
  above_remaining: 'QUOTA_EXCEEDED',
} as const satisfies Record<LiveOffReason | LiveRequestRefusal, ErrorCode>;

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

interface LiveAmounts {
  /** The newest one. Null if there never was one. */
  readonly approval: LiveApproval | null;
  readonly calls: number;
  readonly settledMicroIdr: MicroIdr;
  readonly reservedMicroIdr: MicroIdr;
  readonly held: { readonly count: number; readonly amountMicroIdr: MicroIdr };
}

export interface LiveFacts extends LiveAmounts {
  readonly isConfigured: boolean;
  readonly isStopped: boolean;
  /** The result of the last comparison, and no bill above its reservation since the approval. */
  readonly isLedgerSound: boolean;
  readonly isPaused: boolean;
  readonly now: Date;
  /** The longest that a call can take. */
  readonly callMs: number;
  readonly price: 'bounded' | 'incomplete' | 'not_bounded';
}

const usesAmount = ({ settledMicroIdr, reservedMicroIdr }: LiveAmounts, limit: MicroIdr): boolean =>
  BigInt(settledMicroIdr) + BigInt(reservedMicroIdr) >= BigInt(limit);

/** The only place that decides whether real calls are on. Null if they are. */
export const liveOffReasonOf = (facts: LiveFacts): LiveOffReason | null => {
  const { approval, calls, held, reservedMicroIdr, price } = facts;
  if (!facts.isConfigured) return 'not_configured';
  if (!approval) return 'not_approved';
  if (facts.isStopped) return 'stopped';
  if (!facts.isLedgerSound || held.amountMicroIdr > reservedMicroIdr) return 'ledger_mismatch';
  if (facts.isPaused) return 'paused';
  const now = facts.now.getTime();
  const fits =
    now >= Date.parse(approval.startsAt) && now + facts.callMs <= Date.parse(approval.endsAt);
  // Written like this, so that a time that is not a number is outside too.
  if (!fits) return 'outside_period';
  if (calls >= approval.maxCalls) return 'calls_used';
  if (usesAmount(facts, approval.limitMicroIdr)) return 'amount_used';
  if (price === 'incomplete') return 'price_incomplete';
  if (price !== 'bounded') return 'cost_not_bounded';
  return reservedMicroIdr > held.amountMicroIdr ? 'busy' : null;
};

/**
 * GET /real, for the account that the approval names and for an administrator, and the answer to
 * POST /real/stop. The amounts are shown as they are stored, also if they are wrong. They belong to
 * the approval that is shown. Calls of an earlier one stay with that one, and are in the held list.
 */
export const LiveStatusSchema = z
  .strictObject({
    /**
     * Null while a real call can start. That says nothing about a certain question, which can still
     * be refused with a `LiveRequestRefusal`.
     */
    offReason: LiveOffReasonSchema.nullable(),
    /** The newest one. Null if there never was one. */
    approval: LiveApprovalSchema.nullable(),
    /** Every call that got its mark to be sent, also if it failed or was stopped. */
    calls: CountSchema,
    settledMicroIdr: MicroIdrSchema,
    /** For the call that is going on, and for those whose cost nobody knows yet. */
    reservedMicroIdr: MicroIdrSchema,
    /** The part of `reservedMicroIdr` whose cost nobody knows yet. */
    held: z.strictObject({ count: CountSchema, amountMicroIdr: MicroIdrSchema }),
  })
  .refine(
    ({ offReason, approval }) =>
      offReason === 'not_configured' || (approval === null) === (offReason === 'not_approved'),
    { error: 'Without an approval, that is the reason, and only then', path: ['offReason'] },
  )
  .refine(
    (status) => {
      const { offReason: reason, approval, calls, reservedMicroIdr, held } = status;
      if (!approval) return true;
      const order = LiveOffReasonSchema.options;
      const isAfter = (other: LiveOffReason) =>
        reason === null || order.indexOf(reason) > order.indexOf(other);
      const areCallsUsed = calls >= approval.maxCalls;
      const isAmountUsed = usesAmount(status, approval.limitMicroIdr);
      const isBusy = reservedMicroIdr > held.amountMicroIdr;
      // What the numbers show must be named, unless an earlier reason applies.
      if (held.amountMicroIdr > reservedMicroIdr && isAfter('ledger_mismatch')) return false;
      if (areCallsUsed ? isAfter('calls_used') : reason === 'calls_used') return false;
      if (isAmountUsed ? isAfter('amount_used') : reason === 'amount_used') return false;
      return isBusy ? reason !== null : reason !== 'busy';
    },
    { error: 'The reason does not match the numbers', path: ['offReason'] },
  );
export type LiveStatus = z.infer<typeof LiveStatusSchema>;

/**
 * GET /real/held, for an administrator. It names no person and no content, and also has the calls of
 * earlier approvals.
 */
export const LiveHeldListSchema = z.strictObject({
  reservations: z.array(
    z.strictObject({
      id: UuidSchema,
      /** The one that this money belongs to. A later approval never changes that. */
      approvalId: UuidSchema,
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
 * amount above the reservation is booked too, because the money is gone, and ends the current
 * approval, also if the call belongs to an earlier one.
 */
export const SettleLiveHeldRequestSchema = z.strictObject({ billedMicroIdr: MicroIdrSchema });
export type SettleLiveHeldRequest = z.infer<typeof SettleLiveHeldRequestSchema>;
