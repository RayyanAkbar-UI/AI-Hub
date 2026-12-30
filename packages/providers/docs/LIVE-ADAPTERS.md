# Live adapters

Written on 2026-12-27 for P6-02, changed on 2026-12-30 for P7-06. **The adapters themselves cannot send anything.** They have only ever read invented answers, since P7-06 also through a real connection to a pretended provider on the same computer. That shows that they follow the documentation, not that they work with a provider. The decisions are in [ADR-026](../../../docs/decisions/ADR-026-limits-access-privacy-live-adapters.md) and [ADR-027](../../../docs/decisions/ADR-027-bounded-real-calls.md), prices and terms in [PRICES-AND-TERMS.md](./PRICES-AND-TERMS.md).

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
3. It checks the price record and the exchange rate again. Both have to hold until the call has ended at the latest, and the same checked price is used before and after the call. Then it calculates the highest cost: **the longest input that the provider documents for the model, at the highest rate of any length and kind**, plus the output limit. The length of the question changes nothing. If that is above the agreed amount, nothing is passed on.
4. It asks the engine to mark the call as sent (`mark`, step 2 of ADR-027). Without a clear yes, nothing is passed on.
5. It looks at the signal to stop and calls the transport in the same step, once. A transport has to be passed in. The address of a provider and the way to sign in belong to it, so an adapter knows neither.
6. It reads the stream, wherever it is cut, and reports text, usage and the exact cost.

Neither adapter asks for tools, storage of the answer or a write to a cache. Both ask for the standard way of processing.

`highestCostOf` gives the same highest cost without a call. It says `incomplete` if a part of the price, the tax, the fee or the exchange rate is missing or too old, and `not_bounded` if only the longest input or output is not proven. `createPriceCheck` offers it without a key and without a way to send. The tax, the fee and the exchange rate are not in this repository. Somebody enters them with their sources, and `withInputs` adds them to the recorded prices.

## How a call ends

| The last events                             | What it means                                           | Money                                    |
| ------------------------------------------- | ------------------------------------------------------- | ---------------------------------------- |
| `usage.reported`, `run.completed`           | An answer. With `cutOff`, it stopped at the limit       | Exact cost                               |
| `usage.reported`, `run.failed`              | Refused, failed, or no text. `details.cause` says which | Exact cost                               |
| `run.failed` with `UNKNOWN_USAGE`           | Everything else after the mark                          | Held                                     |
| `run.failed` with another code and no usage | Nothing was sent                                        | The engine knows whether there is a mark |

`UNKNOWN_USAGE` stands for every status except 200, silence, a stop, a stream without an end, a second end, numbers that contradict each other, usage that is missing or that nobody knows, another model or way of processing than asked for, and a tool that nobody asked for. It also stands for a report of more tokens than the request has bytes, with 1,000 more for what the provider adds, or of more output than it allowed. Such a report frees no money. Its amount is in `details.amountMicroIdr`, for the administrator who books the call.

If the provider has ended the answer and only the connection is still open, a stop, the end of the time or a broken line changes nothing: the cost is known. More data that makes no sense makes it unknown. Nobody repeats a call. Texts of an error, from a provider or a transport, are never shown or stored.

**The server gets an adapter only through [`onlyQuestions`](../src/live/question-only.ts).** It refuses, before the mark, everything except one single question as ADR-027 allows it: another kind of task, notes, files, pages, instructions, earlier answers, and any hint that it does not know.

## Sending and the key

Both are in the local server and not in this package.

- [`live-transport.ts`](../../../apps/api/src/live-transport.ts) is the only code that can send. The address stands in it. It uses an own connection for each call, the normal check of certificates, no proxy and no repetition, and logs nothing.
- [`key-file.ts`](../../../apps/api/src/key-file.ts) reads the key again for each call. It refuses a file that is missing, empty, a link, inside the repository, of another user, or open to other users. Windows itself cannot answer the last point in the same way, so there the server has to run in WSL.
- The server is off for real calls unless it is started with `AI_HUB_LIVE_ENABLED=true` and `AI_HUB_LIVE_KEY_FILE` with the whole path of that file. Both have to come with the command. In `.env`, the first one stops every program. The server also refuses `NODE_DEBUG`, because Node then writes the header with the key into its output.

## Needed before a first real call

Each of these is work for later, and a first real call needs its own approval.

- **The rest of ADR-027**: the ledger in rupiah, the approval, the routes, the connection of all this with the start of the server (P7-05), the screens (P7-07) and the independent check (P7-08).
- **A complete price.** The tax and the fee are not confirmed by a page of OpenAI.
- **A search of all logs, the database and every export for the key and the question** in the connected server. P7-06 has searched only what its own parts return and print.
- **A real test** of what the documentation does not say: how many tokens a provider adds, whether a refused request is billed, whether the model in the answer has exactly the name that was asked for, and whether `cache_write_tokens` is always in the usage, which the documentation reports "when available". If anything is different, the call is held.
- **A new reading** of the documentation, because it can change any day.

## Where live mode stays off

| Place           | What stops it                                                                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Pages and tools | `AI_HUB_MODE=live` and `AI_HUB_LIVE_ENABLED=true` are refused, from the command and in `.env`                                                                      |
| Registry        | It removes the mode `live`, whatever it is given. The adapters also list every model as switched off                                                               |
| Server          | Off by default. Without the setting and a usable key file it does not start for real calls. **With both, it still has no route for them until P7-05 is connected** |
| Page            | No file reaches the adapters, and both finished pages contain none of their texts                                                                                  |
| Windows app     | It contains the page of the demo, so the same applies. Its own program reads no setting and names no provider                                                      |
| Extension       | None of its files reaches the adapters                                                                                                                             |

[`live-stays-off.test.ts`](../test/live-stays-off.test.ts) tests each row, [`live-adapters.test.ts`](../test/live-adapters.test.ts) the adapters, [`live-prices.test.ts`](../test/live-prices.test.ts) the costs, and that this folder has no way to send anything. [`live-transport.test.ts`](../../../apps/api/test/live-transport.test.ts) and [`key-file.test.ts`](../../../apps/api/test/key-file.test.ts) test the two files of the server.
