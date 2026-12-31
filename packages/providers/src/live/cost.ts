import { MICRO_IDR_PER_IDR, microIdr, type MicroIdr } from '@ai-hub/contracts';
import {
  add,
  decimal,
  divide,
  larger,
  multiply,
  parseDecimal,
  plusPercent,
  roundUp,
  whole,
  type Fraction,
} from './fraction.ts';
import {
  findPriceGaps,
  type ExchangeRate,
  type Finding,
  type LiveProvider,
  type ModelPrices,
  type PriceContext,
  type PriceGap,
  type PriceRecord,
  type PriceTier,
  type PurchaseFee,
} from './price-record.ts';
import { findShapeProblem, isPlainObject } from './shape.ts';

/** A complete price. Only `completePrice` makes one, and nothing can change it afterwards. */
export interface CompletePrice {
  readonly version: string;
  readonly provider: LiveProvider;
  readonly modelId: string;
  readonly maxInputTokens: number;
  readonly maxOutputTokens: number;
}

interface Calculation {
  readonly prices: ModelPrices;
  /** Micro-rupiah for one US dollar of the price list, with fee, tax and buffer. */
  readonly microIdrPerUsd: Fraction;
}

const calculations = new WeakMap<CompletePrice, Calculation>();

const valueOf = <T>(finding: Finding<T>): T => {
  if (finding.state !== 'verified') throw new TypeError('This part is not verified');
  return finding.value;
};

export type PriceResult =
  | { readonly state: 'complete'; readonly price: CompletePrice }
  | { readonly state: 'incomplete'; readonly gaps: readonly PriceGap[] };

/** Micro-rupiah for one US dollar of a price list or a usage record. */
const microIdrPerUsdOf = (
  fee: PurchaseFee,
  taxPercent: string,
  exchangeRate: ExchangeRate,
  purchaseUsd: string | null,
): Fraction => {
  const minimum = decimal(fee.minimumUsd);
  const byPercent = plusPercent(decimal(fee.percent));
  // A smallest fee is a larger part of a small purchase.
  const withFee =
    minimum.top > 0n && purchaseUsd !== null
      ? larger(byPercent, add(whole(1), divide(minimum, decimal(purchaseUsd))))
      : byPercent;
  return [
    withFee,
    plusPercent(decimal(taxPercent)),
    decimal(exchangeRate.idrPerUsd),
    plusPercent(decimal(exchangeRate.bufferPercent)),
    whole(MICRO_IDR_PER_IDR),
  ].reduce(multiply);
};

/** What an amount in the usage records of the provider is in rupiah. `null` for no plain number. */
export const billInMicroIdr = (
  usd: string,
  ...parts: Parameters<typeof microIdrPerUsdOf>
): MicroIdr | null => {
  const amount = parseDecimal(usd);
  return amount && toMicroIdr([amount], microIdrPerUsdOf(...parts));
};

const complete = (record: PriceRecord, context: PriceContext): CompletePrice => {
  const { exchangeRate, purchaseUsd } = context;
  if (!exchangeRate) throw new TypeError('There is no exchange rate');
  const { maxInputTokens, maxOutputTokens } = valueOf(record.limits);
  const price: CompletePrice = Object.freeze({
    version: record.version,
    provider: record.provider,
    modelId: record.modelId,
    maxInputTokens,
    maxOutputTokens,
  });
  calculations.set(price, {
    prices: structuredClone(valueOf(record.prices)),
    microIdrPerUsd: microIdrPerUsdOf(
      valueOf(record.purchaseFee),
      valueOf(record.tax),
      exchangeRate,
      purchaseUsd,
    ),
  });
  return price;
};

