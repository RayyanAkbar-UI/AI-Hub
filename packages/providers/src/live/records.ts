import type { Finding, LiveProvider, PriceRecord, Source, TokenRates } from './price-record.ts';

/*
 * What official pages said, with the day of the copy that was read. Facts only: there is no exchange
 * rate here and no choice between providers. `docs/PRICES-AND-TERMS.md` has the details. None of
 * these records is complete, so every model stays off, whatever the exchange rate is.
 *
 * The prices are for text without tools, on the standard route. A tool, a stored cache or another
 * route costs extra. A report that names one of them counts as unknown.
 */

const verified = <T>(value: T, url: string, readOn: string, wording: string): Finding<T> => ({
  state: 'verified',
  value,
  source: { url, readOn, wording } satisfies Source,
});
const unclear = (why: string) => ({ state: 'unclear', why }) as const;

const rates = (
  input: string,
  cachedInput: string,
  output: string,
  cacheWrites: TokenRates['cacheWrites'],
): TokenRates => ({ input, cachedInput, output, cacheWrites });

type Terms = Pick<
  PriceRecord,
  | 'reasoning'
  | 'purchaseFee'
  | 'tax'
  | 'commercialUse'
  | 'indonesia'
  | 'training'
  | 'retentionDays'
  | 'spendingCap'
>;

const READ = '2026-12-27';

const OPENAI_DOCS = 'https://developers.openai.com/api/docs';
const OPENAI_AGREEMENT = 'https://openai.com/policies/services-agreement/';
const openAiTerms: Terms = {
  reasoning: verified(
    'part_of_output',
    `${OPENAI_DOCS}/guides/reasoning.md`,
    '2026-12-28',
    'limit the total number of tokens the model generates, including reasoning tokens',
  ),
  purchaseFee: unclear(
    'The page about prepaid billing names a smallest purchase of $5 and no fee. It does not say that there is none.',
  ),
  tax: unclear(
    'The agreement says "Fees are exclusive of taxes". No official page with the rate for Indonesia could be read.',
  ),
  commercialUse: verified(
    'allowed',
    OPENAI_AGREEMENT,
    '2026-12-26',
    'to make Customer Applications available to End Users',
  ),
  indonesia: verified('available', `${OPENAI_DOCS}/supported-countries`, READ, 'Indonesia'),
  training: verified(
    'never',
    `${OPENAI_DOCS}/guides/your-data.md`,
    '2026-12-17',
    'data sent to the OpenAI API is not used to train or improve OpenAI models',
  ),
  retentionDays: verified(
    30,
    `${OPENAI_DOCS}/guides/your-data.md`,
    '2026-12-17',
    'retained for up to 30 days, unless longer retention is required by law',
  ),
  spendingCap: verified(
    'delayed',
    `${OPENAI_DOCS}/guides/spend-limits.md`,
    '2026-12-25',
    'Enforcement is not instantaneous, so recorded spend can slightly exceed the configured amount.',
  ),
};

const CLAUDE_DOCS = 'https://platform.claude.com/docs/en';
const ANTHROPIC_TERMS = 'https://www.anthropic.com/legal/commercial-terms';
const anthropicTerms: Terms = {
  reasoning: verified(
    'part_of_output',
    `${CLAUDE_DOCS}/build-with-claude/thinking/pricing`,
    READ,
    'The tokens that Claude uses to think are billed as output tokens, whether or not the response shows them.',
  ),
  purchaseFee: verified(
    { percent: '0', minimumUsd: '0' },
    ANTHROPIC_TERMS,
    READ,
    'Customer is responsible for fees incurred by its account, at the rates specified on the Model Pricing Page',
  ),
  tax: unclear(
    'The terms say "Fees do not include any taxes" and ask the customer to make up for withheld tax. No rate for Indonesia is given.',
  ),
  commercialUse: unclear(
    'A.1 allows products for own customers, but D.4 forbids "a competing product or service". Whether an assistant such as AI Hub competes has to be asked.',
  ),
  indonesia: verified(
    'available',
    `${CLAUDE_DOCS}/api/supported-regions`,
    READ,
    'The Claude API is available in the following countries and regions … Indonesia',
  ),
  training: verified(
    'never',
    ANTHROPIC_TERMS,
    READ,
    'Anthropic may not train models on Customer Content from Services.',
  ),
  retentionDays: verified(
    30,
    'https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data',
    READ,
    'we automatically delete inputs and outputs on our backend within 30 days of receipt or generation',
  ),
  spendingCap: unclear(
    'A monthly limit of your own can be set, and requests are then refused. How quickly it reacts is not said.',
  ),
};

