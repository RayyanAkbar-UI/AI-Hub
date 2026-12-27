import { isLess, parseDecimal } from './fraction.ts';
import { findShapeProblem, isPlainObject, type PlainObject } from './shape.ts';

/*
 * What has to be known about a model of a provider before a call could cost real money. A complete
 * record switches nothing on: the registry has no live mode. See ADR-026.
 */

export type LiveProvider = 'openai' | 'anthropic' | 'google' | 'openrouter';

/** An official page of the provider or of an authority, and the day of the copy that was read. */
export interface Source {
  readonly url: string;
  readonly readOn: string;
  /** The words of the page that carry the finding, shortened. The page itself decides. */
  readonly wording: string;
}

/** `unclear` also stands for a page that could not be read. It is never filled from memory. */
export type Finding<T> =
  | { readonly state: 'verified'; readonly value: T; readonly source: Source }
  | { readonly state: 'unclear'; readonly why: string };

/** US dollars for one million tokens, as plain decimal numbers. */
export interface TokenRates {
  readonly input: string;
  readonly cachedInput: string;
  readonly output: string;
  /** By the name of the kind, for example "5m". Empty only if the provider bills no writes. */
  readonly cacheWrites: Readonly<Record<string, string>>;
}

export interface PriceTier {
  /** The longest prompt of this tier, with all cached parts. The tier covers the whole request. */
  readonly upToPromptTokens: number;
  readonly rates: TokenRates;
}

/** Something that is billed besides tokens, for example 10 dollars for 1,000 searches. */
export interface OtherRate {
  readonly usd: string;
  readonly per: number;
}

export interface ModelPrices {
  /** From short to long prompts. The last one ends at the longest prompt that the model takes. */
  readonly tiers: readonly PriceTier[];
  readonly other: Readonly<Record<string, OtherRate>>;
}

export interface PurchaseFee {
  readonly percent: string;
  /** The least that is charged for one purchase of credits, in US dollars. "0" if there is none. */
  readonly minimumUsd: string;
}

export interface PriceRecord {
  readonly version: string;
  readonly provider: LiveProvider;
  /** Exactly as the provider names it in a request. */
  readonly modelId: string;
  readonly currency: 'USD';
  /** When these prices begin and end, if the provider says so. Otherwise `null`. */
  readonly validFrom: string | null;
  readonly validUntil: string | null;
  readonly limits: Finding<{ readonly maxInputTokens: number; readonly maxOutputTokens: number }>;
  readonly prices: Finding<ModelPrices>;
  /** Reasoning is billed as output, and the output limit of a request covers it. */
  readonly reasoning: Finding<'part_of_output'>;
  readonly purchaseFee: Finding<PurchaseFee>;
  /** Percent on top of price and fee, for a customer in Indonesia. */
  readonly tax: Finding<string>;
  /** Whether AI Hub, an assistant for other people, may use the model. */
  readonly commercialUse: Finding<'allowed' | 'refused'>;
  readonly indonesia: Finding<'available' | 'unavailable'>;
  readonly training: Finding<'never' | 'possible'>;
  readonly retentionDays: Finding<number>;
  readonly spendingCap: Finding<'exact' | 'delayed' | 'none'>;
}

/** Chosen for planning and never part of this repository. */
export interface ExchangeRate {
  readonly idrPerUsd: string;
  /** Added for the rate of a bank or card and for changes until the bill. */
  readonly bufferPercent: string;
  readonly source: Source;
}

export interface PriceContext {
  readonly at: Date;
  /** How long a call may take. Its prices have to hold until its end. */
  readonly callMs: number;
  readonly exchangeRate: ExchangeRate | null;
  /** What one purchase of credits would be, in US dollars. Decides about a smallest fee. */
  readonly purchaseUsd: string | null;
}

const FINDINGS = [
  'limits',
  'prices',
  'reasoning',
  'purchaseFee',
  'tax',
  'commercialUse',
  'indonesia',
  'training',
  'retentionDays',
  'spendingCap',
] as const satisfies readonly (keyof PriceRecord)[];
type FindingPart = (typeof FINDINGS)[number];

const PLAIN = [
  'version',
  'provider',
  'modelId',
  'currency',
  'validFrom',
  'validUntil',
] as const satisfies readonly (keyof PriceRecord)[];

export type PricePart = FindingPart | (typeof PLAIN)[number] | 'exchangeRate' | 'purchaseUsd';

export type PriceProblem =
  'missing' | 'unclear' | 'expired' | 'not_yet' | 'contradicting' | 'refused' | 'unknown_part';

export interface PriceGap {
  /** One of `PricePart`, or the name of a part that nobody knows. */
  readonly part: string;
  readonly problem: PriceProblem;
}

