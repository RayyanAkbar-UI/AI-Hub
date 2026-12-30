import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  completePrice,
  highestCost,
  realCost,
  type CallLimits,
  type CompletePrice,
  type TokenUsage,
} from '../src/live/cost.ts';
import {
  findPriceGaps,
  type PriceContext,
  type PriceRecord,
  type Source,
  type TokenRates,
} from '../src/live/price-record.ts';
import { createOpenAiProvider } from '../src/live/openai.ts';
import { PRICE_RECORDS } from '../src/live/records.ts';

/* Every price, rate and page in this file is invented, except for the ones from `PRICE_RECORDS`. */

const source: Source = {
  url: 'https://prices.example/models',
  readOn: '2026-12-27',
  wording: 'Invented for a test',
};
const verified = <T>(value: T) => ({ state: 'verified', value, source }) as const;

const SHORT: TokenRates = {
  input: '1',
  cachedInput: '0.1',
  output: '5',
  cacheWrites: { '5m': '1.25', '1h': '2' },
};
const LONG: TokenRates = {
  input: '2',
  cachedInput: '0.2',
  output: '7.5',
  cacheWrites: { '5m': '2.5', '1h': '4' },
};

const makeRecord = (changes: Partial<PriceRecord> = {}): PriceRecord => ({
  version: 'invented-1',
  provider: 'openai',
  modelId: 'invented-model',
  currency: 'USD',
  validFrom: null,
  validUntil: null,
  limits: verified({ maxInputTokens: 200_000, maxOutputTokens: 10_000 }),
  prices: verified({
    tiers: [
      { upToPromptTokens: 100_000, rates: SHORT },
      { upToPromptTokens: 200_000, rates: LONG },
    ],
    other: { search: { usd: '10', per: 1_000 } },
  }),
  reasoning: verified('part_of_output'),
  purchaseFee: verified({ percent: '0', minimumUsd: '0' }),
  tax: verified('0'),
  commercialUse: verified('allowed'),
  indonesia: verified('available'),
  training: verified('never'),
  retentionDays: verified(30),
  spendingCap: verified('exact'),
  ...changes,
});

const makeContext = (changes: Partial<PriceContext> = {}): PriceContext => ({
  at: new Date('2026-12-28T00:00:00.000Z'),
  callMs: 600_000,
  exchangeRate: { idrPerUsd: '10000', bufferPercent: '0', source },
  purchaseUsd: '100',
  ...changes,
});

const complete = (record = makeRecord(), context = makeContext()): CompletePrice => {
  const result = completePrice([record], record.provider, record.modelId, context);
  if (result.state !== 'complete') throw new Error(JSON.stringify(result.gaps));
  return result.price;
};

const makeUsage = (changes: Partial<TokenUsage> = {}): TokenUsage => ({
  input: 0,
  cachedInput: 0,
  cacheWrites: {},
  output: 0,
  reasoning: 0,
  other: {},
  ...changes,
});

const known = (price: CompletePrice, usage: TokenUsage): number => {
  const cost = realCost(price, usage);
  if (cost.state !== 'known') throw new Error(cost.reason);
  return cost.amountMicroIdr;
};
const bounded = (price: CompletePrice, limits: CallLimits): number => {
  const cost = highestCost(price, limits);
  if (cost.state !== 'bounded') throw new Error(cost.reason);
  return cost.amountMicroIdr;
};

describe('a complete record', () => {
  it('has no gaps', () => {
    expect(findPriceGaps(makeRecord(), makeContext())).toEqual([]);
  });

  it('cannot be changed after the check', () => {
    const tiers = [{ upToPromptTokens: 200_000, rates: { ...SHORT } }];
    const price = complete(makeRecord({ prices: verified({ tiers, other: {} }) }));
    const before = known(price, makeUsage({ input: 1_000 }));
    (tiers[0]?.rates as { input: string }).input = '0.000001';
    expect(known(price, makeUsage({ input: 1_000 }))).toBe(before);
    expect(() => known({ ...price }, makeUsage({ input: 1 }))).toThrow(TypeError);
  });
});

