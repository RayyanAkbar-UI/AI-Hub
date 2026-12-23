import { ModelDescriptorSchema, type ModelDescriptor } from '@ai-hub/contracts';

export const MOCK_PRICE_VERSION = 'mock-2026-12';

/** Synthetic names only. Never label a fixture with a real provider or model. */
export const mockModels: readonly ModelDescriptor[] = (['A', 'B'] as const).map((letter) =>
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
    enabled: true,
    unavailableReason: null,
  }),
);
