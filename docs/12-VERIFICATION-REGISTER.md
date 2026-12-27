# Verification Register — Evidence and Unknowns
Prepared 2026-12-23. Official Claude workflow documentation and Tauri signing guidance were consulted; the remaining links are candidate official documentation to validate at each relevant gate, not claims that current prices, licenses, availability or terms were verified here.

## Verified for this kit
| Topic | Finding | Official source |
|---|---|---|
| Claude new Projects | rolling beta, coordinator and parallel threads; each thread uses plan allowance | https://code.claude.com/docs/en/claude-projects |
| Classic Projects | shared project knowledge; separate chats not equivalent to native threads | https://support.claude.com/en/articles/9517075-what-are-projects |
| Cloud threads | separate branch/PR; cloud environment differs from local, repository hooks/settings permissions/env not automatically applied | https://code.claude.com/docs/en/claude-projects |
| Windows signing | unsigned apps can trigger/block through Windows protections; code signing considerations | https://v2.tauri.app/distribute/sign/windows/ |

## Pending checks (owner must record source and test)
| Gate | Owner | Check | Starting official source |
|---|---|---|---|
| G0 | COORD | selected Node/Rust/Tauri/Vite/pnpm versions, licenses, compatibility and free CI quotas | https://v2.tauri.app/start/prerequisites/ ; https://docs.github.com/actions |
| G0 | COORD | repository and cloud thread access, actual Claude plan allowance | https://code.claude.com/docs/en/claude-projects |
| G1 | UX | Windows installer/signing restrictions, checksum, test clean laptop | https://v2.tauri.app/distribute/sign/windows/ |
| G2 | CORE | local model license, distribution permission, model hardware requirements | https://ollama.com/ ; upstream model license/source |
| G3 | ART | Python renderers and model licenses; isolated execution environment, file renderer capabilities | upstream project repositories and licenses |
| G4 | EXT | Manifest V3 permissions, Chrome policies; no paid publishing yet | https://developer.chrome.com/docs/extensions/ |
| G6 | CORE/BACK | OpenAI API exact model IDs, token/tool/cache/reasoning/media rates, data and commercial terms | https://openai.com/api/pricing/ ; https://platform.openai.com/docs/ ; https://openai.com/policies/ |
| G6 | CORE/BACK | Anthropic models, pricing, computer use, commercial and data terms | https://docs.anthropic.com/ ; https://www.anthropic.com/legal |
| G6 | CORE/MEDIA | Gemini models, Veo, image/audio API prices, limits, terms and data | https://ai.google.dev/gemini-api/docs ; https://ai.google.dev/gemini-api/docs/pricing |
| G6 | CORE/BACK | optional gateway model/provider routing, credit fee, terms and privacy | https://openrouter.ai/docs |
| G6 | COORD/BACK | chosen host, authentication/database/storage, free limits, eligibility, billing/overages, backups, region | chosen official vendor docs |
| G6 | AGENT | search/browser service authorization, terms, costs, isolation | chosen official service docs |
| G6/G8 | COORD | Indonesia privacy/commerce, terms, cancellation, tax, data obligations, signing needs | qualified review + current official regulation and vendor terms |
| G8 | BACK | payment sandbox, signed webhook docs, costs, refunds, tax and production approval | https://docs.midtrans.com/ |

## Results of P6-02 (2026-12-27)

Read by CORE on 2026-12-27, some as stored copies from 2026-11-01 on. Prices, wording, addresses and the day of each copy: [prices and terms](../packages/providers/docs/PRICES-AND-TERMS.md). Expiry: 30 days after the day of each copy. Accounts created, keys requested, forms sent, calls made: none.

| Provider | Verified | Not verified, so it stays off |
|---|---|---|
| OpenAI | exact names, token prices, use in an app for others, Indonesia, no training, 30 days, spending cap with a delay | tax, fee for credits |
| Anthropic | exact names, token prices, Indonesia, no training, 30 days, spending cap | tax, use in an assistant for others, delay of the cap |
| Google Gemini | exact names, prices for text, images, video and audio, 11% VAT for Google Cloud customers in Indonesia | current terms, use in this kind of app, fee for credits; pages about regions, retention and caps only as copies that have expired; any Veo model |
| OpenRouter | fee for credits, choice of the provider behind it, limit for each key | tax, use in an assistant for others, regions, training, retention, full prices |

Status: **disabled for every provider.** Follow-up: a person compares every number with the page shortly before any real use, and tax and terms need a qualified review.

## Required evidence entry
Date/time; owner; capability/provider exact ID; official URL and relevant clause; region/account eligibility verified; pricing input/output/reasoning/cache/tool/media rates and unit; FX and tax/fees; retention/training policy; public API/terms authorization for intended customer use; actual test environment and evidence; confidence and expiry; approval or disabled status; follow-up. If evidence unavailable, feature remains disabled. Revalidate shortly before live beta and whenever price/model/terms change.

Historical model names and prior price examples are not an authoritative pricing registry. No current vendor price claim is needed for mock development. Any cost assumption must be replaced with measured/verified costs before spend.

## Localization verification (v1.1)
G0 COORD: verify selected free i18n solution or local typed adapter compatibility, offline support, licenses, and locale parity CI. G1 UX/QA: actual app first-launch id-ID, English selection and restart/offline persistence, format consistency, bilingual critical UI, keyboard and responsive screenshots. No paid translation services.