describe('what keeps a model off', () => {
  const parts = Object.keys(makeRecord()) as (keyof PriceRecord)[];

  it.each(parts)('a missing "%s"', (part) => {
    const { [part]: _left, ...rest } = makeRecord();
    const gaps = findPriceGaps(rest, makeContext());
    expect(gaps).toContainEqual({ part, problem: 'missing' });
    const result = completePrice(
      [{ ...rest, provider: 'openai', modelId: 'invented-model' } as PriceRecord],
      'openai',
      'invented-model',
      makeContext(),
    );
    if (part !== 'provider' && part !== 'modelId') expect(result.state).toBe('incomplete');
  });

  const findings = parts
    .filter((part) => typeof makeRecord()[part] === 'object')
    .filter((part) => makeRecord()[part] !== null);

  it.each(findings)('an unclear, expired, undated or unsourced "%s"', (part) => {
    const finding = makeRecord()[part] as { state: 'verified'; value: unknown; source: Source };
    const problemOf = (value: unknown) =>
      findPriceGaps({ ...makeRecord(), [part]: value }, makeContext()).find(
        (gap) => gap.part === part,
      )?.problem;
    const withSource = (changes: Partial<Source>) =>
      problemOf({ ...finding, source: { ...source, ...changes } });
    expect(problemOf({ state: 'unclear', why: 'Nobody could read it' })).toBe('unclear');
    expect(problemOf({ state: 'surely', value: finding.value, source })).toBe('missing');
    expect(problemOf({ state: 'verified', value: finding.value })).toBe('missing');
    expect(problemOf({ ...finding, value: undefined })).toBe('missing');
    expect(problemOf({ ...finding, value: 'something else' })).toBe('missing');
    expect(withSource({ readOn: '2026-11-28' })).toBe('expired');
    expect(withSource({ readOn: '2026-11-29' })).toBeUndefined();
    expect(withSource({ readOn: '2026-12-29' })).toBe('contradicting');
    expect(withSource({ readOn: '2026-02-30' })).toBe('missing');
    expect(withSource({ readOn: 'yesterday' })).toBe('missing');
    expect(withSource({ url: 'http://prices.example/models' })).toBe('missing');
    expect(withSource({ wording: ' ' })).toBe('missing');
  });

  it.each([
    ['commercialUse', 'refused'],
    ['indonesia', 'unavailable'],
    ['training', 'possible'],
    ['spendingCap', 'none'],
  ] as const)('"%s" with the answer "%s"', (part, value) => {
    const gaps = findPriceGaps({ ...makeRecord(), [part]: verified(value) }, makeContext());
    expect(gaps).toEqual([{ part, problem: 'refused' }]);
  });

  it('a part that nobody knows', () => {
    expect(findPriceGaps({ ...makeRecord(), surcharge: '3' }, makeContext())).toEqual([
      { part: 'surcharge', problem: 'unknown_part' },
    ]);
  });

  const withRates = (changes: Record<string, unknown>) => ({
    ...makeRecord(),
    prices: verified({
      tiers: [{ upToPromptTokens: 200_000, rates: { ...SHORT, ...changes } }],
      other: {},
    }),
  });

  it.each([
    ['a missing rate', { input: undefined }, 'missing'],
    ['a price of zero', { output: '0' }, 'missing'],
    ['a negative price', { output: '-1' }, 'missing'],
    ['a number instead of text', { input: 0.1 }, 'missing'],
    ['another way to write a number', { input: '1e3' }, 'missing'],
    ['a write without a rate', { cacheWrites: { '5m': '' } }, 'missing'],
    ['a rate that nobody knows', { reasoning: '3' }, 'unknown_part'],
    ['a cache that costs more than no cache', { cachedInput: '1.01' }, 'contradicting'],
  ])('%s', (_name, changes, problem) => {
    expect(findPriceGaps(withRates(changes), makeContext())).toEqual([{ part: 'prices', problem }]);
  });

  it.each([
    ['no tiers', []],
    [
      'tiers in the wrong order',
      [
        { upToPromptTokens: 200_000, rates: LONG },
        { upToPromptTokens: 100_000, rates: SHORT },
      ],
    ],
    [
      'tiers with other kinds of writes',
      [
        { upToPromptTokens: 100_000, rates: SHORT },
        { upToPromptTokens: 200_000, rates: { ...LONG, cacheWrites: { '5m': '2.5' } } },
      ],
    ],
    ['prompts without a price', [{ upToPromptTokens: 199_999, rates: SHORT }]],
  ])('%s', (_name, tiers) => {
    const record = makeRecord({ prices: verified({ tiers, other: {} }) });
    expect(findPriceGaps(record, makeContext()).map(({ part }) => part)).toEqual(['prices']);
  });

  it('a price that has not begun, has ended, or ends during the call', () => {
    const at = (validFrom: string | null, validUntil: string | null) =>
      findPriceGaps(makeRecord({ validFrom, validUntil }), makeContext());
    expect(at('2026-12-28T00:00:00.001Z', null)).toEqual([
      { part: 'validFrom', problem: 'not_yet' },
    ]);
    expect(at(null, '2026-12-28T00:10:00.000Z')).toEqual([
      { part: 'validUntil', problem: 'expired' },
    ]);
    expect(at('2026-12-28T00:00:00.000Z', '2026-12-28T00:10:00.001Z')).toEqual([]);
    expect(at('2027-02-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z')).toContainEqual({
      part: 'validUntil',
      problem: 'contradicting',
    });
  });

  it('two current records of one model, and none at all', () => {
    const records = [makeRecord(), makeRecord({ version: 'invented-2' })];
    expect(completePrice(records, 'openai', 'invented-model', makeContext())).toEqual({
      state: 'incomplete',
      gaps: [{ part: 'prices', problem: 'contradicting' }],
    });
    expect(completePrice([], 'openai', 'invented-model', makeContext())).toEqual({
      state: 'incomplete',
      gaps: [{ part: 'prices', problem: 'missing' }],
    });
  });

  it.each([
    ['no exchange rate', { exchangeRate: null }, 'exchangeRate', 'missing'],
    [
      'an exchange rate of zero',
      { exchangeRate: { idrPerUsd: '0', bufferPercent: '0', source } },
      'exchangeRate',
      'missing',
    ],
    [
      'an old exchange rate',
      {
        exchangeRate: {
          idrPerUsd: '10000',
          bufferPercent: '0',
          source: { ...source, readOn: '2026-12-21' },
        },
      },
      'exchangeRate',
      'expired',
    ],
    ['a smallest fee without a purchase', { purchaseUsd: null }, 'purchaseUsd', 'missing'],
  ] as const)('%s', (_name, changes, part, problem) => {
    const record = makeRecord({ purchaseFee: verified({ percent: '5', minimumUsd: '1' }) });
    expect(findPriceGaps(record, makeContext(changes))).toEqual([{ part, problem }]);
  });
});

