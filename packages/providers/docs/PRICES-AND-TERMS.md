# Prices and terms of providers

Read on 2026-12-27 for P6-02 (criteria L6-1 to L6-3). The pages of OpenAI for `gpt-6-luna` were read again on 2026-12-30 for P7-06, see the section "Second reading". Facts from official pages only. **No provider is switched on, no account or key exists, and nothing was sent to a provider.** This is a reading by an engineer and not legal advice.

The same facts are in [`records.ts`](../src/live/records.ts), where the program checks them. A fact older than 30 days counts as expired there.

The adapters that would use these prices are described in [LIVE-ADAPTERS.md](./LIVE-ADAPTERS.md).

## How the pages were read

- Pages of Anthropic, except its privacy center and its article about payments, were downloaded and read directly.
- All other pages were read through a tool that fetches a page and quotes from it. It sometimes returns a stored copy. The day of that copy is given below, and it counts as the day of reading.
- The prices of OpenAI were compared between two copies of the price page and the pages of the two models. The prices of the two Gemini models in `records.ts` were read twice.
- Before any real use, a person has to open each page and compare every number again.

## Result

No model has a complete record, so every model stays off.

| Provider      | What is missing                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| OpenAI        | Tax for a customer in Indonesia. Whether buying credits costs a fee: the page names none, but does not say so                   |
| Anthropic     | Tax; whether an assistant counts as "a competing product or service"; how quickly its spending limit reacts                     |
| Google Gemini | A current copy of the terms and of most pages; whether AI Hub is a use that the terms allow; whether buying credits costs a fee |
| OpenRouter    | Tax; terms of each model; region; training and retention for each route; full prices                                            |

## Text models

US dollars for one million tokens, on the standard route, without tools. All four providers bill reasoning as a part of the output where this could be verified (not verified for OpenRouter).

### OpenAI

| Model           | Prompt        | Input | From cache | Write, 30 min | Write, 12 h | Output |
| --------------- | ------------- | ----- | ---------- | ------------- | ----------- | ------ |
| `gpt-6-luna`    | up to 272,000 | 0.10  | 0.01       | 0.125         | 0.25        | 0.50   |
|                 | longer        | 0.20  | 0.02       | 0.25          | 0.50        | 0.75   |
| `gpt-6.1-terra` | up to 272,000 | 1.00  | 0.05       | 1.25          | 2.50        | 5.00   |
|                 | longer        | 2.00  | 0.10       | 2.50          | 5.00        | 7.50   |
| `gpt-6.2-sol`   | up to 272,000 | 2.00  | 0.10       | 2.50          | 5.00        | 10.00  |
|                 | longer        | 4.00  | 0.20       | 5.00          | 10.00       | 15.00  |
| `gpt-6.3-astra` | up to 272,000 | 8.00  | 0.40       | 10.00         | 20.00       | 40.00  |
|                 | longer        | 16.00 | 0.80       | 20.00         | 40.00       | 60.00  |

