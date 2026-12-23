import { z } from 'zod';
import { CapabilitySchema, ModelIdSchema, RunModeSchema } from './primitives.ts';

export const UnavailableReasonSchema = z.enum([
  'mode_disabled',
  'not_verified',
  'missing_price',
  'not_installed',
  'not_authorized',
]);
export type UnavailableReason = z.infer<typeof UnavailableReasonSchema>;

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
  });
export type ModelDescriptor = z.infer<typeof ModelDescriptorSchema>;