describe('the cost by hand', () => {
  // 1 US dollar is 10,000 rupiah here, so 1,000 tokens at 1 dollar per million cost 10 rupiah.
  it('bills each token once, at the rate of its place', () => {
    const usage = makeUsage({
      input: 1_000,
      cachedInput: 1_000,
      cacheWrites: { '5m': 1_000, '1h': 1_000 },
      output: 1_000,
    });
    expect(known(complete(), usage)).toBe((10 + 1 + 12.5 + 20 + 50) * 1_000_000);
  });

  it('does not bill reasoning a second time', () => {
    const price = complete();
    const usage = makeUsage({ input: 10, output: 1_000 });
    expect(known(price, { ...usage, reasoning: 900 })).toBe(known(price, usage));
  });

  it('chooses the tier by the whole prompt, and bills all of it there', () => {
    const price = complete();
    const at = { cachedInput: 99_000, cacheWrites: { '5m': 500 }, output: 1_000 };
    expect(known(price, makeUsage({ ...at, input: 500 }))).toBe((99 + 6.25 + 5 + 50) * 1_000_000);
    expect(known(price, makeUsage({ ...at, input: 501 }))).toBe(
      (198 + 12.5 + 10.02 + 75) * 1_000_000,
    );
  });

  it('adds fee, tax and buffer on top of each other', () => {
    const record = makeRecord({
      purchaseFee: verified({ percent: '10', minimumUsd: '0' }),
      tax: verified('11'),
    });
    const exchangeRate = { idrPerUsd: '10000', bufferPercent: '5', source };
    const price = complete(record, makeContext({ exchangeRate }));
    // 10 × 1.10 × 1.11 × 1.05
    expect(known(price, makeUsage({ input: 1_000 }))).toBe(12_820_500);
  });

  it('uses the smallest fee if it is larger than the percentage', () => {
    const record = makeRecord({ purchaseFee: verified({ percent: '5.5', minimumUsd: '0.8' }) });
    const costFor = (purchaseUsd: string) =>
      known(complete(record, makeContext({ purchaseUsd })), makeUsage({ input: 1_000 }));
    expect(costFor('5')).toBe(11_600_000);
    expect(costFor('100')).toBe(10_550_000);
  });

  it('bills other units, and rounds the smallest part up', () => {
    const usage = makeUsage({ input: 1, other: { search: 3 } });
    expect(known(complete(), usage)).toBe(300_000_000 + 10_000);
    const exchangeRate = { idrPerUsd: '1', bufferPercent: '0', source };
    const cheap = complete(makeRecord(), makeContext({ exchangeRate }));
    // 0.1 micro-rupiah
    expect(known(cheap, makeUsage({ cachedInput: 1 }))).toBe(1);
  });

  it('keeps the price of a call that ended after the price', () => {
    const record = makeRecord({ validUntil: '2026-12-28T00:10:01.000Z' });
    expect(known(complete(record), makeUsage({ input: 1_000 }))).toBe(10_000_000);
  });
});

