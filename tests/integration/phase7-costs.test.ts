import { microIdr, RunEventSchema, type RunEvent } from '@ai-hub/contracts';
import {
  convertBill,
  createOpenAiProvider,
  createPriceCheck,
  PRICE_RECORDS,
  withInputs,
  type PriceInputs,
  type PriceRecord,
} from '@ai-hub/providers/live';
import { randomInt, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { taskRequest } from '../../apps/api/test/support.ts';
import {
  completePrice,
  highestCost,
  realCost,
  type TokenUsage,
} from '../../packages/providers/src/live/cost.ts';
import {
  answerParts,
  costOf,
  EXTRA,
  HIGHEST,
  highestOf,
  inputsOf,
  LAST_SHORT_PROMPT,
  LONG,
  LONGEST_INPUT,
  MODEL,
  MOST_OUTPUT,
  rupiahOf,
  SHORT,
  TODAY,
  type Extra,
  type Tokens,
} from './phase7-support.ts';

/*
 * The highest cost and the exact one, against a separate calculation with whole numbers of any length
 * and the prices that were read on OpenAI's own pages on 2026-12-31 (P7-08).
 */

const million = 1_000_000;
const pick = <T>(from: readonly T[]): T => from[randomInt(from.length)] as T;
const inputs = (extra: Extra = EXTRA): PriceInputs => inputsOf(extra);

/** Taxes, fees and rates with places after the point, also a smallest fee for one purchase. */
const randomExtra = (): Extra => ({
  tax: pick(['0', '11', '12', '10.75', '0.000000001']),
  fee: pick(['0', '2.9', '5.5']),
  minimumFee: pick(['0', '0.35', '0.8']),
  purchase: pick(['5', '7', '10', '33.33']),
  rate: pick(['20000', '17891.35', '16999.999999999']),
  buffer: pick(['0', '5', '7.25']),
});

const priceWith = (extra: Extra) => {
  const { records, exchangeRate, purchaseUsd } = withInputs(inputs(extra));
  const result = completePrice(records, 'openai', MODEL, {
    at: TODAY,
    callMs: 600_000,
    exchangeRate: exchangeRate(),
    purchaseUsd,
  });
  if (result.state !== 'complete') throw new Error(JSON.stringify(result.gaps));
  return result.price;
};

interface Use {
  readonly plain: number;
  readonly cached: number;
  readonly w30: number;
  readonly w12: number;
  readonly output: number;
}
const reportOf = ({ plain, cached, w30, w12, output }: Use): TokenUsage => ({
  input: plain,
  cachedInput: cached,
  cacheWrites: { '30m': w30, '12h': w12 },
  output,
  reasoning: 0,
  other: {},
});
const separateCost = (use: Use, extra: Extra): bigint => {
  const prompt = use.plain + use.cached + use.w30 + use.w12;
  const rates = prompt > LAST_SHORT_PROMPT ? LONG : SHORT;
  return rupiahOf(
    [
      [use.plain, rates.input, million],
      [use.cached, rates.cached, million],
      [use.w30, rates.w30, million],
      [use.w12, rates.w12, million],
      [use.output, rates.output, million],
    ],
    extra,
  );
};

describe('the highest cost of a call', () => {
  it('is the longest input at the highest rate and the longest answer', () => {
    // By hand: 922,000 × 0.50 and 1,500 × 0.75 millionths of a dollar, × 1.11 × 20,000 × 1.05.
    expect(highestOf()).toBe(10_772_133_750n);
    for (let index = 0; index < 300; index += 1) {
      const [extra, output] = [randomExtra(), 1 + randomInt(MOST_OUTPUT)];
      const found = createPriceCheck('openai', inputs(extra), () => TODAY).highestCostOf(
        MODEL,
        output,
      );
      expect(found).toMatchObject({
        price: 'bounded',
        amountMicroIdr: Number(highestOf(extra, output)),
      });
    }
  });

  it('is never passed, on both sides of the price step and for every kind of token', () => {
    const lengths = [1, LAST_SHORT_PROMPT - 1, LAST_SHORT_PROMPT, LAST_SHORT_PROMPT + 1];
    lengths.push(LONGEST_INPUT - 1, LONGEST_INPUT);
    for (let round = 0; round < 40; round += 1) {
      const extra = round === 0 ? EXTRA : randomExtra();
      const price = priceWith(extra);
      const highest = highestCost(price, {
        maxInputTokens: LONGEST_INPUT,
        maxOutputTokens: MOST_OUTPUT,
      });
      if (highest.state !== 'bounded') throw new Error(highest.reason);
      for (const prompt of [...lengths, 1 + randomInt(LONGEST_INPUT)]) {
        const cuts = [randomInt(prompt + 1), randomInt(prompt + 1), randomInt(prompt + 1)];
        const [a = 0, b = 0, c = 0] = cuts.sort((left, right) => left - right);
        const none = { plain: 0, cached: 0, w30: 0, w12: 0 };
        const uses: Use[] = [
          {
            ...none,
            plain: a,
            cached: b - a,
            w30: c - b,
            w12: prompt - c,
            output: randomInt(1_501),
          },
          ...(['plain', 'cached', 'w30', 'w12'] as const).map((kind) => ({
            ...none,
            [kind]: prompt,
            output: MOST_OUTPUT,
          })),
        ];
        for (const use of uses) {
          const cost = realCost(price, reportOf(use));
          if (cost.state !== 'known') throw new Error(cost.reason);
          expect(BigInt(cost.amountMicroIdr)).toBe(separateCost(use, extra));
          expect(cost.amountMicroIdr).toBeLessThanOrEqual(highest.amountMicroIdr);
        }
      }
      // The most expensive kind at the full length is exactly the bound, so nothing is wasted.
      expect(
        separateCost(
          { plain: 0, cached: 0, w30: 0, w12: LONGEST_INPUT, output: MOST_OUTPUT },
          extra,
        ),
      ).toBe(BigInt(highest.amountMicroIdr));
    }
  });
});

/** The adapter with a transport of this test, which only counts. */
const adapterWith = (
  records: readonly PriceRecord[],
  tokens: Tokens = { input: 1, cached: 0, output: 1 },
  given: PriceInputs | null = inputs(),
) => {
  const counts = { marks: 0, sent: 0 };
  const provider = createOpenAiProvider({
    ...withInputs(given, records),
    now: () => TODAY,
    transport: async () => {
      counts.sent += 1;
      const text = new TextEncoder().encode(answerParts(tokens).join(''));
      return {
        status: 200,
        body: (async function* () {
          yield text;
        })(),
      };
    },
  });
  const run = async (): Promise<RunEvent[]> => {
    const request = taskRequest('Halo', {
      mode: 'live',
      modelId: MODEL,
      maxOutputTokens: MOST_OUTPUT,
      maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: HIGHEST },
    });
    const events: RunEvent[] = [];
    const mark = async () => {
      counts.marks += 1;
      return true;
    };
    const call = { locale: 'id', stage: null, mark } as const;
    for await (const event of provider.stream(request, new AbortController().signal, call)) {
      events.push(RunEventSchema.parse(event));
    }
    return events;
  };
  return { provider, counts, run };
};