/** Checks every record of this model. With two current ones, nobody knows which price is right. */
export const completePrice = (
  records: readonly PriceRecord[],
  provider: LiveProvider,
  modelId: string,
  context: PriceContext,
): PriceResult => {
  const named = records.filter((item) => item.provider === provider && item.modelId === modelId);
  const isOutOfTime = (record: PriceRecord) =>
    findPriceGaps(record, context).some(
      ({ part, problem }) =>
        (part === 'validFrom' && problem === 'not_yet') ||
        (part === 'validUntil' && problem === 'expired'),
    );
  const current = named.filter((record) => !isOutOfTime(record));
  if (current.length > 1) {
    return { state: 'incomplete', gaps: [{ part: 'prices', problem: 'contradicting' }] };
  }
  const record = current[0] ?? named[0];
  if (!record) return { state: 'incomplete', gaps: [{ part: 'prices', problem: 'missing' }] };
  const gaps = findPriceGaps(record, context);
  return gaps.length > 0
    ? { state: 'incomplete', gaps }
    : { state: 'complete', price: complete(record, context) };
};

const calculationOf = (price: CompletePrice): Calculation => {
  const calculation = calculations.get(price);
  if (!calculation) throw new TypeError('Only a checked price can be used');
  return calculation;
};

/** Everything is added up exactly and rounded up once, at the end. */
const toMicroIdr = (usd: readonly Fraction[], microIdrPerUsd: Fraction): MicroIdr | null => {
  const amount = roundUp(multiply(usd.reduce(add, whole(0)), microIdrPerUsd));
  return amount > BigInt(Number.MAX_SAFE_INTEGER) ? null : microIdr(Number(amount));
};

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

const tokenCost = (tokens: number, usdPerMillion: Fraction): Fraction =>
  divide(multiply(whole(tokens), usdPerMillion), whole(1_000_000));

const otherCosts = (
  counts: Readonly<Record<string, number>>,
  { other }: ModelPrices,
): readonly Fraction[] | null => {
  const costs: Fraction[] = [];
  for (const [name, count] of Object.entries(counts)) {
    const rate = Object.hasOwn(other, name) ? other[name] : undefined;
    if (!isCount(count) || !rate) return null;
    costs.push(divide(multiply(whole(count), decimal(rate.usd)), whole(rate.per)));
  }
  return costs;
};

/** What a request may use at most. A provider has to enforce the output, reasoning included. */
export interface CallLimits {
  readonly maxInputTokens: number;
  readonly maxOutputTokens: number;
  /** Other billed units by name. A unit that is not named must not be used. */
  readonly other?: Readonly<Record<string, number>>;
}

export type HighestCost =
  | { readonly state: 'bounded'; readonly amountMicroIdr: MicroIdr }
  | {
      readonly state: 'refused';
      readonly reason: 'no_bound' | 'above_model_limit' | 'unknown_unit' | 'too_large';
    };

/**
 * The most that a call can cost, from the largest rate that can apply to each token. Any tier up to
 * the longest prompt can apply, and any token of the prompt can be read, written or neither.
 */
export const highestCost = (price: CompletePrice, limits: CallLimits): HighestCost => {
  const calculation = calculationOf(price);
  const refused = (reason: Extract<HighestCost, { state: 'refused' }>['reason']) =>
    ({ state: 'refused', reason }) as const;
  // The type proves nothing about something that was read or put together elsewhere.
  const shape = findShapeProblem(limits, ['maxInputTokens', 'maxOutputTokens'], ['other']);
  if (shape) return refused(shape === 'missing' ? 'no_bound' : 'unknown_unit');
  const { maxInputTokens: input, maxOutputTokens: output, other = {} } = limits;
  if (!isPlainObject(other)) return refused('no_bound');
  if (!isCount(input) || !isCount(output) || input === 0 || output === 0) {
    return refused('no_bound');
  }
  if (input > price.maxInputTokens || output > price.maxOutputTokens) {
    return refused('above_model_limit');
  }
  const { tiers } = calculation.prices;
  const last = tiers.findIndex(({ upToPromptTokens }) => input <= upToPromptTokens);
  const reachable = tiers.slice(0, last + 1).map(({ rates }) => rates);
  const highest = (rates: readonly string[]) => rates.map(decimal).reduce(larger, whole(0));
  const inputRate = highest(
    reachable.flatMap((rates) => [
      rates.input,
      rates.cachedInput,
      ...Object.values(rates.cacheWrites),
    ]),
  );
  const others = otherCosts(other, calculation.prices);
  if (!others) return refused('unknown_unit');
  const amountMicroIdr = toMicroIdr(
    [
      tokenCost(input, inputRate),
      tokenCost(output, highest(reachable.map((rates) => rates.output))),
      ...others,
    ],
    calculation.microIdrPerUsd,
  );
  return amountMicroIdr === null ? refused('too_large') : { state: 'bounded', amountMicroIdr };
};