describe('unknown usage', () => {
  it.each([
    ['nothing', null, 'missing'],
    ['no prompt', makeUsage({ output: 5 }), 'contradicting'],
    [
      'more reasoning than output',
      makeUsage({ input: 1, output: 1, reasoning: 2 }),
      'contradicting',
    ],
    ['a negative count', makeUsage({ input: -1, cachedInput: 5 }), 'contradicting'],
    ['half a token', makeUsage({ input: 1.5 }), 'contradicting'],
    ['no number', makeUsage({ input: Number.NaN }), 'contradicting'],
    ['a longer prompt than possible', makeUsage({ input: 200_001 }), 'contradicting'],
    ['a kind of write without a rate', makeUsage({ cacheWrites: { '12h': 5 } }), 'unknown_unit'],
    ['a name from the language', makeUsage({ cacheWrites: { toString: 5 } }), 'unknown_unit'],
    ['a unit without a rate', makeUsage({ input: 1, other: { video: 1 } }), 'unknown_unit'],
  ] as const)('%s is not a price of zero', (_name, usage, reason) => {
    expect(realCost(complete(), usage)).toEqual({ state: 'unknown', reason });
  });
});

describe('the highest cost', () => {
  it('uses the largest rate that can apply', () => {
    // Up to 100,000 tokens only the short prices are possible. A write for an hour costs the most.
    expect(bounded(complete(), { maxInputTokens: 1_000, maxOutputTokens: 1_000 })).toBe(
      (20 + 50) * 1_000_000,
    );
    expect(bounded(complete(), { maxInputTokens: 100_001, maxOutputTokens: 1_000 })).toBe(
      (4_000.04 + 75) * 1_000_000,
    );
  });

  it('uses a short price that is higher than the long one', () => {
    const tiers = [
      { upToPromptTokens: 100_000, rates: LONG },
      { upToPromptTokens: 200_000, rates: SHORT },
    ];
    const price = complete(makeRecord({ prices: verified({ tiers, other: {} }) }));
    expect(bounded(price, { maxInputTokens: 200_000, maxOutputTokens: 1_000 })).toBe(
      (8_000 + 75) * 1_000_000,
    );
  });

  it.each([
    ['no input limit', { maxInputTokens: 0, maxOutputTokens: 1 }, 'no_bound'],
    ['no output limit', { maxInputTokens: 1, maxOutputTokens: 0 }, 'no_bound'],
    ['an endless limit', { maxInputTokens: 1, maxOutputTokens: Infinity }, 'no_bound'],
    ['a limit that is no number', { maxInputTokens: Number.NaN, maxOutputTokens: 1 }, 'no_bound'],
    ['too much input', { maxInputTokens: 200_001, maxOutputTokens: 1 }, 'above_model_limit'],
    ['too much output', { maxInputTokens: 1, maxOutputTokens: 10_001 }, 'above_model_limit'],
    [
      'a unit without a price',
      { maxInputTokens: 1, maxOutputTokens: 1, other: { video: 1 } },
      'unknown_unit',
    ],
    [
      'an amount that does not fit',
      { maxInputTokens: 1, maxOutputTokens: 1, other: { search: Number.MAX_SAFE_INTEGER } },
      'too_large',
    ],
  ])('refuses %s', (_name, limits, reason) => {
    expect(highestCost(complete(), limits)).toEqual({ state: 'refused', reason });
  });
});