describe('the cost of an answer', () => {
  it('fits the separate calculation for 500 random reports of the provider', async () => {
    for (let index = 0; index < 500; index += 1) {
      const input = 1 + randomInt(1_200);
      const cached = randomInt(input + 1);
      const output = 1 + randomInt(MOST_OUTPUT);
      const tokens = { input, cached, output, reasoning: randomInt(output + 1) };
      const events = await adapterWith(PRICE_RECORDS, tokens).run();
      const report = events.find((event) => event.kind === 'usage.reported');
      expect(report?.payload.usage.totalCharge).toEqual({
        kind: 'real',
        currency: 'IDR',
        amountMicroIdr: costOf(tokens),
      });
    }
  });
});

describe('without a complete proof', () => {
  const record = PRICE_RECORDS.find(({ modelId }) => modelId === MODEL) as PriceRecord;
  const old = { url: 'https://example.com/x', readOn: '2026-12-01', wording: 'Old' };
  const parts = [
    'limits',
    'prices',
    'reasoning',
    'commercialUse',
    'indonesia',
    'training',
  ] as const;
  const change = (part: (typeof parts)[number], value: unknown): PriceRecord => ({
    ...record,
    [part]: value,
  });
  const cases: (readonly [string, readonly PriceRecord[], PriceInputs | null])[] = [
    ['no record', [], inputs()],
    ['two records', [record, { ...record, version: 'other' }], inputs()],
    ['nothing entered', PRICE_RECORDS, null],
    ['an ended price', [{ ...record, validUntil: '2026-12-31T06:05:00.000Z' }], inputs()],
    [
      'a longer input than the prices cover',
      [
        change('limits', {
          ...record.limits,
          value: { maxInputTokens: 922_001, maxOutputTokens: 128_000 },
        }),
      ],
      inputs(),
    ],
    ...parts.flatMap((part): (typeof cases)[number][] => [
      [`${part} missing`, [change(part, undefined)], inputs()],
      [`${part} unclear`, [change(part, { state: 'unclear', why: 'x' })], inputs()],
      [`${part} too old`, [change(part, { ...record[part], source: old })], inputs()],
    ]),
    ...(['tax', 'purchaseFee', 'exchangeRate'] as const).map((part): (typeof cases)[number] => [
      `${part} too old`,
      PRICE_RECORDS,
      { ...inputs(), [part]: { ...inputs()[part], source: old } },
    ]),
    [
      'an exchange rate of eight days ago',
      PRICE_RECORDS,
      {
        ...inputs(),
        exchangeRate: { ...inputs().exchangeRate, source: { ...old, readOn: '2026-12-23' } },
      },
    ],
    [
      'a tax that was read tomorrow',
      PRICE_RECORDS,
      { ...inputs(), tax: { percent: '11', source: { ...old, readOn: '2027-01-01' } } },
    ],
    ['a negative tax', PRICE_RECORDS, { ...inputs(), tax: { ...inputs().tax, percent: '-1' } }],
  ];

  it('the complete one is sent once, so that the others can fail', async () => {
    const { counts, run } = adapterWith([record]);
    await run();
    expect(counts).toEqual({ marks: 1, sent: 1 });
  });

  it.each(cases)('%s: no mark and nothing sent', async (_what, records, given) => {
    const { provider, counts, run } = adapterWith(records, undefined, given);
    expect(provider.highestCostOf(MODEL, MOST_OUTPUT).price).not.toBe('bounded');
    const events = await run();
    expect(events.at(-1)?.kind).toBe('run.failed');
    expect(events.some(({ kind }) => kind === 'usage.reported')).toBe(false);
    expect(counts).toEqual({ marks: 0, sent: 0 });
  });
});

describe('a bill in dollars', () => {
  it('becomes the same rupiah as in the separate calculation', () => {
    for (let index = 0; index < 1_000; index += 1) {
      const extra = randomExtra();
      const places = randomInt(10);
      const usd = `${randomInt(4)}${places > 0 ? `.${String(randomInt(10 ** places)).padStart(places, '0')}` : ''}`;
      expect(convertBill(inputs(extra), usd)).toBe(
        microIdr(Number(rupiahOf([[1, usd, 1]], extra))),
      );
    }
  });

  it('is what the same tokens cost', () => {
    // 60 × 0.10 + 30 × 0.01 + 25 × 0.50 = 18.8 millionths of a dollar.
    expect(convertBill(inputs(), '0.0000188')).toBe(costOf({ input: 90, cached: 30, output: 25 }));
  });

  it.each(['', '-1', '1e-3', '0,5', ' 1', '1 ', '.5', '5.', '$1', '01', 'NaN', randomUUID()])(
    'is refused if it is "%s"',
    (usd) => expect(convertBill(inputs(), usd)).toBeNull(),
  );
});
