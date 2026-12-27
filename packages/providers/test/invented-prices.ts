import type { LiveProvider, PriceRecord, Source } from '../src/live/price-record.ts';
import { INVENTED_MODEL } from './invented-answers.ts';

/* A complete record, so that the adapters can be tested. No real model has one. */

const source: Source = {
  url: 'https://prices.example/models',
  readOn: '2026-12-27',
  wording: 'Invented for a test',
};
const verified = <T>(value: T) => ({ state: 'verified', value, source }) as const;

const recordOf = (provider: LiveProvider): PriceRecord => ({
  version: 'invented-1',
  provider,
  modelId: INVENTED_MODEL,
  currency: 'USD',
  validFrom: null,
  validUntil: null,
  limits: verified({ maxInputTokens: 50_000, maxOutputTokens: 1_000 }),
  prices: verified({
    tiers: [
      {
        upToPromptTokens: 50_000,
        rates: { input: '1', cachedInput: '0.1', output: '5', cacheWrites: {} },
      },
    ],
    other: {},
  }),
  reasoning: verified('part_of_output'),
  purchaseFee: verified({ percent: '0', minimumUsd: '0' }),
  tax: verified('0'),
  commercialUse: verified('allowed'),
  indonesia: verified('available'),
  training: verified('never'),
  retentionDays: verified(30),
  spendingCap: verified('exact'),
});

const NOW = new Date('2026-12-28T00:00:00.000Z');
export const pricesOf = (...providers: readonly LiveProvider[]) => ({
  records: providers.map(recordOf),
  exchangeRate: () => ({ idrPerUsd: '10000', bufferPercent: '0', source }),
  purchaseUsd: '100',
  now: () => NOW,
});