/** Repeatable random numbers (mulberry32). */
const createRandom = (seed: number) => {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  const upTo = (most: number) => Math.floor(next() * (most + 1));
  /** From 1 ÷ 10^places up to `most`. */
  const rate = (most: number, places: number) =>
    ((upTo(most * 10 ** places - 1) + 1) / 10 ** places).toFixed(places);
  return { upTo, rate };
};

/* Everything in this block is broken on purpose, so the types have to be passed by. */
describe('a part that nobody knows, or that has another form', () => {
  /** A copy of the value with something set at a path. */
  const withPart = (value: unknown, path: readonly (string | number)[], part: unknown): unknown => {
    const [name, ...rest] = path;
    if (name === undefined) return part;
    if (Array.isArray(value)) {
      return value.map((item: unknown, index) =>
        index === name ? withPart(item, rest, part) : item,
      );
    }
    const fields = value as Readonly<Record<string, unknown>>;
    return { ...fields, [name]: withPart(fields[name], rest, part) };
  };
  const NOT_A_MAP = [undefined, null, [], new Map([['5m', 3]]), new Date(0), 'text', 7];

  it.each<[string, readonly (string | number)[]]>([
    ['limits', ['limits']],
    ['limits', ['limits', 'source']],
    ['limits', ['limits', 'value']],
    ['prices', ['prices', 'value']],
    ['prices', ['prices', 'value', 'tiers', 0]],
    ['prices', ['prices', 'value', 'tiers', 1, 'rates']],
    ['prices', ['prices', 'value', 'other', 'search']],
    ['purchaseFee', ['purchaseFee', 'value']],
    ['tax', ['tax']],
  ])('keeps the model off: %s at %j', (part, path) => {
    const record = withPart(makeRecord(), [...path, 'surcharge'], '5') as PriceRecord;
    const gaps = [{ part, problem: 'unknown_part' }];
    expect(findPriceGaps(record, makeContext())).toEqual(gaps);
    expect(completePrice([record], record.provider, record.modelId, makeContext())).toEqual({
      state: 'incomplete',
      gaps,
    });
  });

  it.each<[string, readonly string[]]>([
    ['surcharge', []],
    ['exchangeRate', ['exchangeRate']],
    ['exchangeRate', ['exchangeRate', 'source']],
  ])('keeps the model off in the context: %s at %j', (part, path) => {
    const context = withPart(makeContext(), [...path, 'surcharge'], '5') as PriceContext;
    const gaps = [{ part, problem: 'unknown_part' }];
    expect(findPriceGaps(makeRecord(), context)).toEqual(gaps);
    expect(completePrice([makeRecord()], 'openai', 'invented-model', context)).toEqual({
      state: 'incomplete',
      gaps,
    });
  });

  it.each(NOT_A_MAP)('keeps the model off with %s instead of a map', (value) => {
    for (const path of [
      ['prices', 'value', 'other'],
      ['prices', 'value', 'tiers', 0, 'rates', 'cacheWrites'],
      ['prices', 'value', 'other', 'search'],
      ['purchaseFee', 'value'],
      ['limits', 'value'],
    ]) {
      const record = withPart(makeRecord(), path, value);
      expect(findPriceGaps(record, makeContext())).toEqual([{ part: path[0], problem: 'missing' }]);
    }
  });

  it.each(NOT_A_MAP)('makes usage unknown with %s instead of a map', (value) => {
    for (const path of [[], ['cacheWrites'], ['other']]) {
      const usage = withPart(makeUsage({ input: 10 }), path, value) as TokenUsage;
      expect(realCost(complete(), usage)).toEqual({ state: 'unknown', reason: 'missing' });
    }
  });

  it('makes usage unknown if a part is absent or nobody knows it', () => {
    const usage = makeUsage({ input: 10, output: 5 });
    for (const name of Object.keys(usage)) {
      const rest = Object.fromEntries(Object.entries(usage).filter(([key]) => key !== name));
      expect(realCost(complete(), rest as unknown as TokenUsage), name).toEqual({
        state: 'unknown',
        reason: 'missing',
      });
    }
    const more = { ...usage, audio: 0 };
    expect(realCost(complete(), more)).toEqual({ state: 'unknown', reason: 'unknown_unit' });
  });

  it('has no highest cost', () => {
    const limits: CallLimits = { maxInputTokens: 10, maxOutputTokens: 5 };
    const refusal = (value: unknown) => highestCost(complete(), value as CallLimits);
    for (const value of NOT_A_MAP) {
      expect(refusal(value)).toEqual({ state: 'refused', reason: 'no_bound' });
      if (value === undefined) continue;
      expect(refusal({ ...limits, other: value })).toEqual({
        state: 'refused',
        reason: 'no_bound',
      });
    }
    expect(refusal({ maxInputTokens: 10 })).toEqual({ state: 'refused', reason: 'no_bound' });
    expect(refusal({ ...limits, seconds: 5 })).toEqual({
      state: 'refused',
      reason: 'unknown_unit',
    });
    for (const count of [null, -1, 1.5, '3']) {
      expect(refusal({ ...limits, other: { search: count } })).toEqual({
        state: 'refused',
        reason: 'unknown_unit',
      });
    }
  });
});

