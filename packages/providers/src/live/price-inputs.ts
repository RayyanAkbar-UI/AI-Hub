import type { MicroIdr } from '@ai-hub/contracts';
import { createAnthropicProvider } from './anthropic.ts';
import { billInMicroIdr } from './cost.ts';
import type { LiveModelProvider, LiveProviderOptions } from './live-provider.ts';
import { createOpenAiProvider } from './openai.ts';
import type { ExchangeRate, PriceRecord, PurchaseFee, Source } from './price-record.ts';
import { PRICE_RECORDS } from './records.ts';

/*
 * What no page of a provider says for everybody: the tax, the fee and the exchange rate. Somebody
 * enters them on the computer of the server, each with its source. They are checked like every other
 * part of a price, and are never a part of this repository.
 */

export interface PriceInputs {
  /** Percent, for a customer in Indonesia. */
  readonly tax: { readonly percent: string; readonly source: Source };
  readonly purchaseFee: PurchaseFee & { readonly source: Source };
  readonly exchangeRate: ExchangeRate;
  readonly purchaseUsd: string | null;
}

/** The recorded prices together with what was entered. With `null`, the price stays incomplete. */
export const withInputs = (
  inputs: PriceInputs | null,
  records: readonly PriceRecord[] = PRICE_RECORDS,
): Pick<LiveProviderOptions, 'records' | 'exchangeRate' | 'purchaseUsd'> => {
  if (!inputs) return { records, exchangeRate: () => null, purchaseUsd: null };
  const { tax, purchaseFee, exchangeRate, purchaseUsd } = inputs;
  const { source, percent, minimumUsd } = purchaseFee;
  return {
    records: records.map((record) => ({
      ...record,
      tax: { state: 'verified', value: tax.percent, source: tax.source },
      purchaseFee: { state: 'verified', value: { percent, minimumUsd }, source },
    })),
    exchangeRate: () => exchangeRate,
    purchaseUsd,
  };
};

const CREATE = { openai: createOpenAiProvider, anthropic: createAnthropicProvider } as const;

/** Only the highest cost of a call. It needs no key, and nothing can be sent with it. */
export const createPriceCheck = (
  provider: keyof typeof CREATE,
  inputs: PriceInputs | null,
  now?: () => Date,
): Pick<LiveModelProvider, 'highestCostOf'> => {
  const { highestCostOf } = CREATE[provider]({
    ...withInputs(inputs),
    transport: async () => Promise.reject(new Error('A price check sends nothing')),
    ...(now && { now }),
  });
  return { highestCostOf };
};

/**
 * What an amount in the usage records of the provider is in rupiah, with the same fee, tax, rate and
 * buffer as every other cost. `null` unless it is a plain number of US dollars.
 */
export const convertBill = (
  { purchaseFee, tax, exchangeRate, purchaseUsd }: PriceInputs,
  usd: string,
): MicroIdr | null => billInMicroIdr(usd, purchaseFee, tax.percent, exchangeRate, purchaseUsd);
