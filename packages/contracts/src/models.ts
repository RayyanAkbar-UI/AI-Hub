import { z } from 'zod';
import { ChargeSchema } from './money.ts';
import { CapabilitySchema, CountSchema, ModelIdSchema, RunModeSchema } from './primitives.ts';

export const UnavailableReasonSchema = z.enum([
  'mode_disabled',
  'not_verified',
  'missing_price',
  'not_installed',
  'not_authorized',
]);
export type UnavailableReason = z.infer<typeof UnavailableReasonSchema>;

/** How strong a model is meant to be. The list of models says it, and nobody derives it from a price. */
export const ModelTierSchema = z.enum(['economy', 'balanced', 'frontier']);
export type ModelTier = z.infer<typeof ModelTierSchema>;

export const ModelDescriptorSchema = z
  .strictObject({
    id: ModelIdSchema,
    provider: z.string().min(1).max(100),
    displayName: z.string().min(1).max(100),
    mode: RunModeSchema,
    capabilities: z.array(CapabilitySchema).min(1),
    contextLimitTokens: z.int().positive(),
    maxOutputTokens: z.int().positive(),
    priceVersion: z.string().min(1).max(100).nullable(),
    /** Absent if nobody has classified the model. Such a model is never suggested. */
    tier: ModelTierSchema.optional(),
    /** The most that one answer costs. Absent if there is no price. */
    answerCharge: ChargeSchema.optional(),
    enabled: z.boolean(),
    unavailableReason: UnavailableReasonSchema.nullable(),
  })
  .refine((model) => model.enabled === (model.unavailableReason === null), {
    error: 'A disabled model needs a reason, and an enabled model must not have one',
    path: ['unavailableReason'],
  })
  .refine((model) => !(model.enabled && model.mode === 'live' && model.priceVersion === null), {
    error: 'A live model without a verified price must stay disabled',
    path: ['priceVersion'],
  })
  .refine(
    ({ mode, answerCharge }) =>
      !answerCharge || (mode === 'mock') === (answerCharge.kind === 'simulated'),
    { error: 'The charge kind does not match the mode', path: ['answerCharge'] },
  );
export type ModelDescriptor = z.infer<typeof ModelDescriptorSchema>;

/**
 * What the person prefers when AI Hub suggests a model. `economy` means the lowest cost of all
 * capable models. The other two mean the lowest cost within their tier.
 */
export const RoutePreferenceSchema = ModelTierSchema;
export type RoutePreference = z.infer<typeof RoutePreferenceSchema>;

/**
 * The suggested model, or the reason why there is none. A tier without a capable model gives none:
 * nobody gets a weaker or a more expensive model than they asked for without a decision.
 */
export const ModelSuggestionSchema = z
  .strictObject({
    preference: RoutePreferenceSchema,
    modelId: ModelIdSchema.nullable(),
    reason: z.enum(['lowest_cost', 'lowest_cost_in_tier', 'none_capable', 'none_in_tier']),
    /** The most that one answer of this model costs. */
    answerCharge: ChargeSchema.nullable(),
    /** How many models can do the task, in every tier. */
    capableModels: CountSchema,
  })
  .refine(
    ({ modelId, answerCharge, reason }) =>
      (modelId === null) === reason.startsWith('none') &&
      (modelId === null) === (answerCharge === null),
    { error: 'A suggestion names a model and its cost, or why there is none' },
  );
export type ModelSuggestion = z.infer<typeof ModelSuggestionSchema>;