describe('random prices and usage', () => {
  /*
   * A second calculation that shares nothing with the first one. It counts in 10^-9 of each decimal
   * number and compares the exact product with the result, instead of rounding it.
   */
  const NANO = 1_000_000_000n;
  const nano = (text: string): bigint => {
    const [whole = '0', places = ''] = text.split('.');
    return BigInt(whole) * NANO + BigInt(places.padEnd(9, '0'));
  };

  it('are the exact amount rounded up, and never above the highest cost', () => {
    const random = createRandom(20_261_227);
    let reachedLongTier = 0;
    for (let round = 0; round < 3_000; round += 1) {
      const makeRates = (): TokenRates => {
        const input = random.rate(20, 3);
        return {
          input,
          cachedInput: (Math.ceil(Number(input) * 100) / 1_000).toFixed(3),
          output: random.rate(80, 3),
          cacheWrites: { '5m': random.rate(30, 3), '1h': random.rate(40, 3) },
        };
      };
      const middle = 1 + random.upTo(150_000);
      const [short, long] = [makeRates(), makeRates()];
      const search = { usd: random.rate(30, 2), per: 1 + random.upTo(2_000) };
      const percent = random.rate(12, 2);
      const minimumUsd = random.upTo(1) ? random.rate(2, 2) : '0';
      const tax = random.rate(15, 2);
      const idrPerUsd = random.rate(30_000, 2);
      const bufferPercent = random.rate(10, 1);
      const purchaseUsd = String(5 + random.upTo(200));
      const price = complete(
        makeRecord({
          prices: verified({
            tiers: [
              { upToPromptTokens: middle, rates: short },
              { upToPromptTokens: 200_000, rates: long },
            ],
            other: { search },
          }),
          purchaseFee: verified({ percent, minimumUsd }),
          tax: verified(tax),
        }),
        makeContext({ purchaseUsd, exchangeRate: { idrPerUsd, bufferPercent, source } }),
      );

      const output = random.upTo(10_000);
      const usage = {
        input: 1 + random.upTo(49_999),
        cachedInput: random.upTo(50_000),
        cacheWrites: { '5m': random.upTo(50_000), '1h': random.upTo(50_000) },
        output,
        reasoning: random.upTo(output),
        other: { search: random.upTo(5) },
      };
      const prompt =
        usage.input + usage.cachedInput + usage.cacheWrites['5m'] + usage.cacheWrites['1h'];
      if (prompt > middle) reachedLongTier += 1;
      const rates = prompt > middle ? long : short;

      // Nano-dollars for a million tokens × tokens, and the searches over the same bottom.
      const per = BigInt(search.per);
      const tokens =
        nano(rates.input) * BigInt(usage.input) +
        nano(rates.cachedInput) * BigInt(usage.cachedInput) +
        nano(rates.cacheWrites['5m'] ?? '') * BigInt(usage.cacheWrites['5m']) +
        nano(rates.cacheWrites['1h'] ?? '') * BigInt(usage.cacheWrites['1h']) +
        nano(rates.output) * BigInt(usage.output);
      const dollars = tokens * per + nano(search.usd) * BigInt(usage.other.search) * 1_000_000n;
      const hundred = 100n * NANO;
      const purchase = nano(purchaseUsd);
      const percentFee = purchase * nano(percent);
      const leastFee = nano(minimumUsd) * hundred;
      const fee = percentFee > leastFee ? percentFee : leastFee;
      const top =
        dollars *
        (purchase * hundred + fee) *
        (hundred + nano(tax)) *
        nano(idrPerUsd) *
        (hundred + nano(bufferPercent));
      // The million of the tokens and the million micro-rupiah of a rupiah cancel each other.
      const bottom = per * NANO * (purchase * hundred) * hundred * NANO * hundred;

      const amount = known(price, usage);
      expect(BigInt(amount) * bottom >= top).toBe(true);
      expect((BigInt(amount) - 1n) * bottom < top).toBe(true);

      const most = bounded(price, {
        maxInputTokens: prompt + random.upTo(200_000 - prompt),
        maxOutputTokens: Math.max(1, usage.output),
        other: { search: usage.other.search },
      });
      expect(most).toBeGreaterThanOrEqual(amount);
    }
    expect(reachedLongTier).toBeGreaterThan(500);
    expect(reachedLongTier).toBeLessThan(2_900);
  });
});