const DAY_MS = 86_400_000;
/** Prices and terms are read again after this many days. */
export const MAX_SOURCE_AGE_DAYS = 30;
export const MAX_EXCHANGE_RATE_AGE_DAYS = 7;

const PROVIDERS: readonly unknown[] = [
  'openai',
  'anthropic',
  'google',
  'openrouter',
] satisfies readonly LiveProvider[];

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0;
const isRate = (value: unknown): value is string => {
  const rate = parseDecimal(value);
  return rate !== null && rate.top > 0n;
};

/** The start of a day such as "2026-12-27", or `null`. */
const dayStart = (value: unknown): number | null => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value) ? time : null;
};

const checkSource = (
  source: unknown,
  { at, callMs }: PriceContext,
  maxAgeDays: number,
): PriceProblem | null => {
  const shape = findShapeProblem(source, ['url', 'readOn', 'wording']);
  if (shape) return shape;
  if (!isPlainObject(source) || !isText(source['wording'])) return 'missing';
  if (typeof source['url'] !== 'string' || !/^https:\/\/[^\s/]+\.[^\s]+$/.test(source['url'])) {
    return 'missing';
  }
  const readOn = dayStart(source['readOn']);
  if (readOn === null) return 'missing';
  if (readOn > at.getTime()) return 'contradicting';
  return at.getTime() + callMs >= readOn + maxAgeDays * DAY_MS ? 'expired' : null;
};

const checkRates = (rates: unknown): PriceProblem | null => {
  const shape = findShapeProblem(rates, ['input', 'cachedInput', 'output', 'cacheWrites']);
  if (shape) return shape;
  if (!isPlainObject(rates)) return 'missing';
  const { input, cachedInput, output, cacheWrites } = rates;
  if (!isRate(input) || !isRate(cachedInput) || !isRate(output)) return 'missing';
  if (!isPlainObject(cacheWrites) || !Object.values(cacheWrites).every(isRate)) return 'missing';
  const [full, cached] = [parseDecimal(input), parseDecimal(cachedInput)];
  // Reading from a cache is a discount everywhere. A higher rate means a mix-up of columns.
  return full && cached && isLess(full, cached) ? 'contradicting' : null;
};

const isDecimal = (value: unknown): boolean => parseDecimal(value) !== null;

/** Exactly these parts, and each of them as it has to be. */
const checkParts =
  (parts: Readonly<Record<string, (part: unknown) => boolean>>) =>
  (value: unknown): PriceProblem | null =>
    findShapeProblem(value, Object.keys(parts)) ??
    (isPlainObject(value) && Object.entries(parts).every(([name, isGood]) => isGood(value[name]))
      ? null
      : 'missing');

const checkOtherRate = checkParts({ usd: isRate, per: isCount });

const checkPrices = (value: unknown): PriceProblem | null => {
  const shape = findShapeProblem(value, ['tiers', 'other']);
  if (shape) return shape;
  if (!isPlainObject(value) || !Array.isArray(value['tiers']) || !isPlainObject(value['other'])) {
    return 'missing';
  }
  const tiers: readonly unknown[] = value['tiers'];
  if (tiers.length === 0) return 'missing';
  let last = 0;
  let kinds: string | null = null;
  for (const tier of tiers) {
    const tierShape = findShapeProblem(tier, ['upToPromptTokens', 'rates']);
    if (tierShape) return tierShape;
    if (!isPlainObject(tier) || !isCount(tier['upToPromptTokens'])) return 'missing';
    const problem = checkRates(tier['rates']);
    if (problem) return problem;
    if (tier['upToPromptTokens'] <= last) return 'contradicting';
    last = tier['upToPromptTokens'];
    const own = Object.keys((tier['rates'] as TokenRates).cacheWrites)
      .sort()
      .join();
    if (kinds !== null && kinds !== own) return 'contradicting';
    kinds = own;
  }
  for (const rate of Object.values(value['other'])) {
    const problem = checkOtherRate(rate);
    if (problem) return problem;
  }
  return null;
};

const oneOf =
  (good: string, ...refused: readonly string[]) =>
  (value: unknown): PriceProblem | null =>
    value === good
      ? null
      : typeof value === 'string' && refused.includes(value)
        ? 'refused'
        : 'missing';

