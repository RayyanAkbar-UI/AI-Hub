import {
  ModelDescriptorSchema,
  simulatedCredits,
  type Locale,
  type ModelDescriptor,
} from '@ai-hub/contracts';

export const MOCK_PRICE_VERSION = 'mock-2026-12';
export const INITIAL_SIMULATED_CREDITS = simulatedCredits(1_000);
export const MOCK_RUN_COST = simulatedCredits(5);

/** Synthetic names only. Never label a fixture with a real provider or model. */
export const mockModels: readonly ModelDescriptor[] = (['A', 'B'] as const).map((letter) =>
  ModelDescriptorSchema.parse({
    id: `mock-model-${letter.toLowerCase()}`,
    provider: 'AI Hub Mock',
    displayName: `Mock Model ${letter}`,
    mode: 'mock',
    capabilities: ['text'],
    contextLimitTokens: 32_000,
    maxOutputTokens: 1_024,
    priceVersion: MOCK_PRICE_VERSION,
    enabled: true,
    unavailableReason: null,
  }),
);

/** Fixed text. It never pretends to have read the prompt. */
export const mockAnswer: Readonly<Record<Locale, readonly string[]>> = {
  id: [
    'Ini adalah contoh jawaban yang telah disiapkan, ',
    'bukan keluaran model AI. ',
    'Untuk hasil yang berguna, nyatakan tujuan Anda, ',
    'berikan konteks yang relevan, ',
    'lalu jelaskan bentuk keluaran yang Anda butuhkan.',
  ],
  en: [
    'This is a prepared sample answer, ',
    'not the output of an AI model. ',
    'For a useful result, state your goal, ',
    'give the relevant context, ',
    'then describe the output you need.',
  ],
};

export const SAMPLE_ARTIFACT = {
  id: '5b0c1f7e-3f0a-4d57-9f0e-2a6c8f1d4b10',
  displayName: 'ai-hub-contoh-sample.md',
  mime: 'text/markdown',
  extension: 'md',
  storageKey: 'fixtures/ai-hub-contoh-sample.md',
  createdAt: '2026-12-23T00:00:00.000Z',
  text: `# AI Hub: berkas contoh / sample file

> Contoh simulasi, bukan hasil AI. / Simulated sample, not an AI result.

## Bahasa Indonesia

Berkas ini membuktikan bahwa unduhan berfungsi tanpa koneksi internet.

- Tujuan: tuliskan hasil yang Anda inginkan.
- Konteks: sertakan fakta yang perlu diketahui.
- Keluaran: jelaskan format dan panjangnya.

## English

This file shows that downloads work without an internet connection.

- Goal: write down the result you want.
- Context: include the facts that matter.
- Output: describe the format and length.
`,
} as const;