describe('the records from official pages', () => {
  // The best case: a fresh exchange rate and a purchase, after the last page was read.
  const context = makeContext({ at: new Date('2026-12-30T12:00:00.000Z') });
  const gapsOf = (record: PriceRecord) =>
    findPriceGaps(record, context).map(({ part, problem }) => `${part}: ${problem}`);

  it('are all incomplete, so every model stays off', () => {
    const keys = PRICE_RECORDS.map(({ provider, modelId }) => ({ provider, modelId }));
    expect(new Set(keys.map(({ provider }) => provider)).size).toBe(4);
    for (const { provider, modelId } of keys) {
      const result = completePrice(PRICE_RECORDS, provider, modelId, context);
      expect(result.state).toBe('incomplete');
    }
  });

  it('say why', () => {
    const reasons = Object.fromEntries(
      PRICE_RECORDS.map((record) => [record.version, gapsOf(record)]),
    );
    expect(reasons).toMatchObject({
      'openai-gpt-6-luna-2026-12-30': ['purchaseFee: unclear', 'tax: unclear'],
      'anthropic-claude-haiku-5-5-2026-12-27': [
        'tax: unclear',
        'commercialUse: unclear',
        'spendingCap: unclear',
      ],
    });
    for (const list of Object.values(reasons)) {
      // Nothing is broken. What is missing was unclear, too old, or not valid yet.
      expect(list.filter((gap) => !/: (unclear|expired|not_yet)$/.test(gap))).toEqual([]);
    }
  });

  it('have different versions, and only one price at a time', () => {
    expect(new Set(PRICE_RECORDS.map(({ version }) => version)).size).toBe(PRICE_RECORDS.length);
    const flash = PRICE_RECORDS.filter(({ modelId }) => modelId === 'gemini-3.8-flash');
    const inTime = (at: string) =>
      flash.filter((record) =>
        findPriceGaps(record, makeContext({ at: new Date(at) })).every(
          ({ part }) => part !== 'validFrom' && part !== 'validUntil',
        ),
      ).length;
    expect(inTime('2026-12-30T00:00:00.000Z')).toBe(1);
    // The page names days without a time zone, so nothing is known around the change.
    expect(inTime('2027-01-01T00:00:00.000Z')).toBe(0);
    expect(inTime('2027-01-03T00:00:00.000Z')).toBe(1);
  });
});

