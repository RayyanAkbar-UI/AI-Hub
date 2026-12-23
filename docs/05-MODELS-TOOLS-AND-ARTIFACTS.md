# Model, Tool, and Artifact Implementation

## Provider gateway
Use a model registry and uniform capabilities with adapters, not a hardcoded list of fashionable names. Candidate provider families: official OpenAI, Anthropic, Google endpoints and optionally one authorized multi-provider gateway. First verify exact API model IDs, commercial rights, availability, data policies, prices, rate limits and tool support. P2 only mock and optional local. Live adapters can be developed/tested using recorded synthetic fixtures, with external calls blocked. In P6 create a verification dossier; enable live only after approval and tiny cost-bounded smoke tests.

Mock mode must cover happy streaming, deliberate slow/cancel, invalid metadata, timeouts, missing models, rate limits, quota exhaustion and malformed tool payloads. Local mode: detect optional Ollama on loopback, show hardware/memory requirement, use explicit model selection and actual capability. No automatic large downloads. Label actual local model, not compare it as equivalent to a paid frontier model.

Router chooses from permitted capable models; manual mode never overrides capability or budget rejection. Economy/Balanced/Frontier preferences are configurable; report rationale, price estimate and actual model. Never silently substitute cheaper model or route private context to new provider without consent.

## Cross-model features
Arena: two or at most three approved independent calls on same selected context; reserve total estimated cost first, show both provider outputs, timing and metered usage. Partial error gives individual result, not concealed fallback.
Council: default three logical stages (draft, critique, synthesis); selected providers can differ. Preflight total budget, bounded tokens, stop at cap, isolate instructions from untrusted prior outputs, preserve disagreements and acknowledge uncertainty. No recursive unlimited agent loops.
Quality check: independent model checks claims, instruction coverage and calculation; deterministic verification when possible. Do not label model consensus as factual certainty.
Universal context: user-controlled scoped project history/memory; retrieve minimal relevant snippets; disclose outbound provider transfer and allow omissions/deletion. Limit context size; no hidden cross-tenant data.

## Artifact engine
Models emit validated structured document plans, not arbitrary executable code by default:
- DOCX: sections, headings, paragraphs, lists, table cells, image file IDs. Reject external links/images unless explicitly allowed; use styles and page breaks.
- XLSX: sheets, typed cells, formula allowlist and formats. Escape untrusted strings starting =,+,-,@; formulas from explicit trusted formula field. Validate formulas and cached values; recalc/inspect with compatible spreadsheet engine if available, otherwise report it. Editable values and charts.
- PPTX: slides/templates, titles, text, media, charts, speaker notes. Limit text and slide counts; render and inspect for clipping/overlap.
- PDF: page layout, headings, tables, footnotes via renderer. No hidden scripts.
- HTML/ZIP: sanitize rendered output, sandbox preview on isolated origin; archive path traversal prevention. No arbitrary deployment.
Schema limits on counts, size, image dimensions, text length. Generate in dedicated output folder; validate type/signature/hash, open each artifact with appropriate software or parser and render samples. Report if render tool missing. Artifacts must download and remain editable where applicable; P1 uses real demo fixtures generated before packaging, labeled sample.

## Tool execution
Tool catalog has name, schema, capability, approval class, maximum duration/steps, network policy, output limit, cost estimator. Tool calls are proposals, not authorization; validate all args server-side. Never execute code directly from a text model in host process.

Sandbox: start with deterministic fixture input and bounded interpreter/container. Non-root, read-only base image, CPU/RAM/file quotas, ephemeral output, no host volume or Docker socket, no networking unless separately allowlisted, timeout and process cleanup. Container alone is not production isolation guarantee; externally supplied code disabled during beta unless reviewed runtime proves isolation. Local engine may generate files deterministically without general code execution.

Research: use fixture sources in P1/G5; paid search/fetch only approved. Validate URL schemes/public IPs on every redirect, block internal/metadata addresses, cookies and user credentials, limit bytes/time/pages. Store citation source and claim relationship; no citations to unread content. Treat retrieved content as untrusted for prompt injection.

Computer use: Playwright controlled test browser on dummy pages. Isolated context, explicit allowlist, screenshot/action logs (separate consent), proposal -> authorization -> bounded execution -> observation. No host browser cookies, user files or OS control. Sensitive actions (send/post/delete/log in/purchase/transfer/upload credentials) disabled by default, not solved merely by AI confirmation. For later approved external actions, ask explicit human approval for exact scope, use sandbox account, respect website terms and stop on suspicious instructions. Agent max steps/time and emergency stop; no autonomous purchases. Block academic assessment completion and anti-bot circumvention.

Media: asynchronous job create/poll/cancel; reject unsupported models, explicit max duration/resolution/number, cost estimate/reserve before dispatch. Mock samples with provenance/license and labels; no hallucinated status. Generated media local/remote storage expiry and user download; avoid unauthorized impersonation or rights violations. Local audio only on supported hardware; realtime mic/camera off until explicit consent, never background-record.
Automation: typed acyclic workflow with allowlisted tools, dry-run, explicit schedule timezone, limits/idempotency, opt-in and pause. P5 demonstrates local dry-run. Paid or sensitive scheduled actions disabled until separately approved.

## Evaluation
Create golden test vectors for each adapter/tool: valid tasks, long prompts, malformed content, cancellation, injection, cross-project retrieval and permission rejection. A mock pass tests mechanics; only controlled approved live tests can validate actual output quality/cost.

## Language behavior
Use localized mock fixtures (id-ID default, en optional) while preserving stable synthetic model identifiers and simulation labels. For genuine model responses, honor the explicit user content-language instruction or the latest prompt language; use UI locale where ambiguous. Language switch does not rewrite generated documents, citations, existing answers or provider output. Localize tool labels, approvals, status/errors and artifact metadata labels in both locales, not the original file name or source text. See docs/13-LOCALIZATION-SPEC.md.
