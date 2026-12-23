import { z } from 'zod';
import { LanguagePreferenceSchema } from './locale.ts';
import { ChargeSchema, type Charge } from './money.ts';
import {
  CapabilitySchema,
  CountSchema,
  ModelIdSchema,
  RunModeSchema,
  TimestampSchema,
  UuidSchema,
  type RunMode,
} from './primitives.ts';

export const MAX_PROMPT_CHARS = 32_000;
export const MAX_ATTACHMENTS = 20;

export const TaskTypeSchema = z.enum([
  'ask',
  'compare',
  'council',
  'create',
  'research',
  'studio',
  'agent',
  'code',
  'voice',
  'automation',
]);
export type TaskType = z.infer<typeof TaskTypeSchema>;

export const MemoryScopeSchema = z.enum(['none', 'conversation', 'project']);
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;

export const ToolPolicySchema = z.strictObject({
  allowedCapabilities: z.array(CapabilitySchema),
  /** External or sensitive actions always wait for a person. There is no opt-out in v1. */
  requireApproval: z.literal(true),
});
export type ToolPolicy = z.infer<typeof ToolPolicySchema>;

/** Mock tasks only ever cost simulated credits. Local and live tasks only cost real money. */
export const chargeMatchesMode = (mode: RunMode, charge: Charge): boolean =>
  (mode === 'mock') === (charge.kind === 'simulated');

export const TaskRequestSchema = z
  .strictObject({
    /** Idempotency key chosen by the client. */
    clientRequestId: UuidSchema,
    projectId: UuidSchema.optional(),
    conversationId: UuidSchema.optional(),
    modelId: ModelIdSchema,
    mode: RunModeSchema,
    taskType: TaskTypeSchema,
    prompt: z.string().trim().min(1).max(MAX_PROMPT_CHARS),
    attachmentIds: z.array(UuidSchema).max(MAX_ATTACHMENTS),
    memoryScope: MemoryScopeSchema,
    /** A ceiling the user accepts. The server's own limits still apply. */
    maxCharge: ChargeSchema,
    maxOutputTokens: z.int().positive().max(1_000_000),
    toolPolicy: ToolPolicySchema,
    language: LanguagePreferenceSchema,
  })
  .refine((request) => chargeMatchesMode(request.mode, request.maxCharge), {
    error: 'The charge kind does not match the run mode',
    path: ['maxCharge'],
  });
export type TaskRequest = z.infer<typeof TaskRequestSchema>;

/**
 * Canonical text used to detect a reused clientRequestId with a different payload.
 * Interface language is left out, because switching it must not change what a task is.
 */
export const idempotencyPayload = (request: TaskRequest): string => {
  const { language, ...rest } = request;
  return canonicalJson({ ...rest, responseLanguage: language.responseLanguage });
};

const canonicalJson = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );

export const EstimateWarningSchema = z.enum(['low_balance', 'simulated', 'context_near_limit']);

export const EstimateSchema = z
  .strictObject({
    estimateId: UuidSchema,
    /** The state the estimate was made for. A reset makes it unusable. */
    epoch: UuidSchema,
    mode: RunModeSchema,
    priceVersion: z.string().min(1).max(100),
    worstCaseCharge: ChargeSchema,
    expiresAt: TimestampSchema,
    limits: z.strictObject({
      maxOutputTokens: z.int().positive(),
      maxSteps: z.int().positive(),
      timeoutSeconds: z.int().positive(),
    }),
    featureFlags: z.array(z.string().min(1).max(64)),
    breakdown: z.array(
      z.strictObject({
        item: z.enum(['model_input', 'model_output', 'tool', 'gateway', 'tax']),
        charge: ChargeSchema,
      }),
    ),
    warnings: z.array(EstimateWarningSchema),
  })
  .refine((estimate) => chargeMatchesMode(estimate.mode, estimate.worstCaseCharge), {
    error: 'The charge kind does not match the run mode',
    path: ['worstCaseCharge'],
  })
  .superRefine((estimate, context) => {
    for (const [index, { charge }] of estimate.breakdown.entries()) {
      if (charge.kind === estimate.worstCaseCharge.kind) continue;
      context.addIssue({
        code: 'custom',
        message: 'Every breakdown charge must be the same kind as the total',
        path: ['breakdown', index, 'charge'],
      });
    }
  });
export type Estimate = z.infer<typeof EstimateSchema>;

export const UsageStatusSchema = z.enum(['estimated', 'confirmed', 'unresolved']);

export const UsageSchema = z
  .strictObject({
    /** The provider's own reference. Null for mock runs, which have no provider. */
    providerRequestId: z.string().min(1).max(200).nullable(),
    reportedAt: TimestampSchema,
    inputTokens: CountSchema.nullable(),
    outputTokens: CountSchema.nullable(),
    /** Already included in outputTokens when the provider reports it that way. */
    reasoningTokens: CountSchema.nullable(),
    cachedInputTokens: CountSchema.nullable(),
    toolCharge: ChargeSchema.nullable(),
    /** Total for the run, including toolCharge. */
    totalCharge: ChargeSchema,
    priceVersion: z.string().min(1).max(100),
    status: UsageStatusSchema,
  })
  .refine(({ toolCharge, totalCharge }) => (toolCharge ?? totalCharge).kind === totalCharge.kind, {
    error: 'The tool charge must be the same kind as the total',
    path: ['toolCharge'],
  });
export type Usage = z.infer<typeof UsageSchema>;