describe('the reservation for one question to gpt-6-luna', () => {
  const at = new Date('2026-12-30T12:00:00.000Z');
  const recorded = PRICE_RECORDS.find(({ modelId }) => modelId === 'gpt-6-luna');
  if (!recorded) throw new Error('No record');
  // Tax, fee and exchange rate are invented here, only to calculate.
  const record: PriceRecord = {
    ...recorded,
    tax: verified('11'),
    purchaseFee: verified({ percent: '0', minimumUsd: '0' }),
  };
  const exchangeRate = { idrPerUsd: '20476', bufferPercent: '5', source };
  const priceContext = makeContext({ at, exchangeRate });
  const provider = createOpenAiProvider({
    transport: async () => Promise.reject(new Error('Not used')),
    records: [record],
    exchangeRate: () => exchangeRate,
    purchaseUsd: '5',
    now: () => at,
  });
  const highest = provider.highestCostOf('gpt-6-luna', 1_500);

  it('is the longest input at the highest rate, calculated a second time', () => {
    // 922,000 x $0.50 (written for 12 hours) + 1,500 x $0.75, for a million tokens.
    const picoUsd = 922_000n * 500_000n + 1_500n * 750_000n;
    const top = picoUsd * 20_476n * 105n * 111n;
    const amount = top / 10_000_000_000n + (top % 10_000_000_000n === 0n ? 0n : 1n);
    expect(highest).toMatchObject({ price: 'bounded', amountMicroIdr: Number(amount) });
    // About Rp11,000 with these numbers.
    expect(Number(amount) / 1_000_000).toBeGreaterThan(10_000);
    expect(Number(amount) / 1_000_000).toBeLessThan(13_000);
  });

  it('covers every length and every kind of token', () => {
    if (highest.price !== 'bounded') throw new Error('No highest cost');
    const price = complete(record, priceContext);
    const costs = [1, 271_999, 272_000, 272_001, 921_999, 922_000].flatMap((prompt) =>
      [
        { input: prompt },
        { cachedInput: prompt },
        { cacheWrites: { '30m': prompt } },
        { cacheWrites: { '12h': prompt } },
      ].flatMap((kind) =>
        [0, 1, 1_500].map((output) => realCost(price, makeUsage({ ...kind, output }))),
      ),
    );
    for (const cost of costs) {
      if (cost.state !== 'known') throw new Error(cost.reason);
      expect(cost.amountMicroIdr).toBeLessThanOrEqual(highest.amountMicroIdr);
    }
    // And it is not higher than it has to be.
    expect(costs).toContainEqual({ state: 'known', amountMicroIdr: highest.amountMicroIdr });
  });
});

describe('the folder src/live', () => {
  const root = join(import.meta.dirname, '../../..');
  const folder = join(import.meta.dirname, '../src/live');
  const files = readdirSync(folder);

  it('has no way to send anything and reads no setting', () => {
    expect(files.length).toBeGreaterThan(3);
    for (const file of files) {
      const text = readFileSync(join(folder, file), 'utf8');
      expect(text, file).not.toMatch(
        /\bfetch\b|XMLHttpRequest|WebSocket|EventSource|sendBeacon|node:|process\.|import\.meta|import\(/,
      );
      expect(text, file).not.toMatch(/api[_-]?key/i);
      const imports = [...text.matchAll(/from '([^']+)'/g)].map(([, name]) => name ?? '');
      expect(
        imports.filter(
          // The second one only has the types and events that every adapter shares.
          (name) =>
            !['@ai-hub/contracts', '../provider.ts'].includes(name) && !name.startsWith('./'),
        ),
        file,
      ).toEqual([]);
    }
  });

  it('is used by nobody in the product except the local server', () => {
    const { exports } = JSON.parse(
      readFileSync(join(root, 'packages/providers/package.json'), 'utf8'),
    ) as { exports: Record<string, string> };
    expect(Object.entries(exports).filter(([, path]) => path.includes('live'))).toEqual([
      ['./live', './src/live/index.ts'],
    ]);
    const users = ['apps', 'packages', 'workers', 'scripts']
      .flatMap((name) =>
        readdirSync(join(root, name), { recursive: true, encoding: 'utf8' }).map(
          (file) => `${name}/${file.replaceAll('\\', '/')}`,
        ),
      )
      .filter((file) => /\.(ts|tsx|mts|mjs|js)$/.test(file) && !/node_modules|\/dist\//.test(file))
      .filter((file) => !file.startsWith('packages/providers/src/live/'))
      .filter((file) =>
        /providers\/live'|['"/]live\/|from '[^']*\/live'/.test(
          readFileSync(join(root, file), 'utf8'),
        ),
      )
      .filter((file) => !/^apps\/api\/(?:src|test)\//.test(file));
    expect(users.sort()).toEqual([
      'packages/providers/test/invented-prices.ts',
      'packages/providers/test/live-adapters.test.ts',
      'packages/providers/test/live-prices.test.ts',
      'packages/providers/test/live-stays-off.test.ts',
    ]);
  });
});
