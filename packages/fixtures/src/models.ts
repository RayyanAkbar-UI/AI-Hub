import {
  ModelDescriptorSchema,
  simulatedCredits,
  type ModelDescriptor,
  type ModelTier,
} from '@ai-hub/contracts';

export const MOCK_PRICE_VERSION = 'mock-2026-12';

/**
 * The tiers and prices are invented and say nothing about real models. The first two models are the
 * oldest, and stay first because the interface chooses them unless the person says otherwise.
 */
const MODELS: readonly (readonly [letter: string, tier: ModelTier, credits: number])[] = [
  ['A', 'balanced', 5],
  ['B', 'balanced', 5],
  ['C', 'economy', 2],
  ['D', 'frontier', 12],
];

/** Synthetic names only. Never label a fixture with a real provider or model. */
export const mockModels: readonly ModelDescriptor[] = MODELS.map(([letter, tier, credits]) =>
  ModelDescriptorSchema.parse({
    id: `mock-model-${letter.toLowerCase()}`,
    provider: 'AI Hub Mock',
    displayName: `Mock Model ${letter}`,
    mode: 'mock',
    capabilities: [
      'text',
      'tools',
      'image_output',
      'video_output',
      'audio_in',
      'audio_out',
      'search',
      'computer',
      'code',
    ],
    contextLimitTokens: 32_000,
    maxOutputTokens: 1_024,
    priceVersion: MOCK_PRICE_VERSION,
    tier,
    answerCharge: { kind: 'simulated', simulatedCredits: simulatedCredits(credits) },
    enabled: true,
    unavailableReason: null,
  }),
);