const GEMINI_DOCS = 'https://ai.google.dev/gemini-api/docs';
const GEMINI_TERMS = 'https://ai.google.dev/gemini-api/terms';
const googleTerms: Terms = {
  reasoning: verified(
    'part_of_output',
    `${GEMINI_DOCS}/thinking`,
    '2026-11-02',
    'Because max_output_tokens applies to the combined total of thinking tokens and output tokens',
  ),
  purchaseFee: unclear('The page about billing names a smallest purchase of $5 and no fee.'),
  tax: verified(
    '11',
    'https://docs.cloud.google.com/billing/docs/resources/vat-overview',
    '2026-12-26',
    'Google Cloud usage by customers in Indonesia is subject to 11% VAT.',
  ),
  commercialUse: unclear(
    `The terms (${GEMINI_TERMS}) are for professional use and exclude apps that people under 18 are likely to use. The day of the copy is not known.`,
  ),
  indonesia: verified('available', `${GEMINI_DOCS}/available-regions`, '2026-11-02', 'Indonesia'),
  training: unclear('The terms say no for paid services. The day of the copy is not known.'),
  retentionDays: verified(
    55,
    `${GEMINI_DOCS}/usage-policies`,
    '2026-11-01',
    'retains the following data for fifty-five (55) days',
  ),
  spendingCap: verified(
    'delayed',
    `${GEMINI_DOCS}/billing`,
    '2026-11-02',
    'Billing data processing times can be delayed in AI Studio, up to around 10 minutes.',
  ),
};

const OPENROUTER_TERMS = 'https://openrouter.ai/terms';
const openRouterTerms: Terms = {
  reasoning: unclear(
    'The page about usage reports reasoning tokens and does not say how they are billed.',
  ),
  purchaseFee: verified(
    { percent: '5.5', minimumUsd: '0.8' },
    'https://openrouter.ai/docs/faq',
    READ,
    '5.5% ($0.80 minimum) for a purchase by card on the plan Standard',
  ),
  tax: unclear('Totals are shown "before any applicable taxes". No rate is given.'),
  commercialUse: unclear(
    `Section 5.1 of ${OPENROUTER_TERMS} allows own products, but section 7 forbids "reselling API access to Models or otherwise developing a competing service". The terms of each model apply too.`,
  ),
  indonesia: unclear('There is no list of countries. Some models are closed to some countries.'),
  training: unclear('Some models may store inputs or train on them. It depends on the route.'),
  retentionDays: unclear('It depends on the provider behind the route.'),
  spendingCap: unclear('A key can have a limit. How quickly it reacts is not said.'),
};

const record = (
  provider: LiveProvider,
  modelId: string,
  terms: Terms,
  facts: Pick<PriceRecord, 'limits' | 'prices'> &
    Partial<Pick<PriceRecord, 'validFrom' | 'validUntil'>>,
  suffix = '',
  checkedOn = READ,
): PriceRecord => ({
  version: `${provider}-${modelId.replace('/', '-')}-${checkedOn}${suffix}`,
  provider,
  modelId,
  currency: 'USD',
  validFrom: null,
  validUntil: null,
  ...facts,
  ...terms,
});

interface OpenAiDays {
  /** When the page of the model and the page of the prices were read, and the version. */
  readonly model: string;
  readonly prices: string;
  readonly version: string;
}

const openAi = (modelId: string, days: OpenAiDays, short: TokenRates, long: TokenRates) =>
  record(
    'openai',
    modelId,
    openAiTerms,
    {
      limits: verified(
        { maxInputTokens: 922_000, maxOutputTokens: 128_000 },
        `${OPENAI_DOCS}/models/${modelId}.md`,
        days.model,
        'Maximum input tokens: 922,000; 128,000 max output tokens',
      ),
      prices: verified(
        {
          tiers: [
            { upToPromptTokens: 272_000, rates: short },
            { upToPromptTokens: 922_000, rates: long },
          ],
          other: {},
        },
        `${OPENAI_DOCS}/pricing.md`,
        days.prices,
        'Above 272,000 input tokens, Long rates apply to all input and output tokens in that request.',
      ),
    },
    '',
    days.version,
  );

