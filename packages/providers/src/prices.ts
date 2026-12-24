import { microIdr, simulatedCredits, type Charge } from '@ai-hub/contracts';
import { MOCK_PRICE_VERSION } from '@ai-hub/fixtures';

/** What one answer costs, whatever its length. */
export interface AnswerPrice {
  readonly priceVersion: string;
  readonly charge: Charge;
}

/** What one simulated answer costs. */
export const MOCK_ANSWER_CREDITS = simulatedCredits(5);

export const MOCK_ANSWER_PRICE: AnswerPrice = {
  priceVersion: MOCK_PRICE_VERSION,
  charge: { kind: 'simulated', simulatedCredits: MOCK_ANSWER_CREDITS },
};

/** A known price of zero: nobody bills for a model on the person's own computer. */
export const LOCAL_ANSWER_PRICE: AnswerPrice = {
  priceVersion: 'local-no-charge-1',
  charge: { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(0) },
};

/** Every price that is known. There is none for a live model. */
export const KNOWN_PRICES: readonly AnswerPrice[] = [MOCK_ANSWER_PRICE, LOCAL_ANSWER_PRICE];