/** What a provider reported, with every token in exactly one place. */
export interface TokenUsage {
  /** Neither read from a cache nor written to one. */
  readonly input: number;
  readonly cachedInput: number;
  readonly cacheWrites: Readonly<Record<string, number>>;
  /** All output, with the reasoning. */
  readonly output: number;
  /** The part of `output` that was reasoning. Shown, and never billed a second time. */
  readonly reasoning: number;
  readonly other: Readonly<Record<string, number>>;
}

export type RealCost =
  | { readonly state: 'known'; readonly amountMicroIdr: MicroIdr }
  /** The reservation stays held. Nobody guesses an amount. */
  | { readonly state: 'unknown'; readonly reason: 'missing' | 'contradicting' | 'unknown_unit' };

const USAGE_PARTS = [
  'input',
  'cachedInput',
  'cacheWrites',
  'output',
  'reasoning',
  'other',
] as const satisfies readonly (keyof TokenUsage)[];

const tierOf = (tiers: readonly PriceTier[], prompt: number): PriceTier | undefined =>
  tiers.find(({ upToPromptTokens }) => prompt <= upToPromptTokens);

/**
 * What a call has cost. The price is the one from before the call, even if it has expired since.
 * An amount above the reservation is returned as it is: the ledger decides what follows.
 */
export const realCost = (price: CompletePrice, usage: TokenUsage | null): RealCost => {
  const calculation = calculationOf(price);
  const unknown = (reason: Extract<RealCost, { state: 'unknown' }>['reason']) =>
    ({ state: 'unknown', reason }) as const;
  // A report comes from outside, so its type proves nothing. A missing part is not a zero.
  const shape = findShapeProblem(usage, USAGE_PARTS);
  if (shape) return unknown(shape === 'missing' ? 'missing' : 'unknown_unit');
  if (!usage || !isPlainObject(usage.cacheWrites) || !isPlainObject(usage.other)) {
    return unknown('missing');
  }
  const { input, cachedInput, cacheWrites, output, reasoning, other } = usage;
  const writes = Object.entries(cacheWrites);
  const counts = [input, cachedInput, output, reasoning, ...writes.map(([, count]) => count)];
  if (!counts.every(isCount) || reasoning > output) return unknown('contradicting');
  const prompt = writes.reduce((total, [, count]) => total + count, input + cachedInput);
  // Every call sends a question. A report without one is not a report.
  if (prompt === 0) return unknown('contradicting');
  const tier = tierOf(calculation.prices.tiers, prompt);
  if (!tier) return unknown('contradicting');
  const { rates } = tier;
  const written: Fraction[] = [];
  for (const [kind, count] of writes) {
    const rate = Object.hasOwn(rates.cacheWrites, kind) ? rates.cacheWrites[kind] : undefined;
    if (rate === undefined) return unknown('unknown_unit');
    written.push(tokenCost(count, decimal(rate)));
  }
  const others = otherCosts(other, calculation.prices);
  if (!others) return unknown('unknown_unit');
  const amountMicroIdr = toMicroIdr(
    [
      tokenCost(input, decimal(rates.input)),
      tokenCost(cachedInput, decimal(rates.cachedInput)),
      tokenCost(output, decimal(rates.output)),
      ...written,
      ...others,
    ],
    calculation.microIdrPerUsd,
  );
  return amountMicroIdr === null ? unknown('contradicting') : { state: 'known', amountMicroIdr };
};
