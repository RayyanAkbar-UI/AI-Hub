# Live adapters

Written on 2026-12-27 for P6-02 (criteria L6-6 to L6-9). **The adapters cannot send anything, and no part of AI Hub uses them.** They have only ever read invented answers. That shows that they follow the documentation, not that they work with a provider. The decision is in [ADR-026](../../../docs/decisions/ADR-026-limits-access-privacy-live-adapters.md), prices and terms are in [PRICES-AND-TERMS.md](./PRICES-AND-TERMS.md).

## Which providers

| Provider      | Adapter                                    | Why                                                                                                           |
| ------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| OpenAI        | [`openai.ts`](../src/live/openai.ts)       | The events and the usage of the Responses API are documented clearly                                          |
| Anthropic     | [`anthropic.ts`](../src/live/anthropic.ts) | The events and the usage of the Messages API are documented clearly                                           |
| Google Gemini | None                                       | Only older copies could be read. Storage by default and the state of an answer that was cut off are not clear |
| OpenRouter    | None                                       | What its usage means for each route is not clear, and neither are the terms of each route                     |

## What an adapter does

1. It refuses, before anything is passed on, every task that it cannot do completely: another mode, a tool, a file to create, files or notes that nobody handed over, or earlier messages, which no call has yet.
2. It builds the request. Its own rules are the only instructions. The question, the preferences of the person, each note, file, page and earlier answer are separate parts, each one JSON object with its kind. The path, the headers and the limits never depend on such a text.
3. It checks the price record and the exchange rate again. Both have to hold until the call has ended at the latest, and the same checked price is used before and after the call. Then it calculates the highest cost of exactly this request. Every byte counts as a token, with 1,000 tokens more for what the provider adds. If that is above the agreed amount, nothing is passed on.
4. It calls the transport once. A transport has to be passed in, and AI Hub has none. The address of a provider and the way to sign in would belong to it, so an adapter knows neither.
5. It reads the stream, wherever it is cut, and reports text, usage and the exact cost.

Neither adapter asks for tools, storage of the answer or a write to a cache. Both ask for the standard way of processing.

## When something goes wrong

After the request has been passed on, **every** failure ends with `UNKNOWN_USAGE`, so the credits stay held, and nobody repeats the call. `details.cause` says what happened. This includes every status except 200, silence, a stop by the person, a stream without an end, a second end, numbers that contradict each other, more input than the request can have or more output than it allowed, usage that is missing or that nobody knows, another model or another way of processing than asked for, and a tool that nobody asked for.

An answer that was cut off, refused or empty also ends this way, because no event can say yet that an answer is not complete. If the provider reported its usage, `details.amountMicroIdr` has the exact cost for the administrator who books it. Texts of an error, from a provider or a transport, are never shown or stored.

## Needed before a first real call

Each of these is work for later, and a first real call needs its own approval.

- **The engine.** It treats a call that somebody stopped as not billed. That is right for simulated answers only. It has to read the `UNKNOWN_USAGE` that an adapter reports after a stop, and it has to pass on an amount for each call and not for the whole task.
- **The contract.** `run.completed` needs a reason for the end, so that an answer that was cut off can be shown as what it is.
- **A transport** that never repeats a request or follows a redirect, that writes no content to a log, and that gets its key from an approved place.
- **A complete price** for the model. Today no record is complete.
- **A real test** of what the documentation does not say or what is only assumed: that a token has at least one byte, how many tokens a provider adds, whether a refused request is billed, and whether the model in the answer has exactly the name that was asked for. If it has another one, the call is held.
- **A new reading** of the documentation, because it can change any day.

## Why live mode cannot be switched on

| Place         | What stops it                                                                                                          |
| ------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Configuration | `AI_HUB_MODE=live` and `AI_HUB_LIVE_ENABLED=true` are refused                                                          |
| Registry      | It removes the mode `live`, whatever it is given. The adapters also list every model as switched off                   |
| Server        | It does not start with these settings, and none of its files reaches the adapters                                      |
| Page          | It is not built with these settings. No file reaches the adapters, and both finished pages contain none of their texts |
| Windows app   | It contains the page of the demo, so the same applies. Its own program reads no setting and names no provider          |

[`live-stays-off.test.ts`](../test/live-stays-off.test.ts) tests each row, [`live-adapters.test.ts`](../test/live-adapters.test.ts) the behavior above, and [`live-prices.test.ts`](../test/live-prices.test.ts) that the folder has no way to send anything.
