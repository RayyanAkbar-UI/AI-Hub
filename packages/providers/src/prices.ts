import { microIdr, simulatedCredits, type Charge } from '@ai-hub/contracts';
import { MOCK_PRICE_VERSION, mockModels } from '@ai-hub/fixtures';

/** What one answer costs, whatever its length. */
export interface AnswerPrice {
  readonly priceVersion: string;
  readonly charge: Charge;
}

/** The prices of one version. A model that it does not name has no known price. */
export interface PriceList {
  readonly priceVersion: string;
  readonly chargeOf: (modelId: string) => Charge | undefined;
}

/** What one answer of the two balanced simulated models costs. */
export const MOCK_ANSWER_CREDITS = simulatedCredits(5);

const MOCK_PRICES: PriceList = {
  priceVersion: MOCK_PRICE_VERSION,
  chargeOf: (modelId) => mockModels.find(({ id }) => id === modelId)?.answerCharge,
};

/** What one answer of a simulated model costs. Its descriptor shows the same amount. */
export const mockPriceOf = (modelId: string): AnswerPrice | undefined => {
  const charge = MOCK_PRICES.chargeOf(modelId);
  return charge && { priceVersion: MOCK_PRICE_VERSION, charge };
};

/** A known price of zero: nobody bills for a model on the person's own computer. */
export const LOCAL_ANSWER_PRICE: AnswerPrice = {
  priceVersion: 'local-no-charge-1',
  charge: { kind: 'real', currency: 'IDR', amountMicroIdr: microIdr(0) },
};

/** Every price that is known. There is none for a live model. */
export const KNOWN_PRICES: readonly PriceList[] = [
  MOCK_PRICES,
  { priceVersion: LOCAL_ANSWER_PRICE.priceVersion, chargeOf: () => LOCAL_ANSWER_PRICE.charge },
];