const CHECKS: Readonly<Record<FindingPart, (value: unknown) => PriceProblem | null>> = {
  limits: checkParts({ maxInputTokens: isCount, maxOutputTokens: isCount }),
  prices: checkPrices,
  reasoning: oneOf('part_of_output'),
  purchaseFee: checkParts({ percent: isDecimal, minimumUsd: isDecimal }),
  tax: (value) => (isDecimal(value) ? null : 'missing'),
  commercialUse: oneOf('allowed', 'refused'),
  indonesia: oneOf('available', 'unavailable'),
  training: oneOf('never', 'possible'),
  retentionDays: (value) => (Number.isSafeInteger(value) && Number(value) >= 0 ? null : 'missing'),
  // A cap that reacts late is accepted, because the limits of AI Hub decide first.
  spendingCap: (value) => (value === 'delayed' ? null : oneOf('exact', 'none')(value)),
};

const checkPlain = (record: PlainObject, context: PriceContext) => {
  const gaps: PriceGap[] = [];
  const add = (part: PricePart, problem: PriceProblem) => gaps.push({ part, problem });
  if (!isText(record['version'])) add('version', 'missing');
  if (!isText(record['modelId'])) add('modelId', 'missing');
  if (!PROVIDERS.includes(record['provider'])) add('provider', 'missing');
  if (record['currency'] !== 'USD') add('currency', 'missing');
  const time = (part: 'validFrom' | 'validUntil'): number | null => {
    const value = record[part];
    if (value === null) return null;
    const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
    if (!Number.isNaN(parsed)) return parsed;
    add(part, 'missing');
    return null;
  };
  const from = time('validFrom');
  const until = time('validUntil');
  if (from !== null && until !== null && from >= until) add('validUntil', 'contradicting');
  if (from !== null && context.at.getTime() < from) add('validFrom', 'not_yet');
  if (until !== null && context.at.getTime() + context.callMs >= until) {
    add('validUntil', 'expired');
  }
  return gaps;
};

const checkFinding = (part: FindingPart, value: unknown, context: PriceContext) => {
  if (!isPlainObject(value)) return 'missing';
  if (value['state'] === 'unclear') return 'unclear';
  if (value['state'] !== 'verified') return 'missing';
  const shape = findShapeProblem(value, ['state', 'value', 'source']);
  if (shape) return shape;
  return checkSource(value['source'], context, MAX_SOURCE_AGE_DAYS) ?? CHECKS[part](value['value']);
};

const CONTEXT: readonly string[] = [
  'at',
  'callMs',
  'exchangeRate',
  'purchaseUsd',
] satisfies readonly (keyof PriceContext)[];

const checkContext = (record: PlainObject, context: PriceContext) => {
  const gaps: PriceGap[] = [];
  const rate: unknown = context.exchangeRate;
  const problem =
    checkParts({ idrPerUsd: isRate, bufferPercent: isDecimal, source: isPlainObject })(rate) ??
    checkSource(isPlainObject(rate) ? rate['source'] : null, context, MAX_EXCHANGE_RATE_AGE_DAYS);
  if (problem) gaps.push({ part: 'exchangeRate', problem });
  for (const part of Object.keys(context)) {
    if (!CONTEXT.includes(part)) gaps.push({ part, problem: 'unknown_part' });
  }
  const fee = record['purchaseFee'];
  const minimum =
    isPlainObject(fee) && isPlainObject(fee['value']) ? fee['value']['minimumUsd'] : null;
  if (isRate(minimum) && !isRate(context.purchaseUsd)) {
    gaps.push({ part: 'purchaseUsd', problem: 'missing' });
  }
  return gaps;
};

/** Everything that keeps this model off. Empty only for a complete and current record. */
export const findPriceGaps = (record: unknown, context: PriceContext): readonly PriceGap[] => {
  if (Number.isNaN(context.at.getTime()) || !isCount(context.callMs)) {
    throw new RangeError('The check needs a time and the longest duration of a call');
  }
  if (!isPlainObject(record)) return [{ part: 'version', problem: 'missing' }];
  const known: readonly string[] = [...PLAIN, ...FINDINGS];
  const gaps = checkPlain(record, context);
  for (const part of Object.keys(record)) {
    if (!known.includes(part)) gaps.push({ part, problem: 'unknown_part' });
  }
  for (const part of FINDINGS) {
    const problem = checkFinding(part, record[part], context);
    if (problem) gaps.push({ part, problem });
  }
  const { limits, prices } = record as unknown as PriceRecord;
  if (!gaps.some(({ part }) => part === 'limits' || part === 'prices')) {
    // Both are verified here. A prompt without a price must not be possible.
    const longest = prices.state === 'verified' ? prices.value.tiers.at(-1) : undefined;
    const most = limits.state === 'verified' ? limits.value.maxInputTokens : Infinity;
    if (!longest || longest.upToPromptTokens < most) {
      gaps.push({ part: 'prices', problem: 'contradicting' });
    }
  }
  return [...gaps, ...checkContext(record, context)];
};
