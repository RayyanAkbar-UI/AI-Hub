# ADR-012 — Local models through Ollama

Date: 2026-12-24
Status: accepted by Rayyan on 2026-12-24, before the P2-01 merge. Local mode stays switched off.
Owner: CORE (P2-01), reviewed by the Coordinator and QA

## Problem

A person may want answers from a model on their own computer. That needs no provider and has no bill, but it is the first connection AI Hub would ever open. This record says what exists after P2-01, how local mode could be switched on later, and what is missing until then.

## What exists after P2-01

| Part | State |
| --- | --- |
| Ollama adapter, `@ai-hub/providers/ollama` | Written and tested against a small fake server. Never tested with a real Ollama (NOT RUN). No part of the app creates it, and a test checks that. |
| Model registry | Has only mock mode switched on, and does not ask an adapter whose mode is off. Live mode cannot be switched on at all. |
| `parseRuntimeConfig` | Still refuses `AI_HUB_MODE=local` |
| Page policy | Still `connect-src 'none'` |

## Proposal

**What runs where.** The page never talks to Ollama. It talks to AI Hub's own local server from P2-02, which listens on 127.0.0.1 only. The server owns the adapter, and the adapter talks to Ollama on the same computer. The web demo stays in mock mode, because it has no server.

**How it is switched on.** All four steps are needed, so that no single setting can do it:

1. Rayyan approves it separately, after a test with a real Ollama.
2. A code change lets the local server, and nothing else, accept `AI_HUB_MODE=local`.
3. The page of that build may connect to the address of the local server, and to nothing else.
4. The person turns it on in Settings, after reading in their language what it does. It is off at first.

**What the adapter guarantees.**

| Rule | Behavior |
| --- | --- |
| Only this computer | Accepts a loopback address in numbers. Refuses names, `localhost` too, because a name could lead elsewhere. Ignores proxy settings and refuses redirects. |
| No cloud models | Ollama can also pass prompts to its own servers. A model with a remote address or a name ending in `cloud` is listed as not authorized. This is checked again before each prompt. |
| No downloads | Uses only `/api/tags`, `/api/show` and `/api/chat`. A model that is not installed is unavailable. |
| Real name | The name comes from Ollama, with the provider "Ollama" and the mode "local". An answer that names another model is refused. |
| Price | A known price of zero, `local-no-charge-1`. Nobody bills for the call. Electricity and hardware are not counted. |
| Limits | 120 seconds of silence, 10 minutes and 16 MiB for an answer, 8,192 tokens of context, 1,024 tokens of output |
| Long prompts | Refused if they might not fit, because Ollama can drop the start without saying so. The check counts bytes, so it refuses some prompts that would fit. |
| Cut-off answers | An answer that reaches the output limit ends as failed (`PROVIDER_FAILED`). The text so far is kept and marked as failed. It never looks complete. |
| Errors | Codes only. The words of the server never reach a log. |

Only questions and comparisons can use it. The steps of the other tasks are simulated, so running them in local mode would label a simulation as real.

## Needed before local mode is switched on

- **A test with a real Ollama.** It needs an installation, so it needs Rayyan's approval. The fake server follows the public description and proves nothing about real models, speed or memory.
- **A sign for cut-off answers.** `run.completed` needs an optional `finishReason`, `stop` or `length`, with these texts:
  - Indonesian: "Jawaban ini terpotong karena mencapai batas panjang."
  - English: "This answer was cut off because it reached its length limit."
- **Earlier messages.** The adapter gets only the current question and refuses `memoryScope` other than `none`. A conversation needs the server to pass on earlier messages.
- **Cloud features off in Ollama.** The person should set `OLLAMA_NO_CLOUD=1` or `disable_ollama_cloud`. The adapter cannot see this setting.
- **Texts in both languages** for the setup, the hardware warning, the missing Ollama and the notice about what the model receives.

## Licenses

This is a reading by an engineer, not legal advice. AI Hub would ship neither Ollama nor a model. The person installs both and accepts their terms.

| Item | License | What matters |
| --- | --- | --- |
| Ollama | [MIT](https://github.com/ollama/ollama/blob/main/LICENSE) | Shipping it would need its license text |
| Qwen3 8B | [Apache 2.0](https://huggingface.co/Qwen/Qwen3-8B/blob/main/LICENSE) | Shipping it would need the license text |
| Llama 3.2 | [Community license](https://github.com/meta-llama/llama-models/blob/main/models/llama3_2/LICENSE) | Whoever ships it, or a product containing it, must show "Built with Llama", include the license and follow a use policy. Above 700 million monthly users, a separate license is needed. |
| Gemma 3 | [Gemma terms](https://ai.google.dev/gemma/terms) | Use restrictions must be passed on. Offering it as a hosted service counts as distribution. |

Every model has its own license, and versions of one family can differ. The rule proposed here is that AI Hub never bundles, downloads or recommends a model without a check of that exact version, and that each such choice comes to Rayyan. The license of a model a person chooses is their own responsibility, and the setup text should say so.

## Rejected

- The page talks to Ollama directly: it would open the page policy, and Ollama would have to accept requests from web pages.
- Ollama's client library: a new dependency for three requests, with less control over redirects, proxies and sizes.
- Bundling Ollama or a model: large downloads, licenses to pass on, and hardware promises.
- Asking a cloud model through Ollama: it sends the prompt to another company, so it is live mode and not authorized.

## Limits

- Another program on the same computer could listen on Ollama's port and read the prompts. The adapter cannot tell.
- Ollama updates itself on Windows and macOS and connects to the internet for that. AI Hub does not control it.
- A cloud model is recognized by what Ollama reports. The public description does not promise that every such model is marked, so the setting above matters.
- The adapter asks models not to think aloud (`think: false`). Models that ignore this can use up the output limit without any text. That ends as an error.

## Rollback

Nothing uses the adapter. Removing its file, its tests and the export `./ollama` is the whole rollback.

## Sources

Read on 2026-12-24, some as stored copies from October to December 2026: Ollama's [API](https://docs.ollama.com/openapi.yaml), [errors](https://docs.ollama.com/api/errors), [usage fields](https://docs.ollama.com/api/usage), [cloud models](https://docs.ollama.com/cloud) and [FAQ](https://docs.ollama.com/faq), and the licenses linked above.