- The long price applies to **all** tokens of the request. Cached tokens count for the length.
- `gpt-6-luna` and `gpt-6.2-sol`: at most 922,000 tokens in and 128,000 out. The limits of the other two were not read.
- Extra: processing in a chosen region +10%, web search 10 dollars for 1,000 calls plus tokens, file search 2.50 dollars for 1,000 calls, containers from 0.03 dollars.
- Media: `gpt-image-2` 8.00 in and 30.00 out for one million image tokens, `gpt-transcribe` 0.0045 dollars a minute, `tts-1` 15.00 dollars for one million characters.
- Sources: [prices](https://developers.openai.com/api/docs/pricing) (copies of 2026-12-26 and 27), [`gpt-6-luna`](https://developers.openai.com/api/docs/models/gpt-6-luna.md) (2026-12-24), [`gpt-6.2-sol`](https://developers.openai.com/api/docs/models/gpt-6.2-sol.md) (2026-12-21), [reasoning](https://developers.openai.com/api/docs/guides/reasoning.md) (2026-12-21).

### Anthropic

| Model               | Prompt        | Input | From cache | Write, 5 min | Write, 1 h | Output |
| ------------------- | ------------- | ----- | ---------- | ------------ | ---------- | ------ |
| `claude-haiku-5-5`  | up to 100,000 | 0.10  | 0.01       | 0.125        | 0.20       | 0.50   |
|                     | longer        | 0.50  | 0.05       | 0.625        | 1.00       | 2.50   |
| `claude-sonnet-5-6` | any           | 2.00  | 0.10       | 2.50         | 4.00       | 10.00  |
| `claude-opus-5-6`   | any           | 4.00  | 0.20       | 5.00         | 8.00       | 20.00  |
| `claude-fable-5-2`  | any           | 8.00  | 0.20       | 10.00        | 16.00      | 40.00  |

- Context 1,000,000 tokens, output at most 128,000. The higher price of `claude-haiku-5-5` applies to the whole request, and cached tokens count for the length.
- Extra: processing only in the USA ×1.1, web search 10 dollars for 1,000 searches plus tokens, fast mode of `claude-opus-5-6` 8 in and 40 out.
- Sources, all read on 2026-12-27: [prices](https://platform.claude.com/docs/en/about-claude/pricing), [models](https://platform.claude.com/docs/en/models/overview), [thinking](https://platform.claude.com/docs/en/build-with-claude/thinking/pricing).

### Google Gemini

Paid service. The free service uses what is sent to improve Google's products, so AI Hub must not use it.

| Model                                | Input | From cache | Output |
| ------------------------------------ | ----- | ---------- | ------ |
| `gemini-3.5-flash-lite`              | 0.30  | 0.03       | 2.50   |
| `gemini-3.8-flash`, until 2026-12-31 | 0.75  | 0.075      | 3.75   |
| `gemini-3.8-flash`, from 2027-01-01  | 1.50  | 0.15       | 7.50   |
| `gemini-4-hydrogen`                  | 1.50  | 0.075      | 7.50   |
| `gemini-4-neon`                      | 3.00  | 0.15       | 15.00  |
| `gemini-4-carbon`                    | 4.00  | 0.20       | 20.00  |

- **The price of `gemini-3.8-flash` doubles on 2027-01-01.** The page gives no time zone, so the record leaves out one day on each side.
- The first two models take 1,048,576 tokens and give at most 65,536 (copies of 2026-11-02). The limits of the others were not read.
- Extra: a stored cache 1.00 dollar for one million tokens and hour (0.50 for `gemini-3.8-flash` until the end of 2026), Google Search 14 dollars for 1,000 requests after 5,000 free ones a month.

**Images, video and audio.** Amounts in US dollars.

| Kind          | Model                         | Price                                                                       |
| ------------- | ----------------------------- | --------------------------------------------------------------------------- |
| Image         | `gemini-3.1-flash-lite-image` | 0.0336 for an image of 1K                                                   |
| Image         | `gemini-3.1-flash-image`      | 0.045 (0.5K), 0.067 (1K), 0.101 (2K), 0.151 (4K)                            |
| Image         | `gemini-nano-banana-3`        | 0.0336 (1K), 0.0504 (2K), 0.113 (4K), 0.3402 (8K)                           |
| Image         | `gemini-3-pro-image`          | 0.134 (1K and 2K), 0.24 (4K)                                                |
| Video         | `gemini-omni-1.2-flash`       | 12.00 for one million video tokens, about 0.07 a second at 720p             |
| Video         | `genie-4`                     | 17.50 for one million video tokens, about 0.10 a second, with sound         |
| Speech        | `gemini-3.8-flash-lite-tts`   | text in 0.50, audio out 6.00 for one million tokens; double from 2027-01-01 |
| Speech        | `gemini-3.8-flash-tts`        | text in 0.50, audio out 9.00 for one million tokens; double from 2027-01-01 |
| Transcription | `gemini-transcribe-1`         | about 0.0019 a minute in and 0.0013 a minute out                            |
| Music         | `lyria-4`                     | 0.10 a song                                                                 |

- The price page names no Veo model in what could be read, and a list of 2026-10-28 has none either. **Veo is not verified and stays off.** Imagen 4 is listed as shut down.
- Longest video, largest number of images and a price for text that goes with them were not verified. Media models have no record in the program yet.
- Sources: [prices](https://aistudio.google.com/docs/pricing) (2026-12-27, the address `ai.google.dev/gemini-api/docs/pricing` leads there), [models](https://ai.google.dev/gemini-api/docs/models) (2026-11-02), [thinking](https://ai.google.dev/gemini-api/docs/thinking) (2026-11-02).

### OpenRouter

- It passes a request on to another provider, without a surcharge on its price. Buying credits costs 5.5% by card, at least 0.80 dollars, and 5% with crypto. The plan Business costs 8%. **These fees are not confirmed again:** when they were read a second time on 2026-12-27, only an older copy (2026-11-05) without the numbers could be read.
- `openai/gpt-6-luna`: 0.10 in and 0.50 out. The page shows no longest output, no rates for the cache and none for long prompts, so the record stays empty.
- A request can fix the provider (`only`, `allow_fallbacks: false`), refuse providers that store data (`data_collection: "deny"`, `zdr`) and set a highest price (`max_price`).
- Sources: [questions and answers](https://openrouter.ai/docs/faq) (2026-12-27), [plans](https://openrouter.ai/pricing) (2026-12-26), [model](https://openrouter.ai/openai/gpt-6-luna) (2026-12-27), [choice of provider](https://openrouter.ai/docs/guides/routing/provider-selection) (2026-12-27).

## Second reading of OpenAI, 2026-12-30

Read for P7-06 with the same tool. The day of the stored copy is in brackets, and it counts as the day of reading. The page of the prices came without such a day, so 2026-12-30 counts for it.

| What                                                                                                           | Finding                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`gpt-6-luna`](https://developers.openai.com/api/docs/models/gpt-6-luna.md) (2026-12-29)                       | Unchanged: "Maximum input tokens: 922,000", "128,000 max output tokens", and only one name for the model                                                                                        |
| [Prices](https://developers.openai.com/api/docs/pricing) (2026-12-30)                                          | Unchanged for `gpt-6-luna`, short and long                                                                                                                                                      |
| [Reasoning](https://developers.openai.com/api/docs/guides/reasoning.md) (2026-12-28)                           | `max_output_tokens` limits "the total number of tokens the model generates, including reasoning tokens". An answer can end there "before any visible output tokens are produced", and is billed |
| [Cache](https://developers.openai.com/api/docs/guides/prompt-caching.md) (2026-12-28)                          | "When no explicit breakpoints are placed, the request does not use prompt caching or create cache writes." The adapter asks for exactly that                                                    |
| [Events](https://developers.openai.com/api/reference/resources/responses/streaming-events) (2026-12-29)        | The kinds of end, the numbering and the parts of the usage are as the adapter reads them. The definition of the event `error` was not in the part that could be read                            |
| [Prepaid credit](https://help.openai.com/en/articles/8264644-setting-up-and-managing-prepaid-billing) (no day) | "The minimum purchase is $5", "Purchased credits expire after one year", not refundable as a rule. No fee and no tax rate are named                                                             |

**Two sentences of the last page matter for the money.** The automatic top-up "is turned on by default during setup", so it has to be switched off by hand. And "Do not rely on the prepaid balance as an instantaneous spending cutoff": use after the end of the credit can lead to a negative balance, which the next purchase pays. So the limits of AI Hub have to be right by themselves.

The tax stays **not confirmed**. The agreement (copy of 2026-12-27) still says "Fees are exclusive of taxes". Headlines of news sites say that Indonesia named OpenAI as a collector of VAT and later removed it again. Those articles were not read, and they are no official source of a rate.

The records of the other models were not read again. The oldest page behind the record of `gpt-6-luna` is the one about data (copy of 2026-12-17). So the record expires on 2027-01-16, unless somebody reads the pages again.

## Terms

|                      | OpenAI                                                                                                                                                   | Anthropic                                                                                                                                                                                       | Google Gemini                                                                                                                               | OpenRouter                                                                                                                                                                |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| In an app for others | Allowed: "to make Customer Applications available to End Users" (2.2). An account must not be resold (3.1). Minors need the consent of a parent (3.3 c). | **Unclear.** "to power products and services Customer makes available to its own customers and end users" (A.1), but not "to build a competing product or service" (D.4). Not for consumer use. | **Unclear.** For professional or business purposes, not for consumers. Not for an app that people under 18 are likely to use.               | **Unclear.** Own products are allowed (5.1), but not "reselling API access to Models or otherwise developing a competing service" (7). The terms of each model apply too. |
| Indonesia            | Listed                                                                                                                                                   | Listed. Rules about owners and location of a company apply.                                                                                                                                     | Listed (page of 2026-10-22)                                                                                                                 | No list. Some models are closed to some countries.                                                                                                                        |
| Used for training    | No: "data sent to the OpenAI API is not used to train or improve OpenAI models"                                                                          | No: "Anthropic may not train models on Customer Content from Services."                                                                                                                         | Paid service: no. Free service: yes.                                                                                                        | Depends on the model                                                                                                                                                      |
| Kept                 | Up to 30 days for abuse checks. Answers of the Responses API are also stored for 30 days unless `store` is `false`.                                      | Deleted within 30 days. If flagged, up to 2 years.                                                                                                                                              | 55 days for abuse checks                                                                                                                    | OpenRouter keeps no text by default. The provider behind it may.                                                                                                          |
| Currency             | Not verified for a purchase from Indonesia                                                                                                               | US dollars                                                                                                                                                                                      | US dollars "or equivalent in other currencies"                                                                                              | US dollars                                                                                                                                                                |
| Tax                  | "Fees are exclusive of taxes", and nothing may be withheld (6.3). Rate not verified.                                                                     | Not included (H.2). The customer has to make up for withheld tax. Rate not verified.                                                                                                            | 11% VAT for customers in Indonesia, billed by PT Google Cloud Indonesia for certain products. Whether that covers this service is not said. | "before any applicable taxes". Rate not verified.                                                                                                                         |
| Credits              | From 5 dollars. Expire after one year, not refundable as a rule                                                                                          | Expire after one year, not refundable                                                                                                                                                           | From 5 dollars                                                                                                                              | Can expire after 365 days. Refund only within 24 hours, without the fee.                                                                                                  |
| Own spending cap     | Yes, for the organization, a project and a key. "Enforcement is not instantaneous".                                                                      | Yes, for the organization and a workspace. Delay not stated.                                                                                                                                    | Yes, for a project, but experimental. Overages are possible, with a delay of about 10 minutes.                                              | Yes, for each key. Delay not stated.                                                                                                                                      |

Sources: OpenAI [agreement](https://openai.com/policies/services-agreement/) (in force since 2026-01-01, copy of 2026-12-26), [data](https://developers.openai.com/api/docs/guides/your-data.md) (2026-12-17), [countries](https://developers.openai.com/api/docs/supported-countries) (2026-12-27), [caps](https://developers.openai.com/api/docs/guides/spend-limits.md) (2026-12-25). Anthropic, all of 2026-12-27: [terms](https://www.anthropic.com/legal/commercial-terms) (in force since 2025-06-17), [regions](https://platform.claude.com/docs/en/api/supported-regions), [retention](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data), [payment](https://support.claude.com/en/articles/8977456-how-do-i-pay-for-my-claude-api-usage), [limits](https://platform.claude.com/docs/en/api/rate-limits). Google: [terms](https://ai.google.dev/gemini-api/terms) (in force since 2026-03-23, day of the copy unknown), [regions](https://ai.google.dev/gemini-api/docs/available-regions) (2026-11-02), [abuse checks](https://ai.google.dev/gemini-api/docs/usage-policies) (2026-11-01), [billing](https://ai.google.dev/gemini-api/docs/billing) (2026-11-02), [tax](https://docs.cloud.google.com/billing/docs/resources/vat-overview) (2026-12-26). OpenRouter: [terms](https://openrouter.ai/terms) (of 2026-08-31, copy of 2026-12-26), [limits of a key](https://openrouter.ai/docs/api_reference/limits) (2026-12-27).

**No cap of a provider is exact enough to be the only one.** The limits of AI Hub decide first, and a cap of the provider is the second barrier.

## Not verified

- **Tax in Indonesia** for OpenAI, Anthropic and OpenRouter. The pages of the tax authority (`pajak.go.id`) and OpenAI's help pages about tax could not be read. Tax that a customer in Indonesia may have to withhold needs a qualified person.
- **Google's terms for this kind of app.** The current page could not be read, only a copy without a day.
- **Request limits** for a new account, except where the table names them. They depend on the account.
- Whether any provider really behaves as its page says. That needs a real call, which is not approved.

## How a record is used

`findPriceGaps` returns everything that keeps a model off: a part that is missing, unclear, older than 30 days, contradicting, refused or unknown. `completePrice` gives a price only without gaps. `highestCost` and `realCost` accept only such a price.

- **Exact until the end.** Rates are text such as `"0.125"` and are calculated as fractions. The sum is rounded up once, to a whole micro-rupiah.
- **Highest cost:** every token of the prompt at the largest rate that can apply, also if it could be a write to a cache, plus the largest answer. Without a limit there is no amount, and the call is refused. For a real call, the prompt is always the longest one that the provider documents (ADR-027).
- **Real cost:** each token once. Reasoning is a part of the output. A report that is missing, contradicts itself or names an unknown unit has the cost "unknown", never zero.
- **On top:** fee for the purchase (percentage or smallest amount, whichever is more), tax, exchange rate, buffer.
- The exchange rate is passed in, may be 7 days old, and is not in this repository.
