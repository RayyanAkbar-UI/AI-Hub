# AI Hub — Feature Capability Matrix
This is a functional parity target, not an audit claiming all named providers offer each feature now. Availability and terms must be verified for every provider before live enablement. ChatGPT/Claude/Gemini are reference categories of products, not UI templates.

Legend: M = labeled deterministic mock, L = local implementation/adapter (hardware-dependent), A = approved commercial API, H = owned software + API, D = deferred/unverified. All paid features default disabled. Gate is first meaningful implementation target, not universal availability.

| Capability family | P1 demo | Intended real implementation | First gate | Live beta / future |
|---|---|---|---|---|
| Frontier chat, reasoning effort | M | A provider adapter + model registry | G2 | G7 limited authorized models; reasoning limits |
| Streaming, stop, retry, edit, regenerate, branch | M | L/H shared event protocol | G2 | G7 |
| Model switching, context continuity | M | H capability/context service | G2 | G7 |
| Multimodal input, image understanding | M | A supported model; local parsing | G3 | G7 conditional |
| File upload, OCR, analysis | M | L parsers/H model | G3 | supported types first |
| Word/Excel/PPT/PDF creation and edit | M usable sample files | L structured renderers/H model | G3 | basic creation first; edit incremental |
| Code execution, charts, data analysis | M | L restricted code sandbox/H | G3 | no untrusted cloud execution until security review |
| Interactive HTML/artifacts, website preview | M | L sanitization + isolated origin | G3 | deployment D |
| Projects, memory, knowledge base, custom instructions | M | L/H user-controlled retrieval | G3 | G7 supported |
| Temporary chat, export/share | M | L ephemeral storage/export; share D | G3 | sharing gated |
| AI Arena, AI Council | M | H parallel/serial calls, actual metering | G4 | G7 limited |
| Smart routing, quality assurance, custom assistants | M | L rules/H model review | G4 | G7 |
| Chrome extension, page summaries | M | L dev-mode MV3 with consent | G4 | publication D |
| Workflow builder, no-code repeatable tasks | M | L/H typed DAG | G4 | beta bounded/manual |
| Research, citations, deep research | M | H search under rules + bounded planner | G5 | selected testers only |
| Browser/computer use, screenshots, form assistance | M | L fixture Playwright/H approved service | G5 | selected testers, restricted rights |
| Agent progress, pause, approval, emergency stop | M | L/H job state machine | G5 | required |
| Image generation/edit/upscale | M | L optional / A approved provider | G5 | selected genuine image tasks |
| Video generation/edit | M | A provider + local postprocess | G5 | 3 short trials, no all-user guarantee |
| Voice, STT/TTS | M | L optional / A realtime or audio API | G5 | selected voice trials |
| Camera/screenshare/live translation | M UI only | H device consent + approved realtime stream | Future | D unless explicitly qualified |
| Audio/music generation | M preview | A provider rights review + local processing | Future | D |
| Scheduled automations/notifications | M | L scheduler/H server jobs and reapproval | G5 | future real schedules |
| Git integration/repository analysis/coding agent | M | H scoped repo access, sandbox/PR review | Future | D |
| Email/calendar/drive connectors | M | H official OAuth least scope | Future | D |
| Teams, collaboration, enterprise controls | M concept | H RBAC/audit/share | Future | D |
| Indonesian-first bilingual UI | Working id-ID default + English switch | L/H shared i18n catalogs, persistent locale, localized consent/errors/credits | G1 | Required in every phase |
| International payments | M | H regulated payment API | G8+ | no live billing in demo |
| Native provider-only private memory/projects, provider subscriptions, proprietary agents | Not offered | D: no unauthorized replication | Never assumed | clearly disclose |

## Exclusive feature hypotheses
Arena provides transparent side-by-side responses; Council produces independent draft, critique and synthesis, preserving disagreement; routing suggests an available cost-effective model; universal context is user-permissioned; artifact engine works across models; reusable workflows plus cost forecasts and Indonesian payment options after commercialization. These are product hypotheses, not uniqueness claims versus all competitors.

## Live capability registry conditions
Before exposing any model/provider/feature, record official model ID, availability/region, capabilities, token/context/output limits, rate limits, commercial and data terms, pricing version and tool cost, test date, actual adapter test evidence and approval. Disable if any mandatory field is unknown. Never reuse model names from historical examples as verified IDs.