const claude = (modelId: string, tiers: readonly (readonly [number, TokenRates])[]) =>
  record('anthropic', modelId, anthropicTerms, {
    limits: verified(
      { maxInputTokens: 1_000_000, maxOutputTokens: 128_000 },
      `${CLAUDE_DOCS}/models/overview`,
      READ,
      'Context window: 1M tokens; Max output: 128K tokens',
    ),
    prices: verified(
      {
        tiers: tiers.map(([upToPromptTokens, own]) => ({ upToPromptTokens, rates: own })),
        other: {},
      },
      `${CLAUDE_DOCS}/about-claude/pricing`,
      READ,
      'The following table shows pricing for all Claude models',
    ),
  });

const GEMINI_PRICES = 'https://aistudio.google.com/docs/pricing';
const gemini = (
  modelId: string,
  readOn: string,
  own: TokenRates,
  wording: string,
  valid: Partial<Pick<PriceRecord, 'validFrom' | 'validUntil'>> = {},
  suffix = '',
) =>
  record(
    'google',
    modelId,
    googleTerms,
    {
      limits: verified(
        { maxInputTokens: 1_048_576, maxOutputTokens: 65_536 },
        `${GEMINI_DOCS}/models/${modelId}`,
        readOn,
        'Input token limit 1,048,576; output token limit 65,536',
      ),
      prices: verified(
        { tiers: [{ upToPromptTokens: 1_048_576, rates: own }], other: {} },
        GEMINI_PRICES,
        READ,
        wording,
      ),
      ...valid,
    },
    suffix,
  );

// The page names days without a time zone. One day is left out on each side of the change.
const GEMINI_CHANGE = { before: '2026-12-31T00:00:00.000Z', after: '2027-01-02T00:00:00.000Z' };

export const PRICE_RECORDS: readonly PriceRecord[] = [
  openAi(
    'gpt-6-luna',
    { model: '2026-12-29', prices: '2026-12-30', version: '2026-12-30' },
    rates('0.10', '0.01', '0.50', { '30m': '0.125', '12h': '0.25' }),
    rates('0.20', '0.02', '0.75', { '30m': '0.25', '12h': '0.50' }),
  ),
  openAi(
    'gpt-6.2-sol',
    { model: '2026-12-21', prices: '2026-12-26', version: READ },
    rates('2', '0.10', '10', { '30m': '2.50', '12h': '5' }),
    rates('4', '0.20', '15', { '30m': '5', '12h': '10' }),
  ),
  claude('claude-haiku-5-5', [
    [100_000, rates('0.10', '0.01', '0.50', { '5m': '0.125', '1h': '0.20' })],
    [1_000_000, rates('0.50', '0.05', '2.50', { '5m': '0.625', '1h': '1' })],
  ]),
  claude('claude-sonnet-5-6', [[1_000_000, rates('2', '0.10', '10', { '5m': '2.50', '1h': '4' })]]),
  claude('claude-opus-5-6', [[1_000_000, rates('4', '0.20', '20', { '5m': '5', '1h': '8' })]]),
  gemini(
    'gemini-3.5-flash-lite',
    '2026-11-02',
    rates('0.30', '0.03', '2.50', {}),
    '$0.30 (text / image / video / audio); output price (including thinking tokens) $2.50',
  ),
  gemini(
    'gemini-3.8-flash',
    '2026-11-02',
    rates('0.75', '0.075', '3.75', {}),
    '$0.75 through December 31, 2026; output price (including thinking tokens) $3.75',
    { validUntil: GEMINI_CHANGE.before },
    '-until-2026',
  ),
  gemini(
    'gemini-3.8-flash',
    '2026-11-02',
    rates('1.50', '0.15', '7.50', {}),
    '$1.50 starting January 1, 2027; output price (including thinking tokens) $7.50',
    { validFrom: GEMINI_CHANGE.after },
    '-from-2027',
  ),
  record('openrouter', 'openai/gpt-6-luna', openRouterTerms, {
    limits: unclear('The page of the model gives no longest output.'),
    prices: unclear('The page gives $0.10 and $0.50, but no rates for the cache or long prompts.'),
  }),
];
