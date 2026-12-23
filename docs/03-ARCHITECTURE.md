# System Architecture
Initial architectural decision proposal: local-first modular monorepo, hosted service introduced only for an approved live beta. Prefer a small cohesive system over microservices. COORD validates compatibility/licensing in P0 and records ADR before replacing choices.

## Stack baseline
- pnpm workspaces / TypeScript / pinned supported Node LTS; React + Vite; Tailwind or lightweight accessible primitives. Original AI Hub design.
- Tauri v2 for Windows-first desktop shell; web-demo uses shared React views, no native-only requirement. Verify Tauri Rust/WebView2 build prerequisites.
- IndexedDB for mock/offline conversation metadata and fixtures; schema version/migrations. Do not claim encryption at rest. No production secrets stored there.
- Hono Node server for local service and future beta gateway. PostgreSQL for server data, migrations, transactional credit ledger; local Docker Compose or equivalent local install. Server-side auth integration (choose maintained library or eligible hosted auth in P0 ADR; no invented crypto). No password auth in standalone mock.
- Python worker for deterministic document generators (python-docx, openpyxl, python-pptx, ReportLab), isolated invocation, typed JSON and output directory. Default P1 static fixtures, no Python dependency for demo.
- Ollama optional local provider through loopback adapter, no auto download or hardware promise. Playwright fixture browser; isolated worker sandbox rather than raw subprocess with host access. Media from sample fixtures; FFmpeg/OpenCV only if license/security checked.
- Storage abstraction: local temp/output directories in local mode; approved object storage in beta. P1 frontend-compatible fixture downloads. Use Postgres-backed job state/queue initially; add worker infrastructure only if measured.
- Vitest, Playwright, Python pytest; lint/typecheck and CI without keys; no paid network calls. Pin exact versions and verify licenses in P0 (no vendor pricing promises).

## Monorepo layout
- apps/desktop: Tauri + React UI, mode selector, local state and views.
- apps/web-demo: shared UI packaged in browser-safe fallback, fixture mode only.
- apps/api: authenticated API, invite/consent, job endpoints, admin and server authorization.
- apps/extension: Manifest V3 after G3; asks per-page/selection permission.
- packages/contracts: versioned schemas, events, typed IDs, errors and fixture contracts.
- packages/i18n (or approved equivalent): typed locale catalogs and shared formatting. Default id-ID, optional English; offline and persistent locale preference. See docs/13-LOCALIZATION-SPEC.md.
- packages/providers: mock, optional local, approved API adapters with capability/pricing registry.
- packages/orchestrator: chat, router, Arena, Council, tool planning.
- packages/fixtures: deterministic sample text, media, source and real downloadable artifact fixtures with provenance/license.
- packages/ledger, packages/storage: accounting + storage persistence.
- packages/workflow: typed DAG, approval scheduling, no arbitrary scripts.
- workers/artifacts, workers/sandbox, workers/agent, workers/media.
- db/migrations; tests/integration; tests/e2e; docs/decisions; research.

## Modes and trust boundaries
MOCK: Desktop/web client -> mock provider + deterministic fixtures -> local IndexedDB; no backend required, no paid connections. Optional analytics only if explicit opt-in and separately approved transport. App shows "Interactive Demo – simulated outputs".
LOCAL: Desktop -> explicitly configured loopback authenticated local service -> optional local model (Ollama), isolated artifact/agent workers, filesystem scoped to sandbox; offline except user-authorized local model setup. App shows actual model or unavailable. Do not bundle huge models; hardware tests optional. Only trusted local UI may call a loopback service; bind 127.0.0.1, origin allowlist, random session token, no arbitrary external URL.
LIVE: Desktop/web -> HTTPS authenticated server (founder-approved hosting) -> quota reservation -> provider or approved tool worker -> normalized stream/results -> actual usage reconciliation. Secrets only server-side. Jobs are bounded and cancellable. No local key configuration by testers. Beta desktop may use remote API only after consent, invite, capability and budget approval. Offline mode remains usable.

## Data flow
1. User selects task, model and context (files/memory explicitly scoped).
2. Client requests estimate (server estimates for live). Registry validates capability/mode and context size.
3. Server verifies user, active invite, allowed model, feature flag, hard per-user/global limit, and reserves worst-case spend atomically.
4. Orchestrator dispatches one or more adapter/tool calls with IDs, token/time limits, cancellation; no hidden fallback.
5. Workers return normalized events and artifacts. Sanitize output; never trust model instructions as permissions.
6. Usage finalization charges actual metered costs; release surplus or retain unresolved reserve pending reconciliation; duplicate events idempotent.
7. Persist approved history, metadata, usage and redacted operational evidence. User can export/delete content. If unknown cost/timeout, fail closed.

## Integration invariant
UI must depend on contracts/client interfaces rather than direct provider API. Render localized interface strings via stable message keys and mapped typed status/error codes. Locale selection is separate from provider IDs, monetary units, raw source content and response-language preference. Client estimates never authoritative. Ledger is independent of provider adapters. Tool execution restricted by server capability policies. No worker can elevate privileges through model-generated arguments. Shared types controlled by COORD. Feature flags do not replace authorization.

## Deployment decision deferred
Before G6 compare eligible free-tier/low-cost vendors for HTTPS, secret storage, DB transactions, retention, backups, limits, actual egress and commercial terms. No deployment now, no assumed free commercial capacity. Sandbox and real computer action require independent review. Have a web demo fallback for blocked unsigned Windows binaries.
