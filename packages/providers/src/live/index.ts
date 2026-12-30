/*
 * For the local server and nobody else (ADR-027). The demo page, the page of the server, the Windows
 * app and the extension must never reach this folder. A test follows their imports.
 */
export { completePrice, type CompletePrice, type PriceResult } from './cost.ts';
export {
  LIVE_LIMITS,
  type HighestCostOfCall,
  type LiveCall,
  type LiveLimits,
  type LiveModelProvider,
  type LiveProviderOptions,
} from './live-provider.ts';
export { createOpenAiProvider } from './openai.ts';
export { convertBill, createPriceCheck, withInputs, type PriceInputs } from './price-inputs.ts';
export {
  findPriceGaps,
  MAX_EXCHANGE_RATE_AGE_DAYS,
  type ExchangeRate,
  type Finding,
  type LiveProvider,
  type PriceContext,
  type PriceGap,
  type PriceRecord,
  type PurchaseFee,
  type Source,
} from './price-record.ts';
export { onlyQuestions } from './question-only.ts';
export { PRICE_RECORDS } from './records.ts';
export type { LiveRequest, LiveResponse, LiveTransport } from './transport.ts';
