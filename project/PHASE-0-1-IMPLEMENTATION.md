# Phase 0 and Phase 1 — Implementation Brief
Read this before any coding. The objective is a working, no-provider-key interactive desktop demo, not complete AI Hub. P0 must be accepted before P1. No paid calls, no new hosting deployment, no paid tooling, no external publication. All path and command proposals must be validated in actual repo by COORD.

## P0-01 COORD — scaffold and lock contracts
Inputs: README.md, CLAUDE.md, docs/03 and 04, documents 06/07, docs/13-LOCALIZATION-SPEC.md and Design System v1.1.
1. Inventory repo state, OS/toolchain, plan usage, installed Node/pnpm/Rust, and check no paid API secrets are configured without exposing values.
2. Record ADR-001 for desktop bundle, pnpm, React/Vite, Hono/local API, offline IndexedDB, optional local service versus beta hosted server. Confirm Windows target/requirements and defer remote deployment. Record supported versions/license check, why rejected alternatives are not chosen.
3. Set up monorepo with root scripts and pin lockfile, .gitignore and synthetic .env.example. Default AI_HUB_MODE=mock; AI_HUB_LIVE_ENABLED=false. No real endpoint or key. Implement config parser that disallows live in development/test. Add a centralized test adapter/network guard and one test deliberately attempting outbound provider access which must reject.
4. Create minimal package skeleton and common schema definitions (RunMode, ModelDescriptor, TaskRequest, Estimate, Usage, Event, Job, Artifact, Error) from docs/04. Version and commit contract baseline. Set up shared typed id/en i18n catalogs, locale default Indonesian, persistence contract, catalog parity CI and a real default-locale smoke test. Include typed mock UI service interface: listModels, estimate, startRun, subscribe, cancel, getJob, load/save local state, list/download sample artifacts. Do not implement paid provider endpoints.
5. Set up minimal runnable React smoke view and fixture test (one valid response), lint/typecheck/build/test commands; ensure no no-op passing scripts. If native toolchain unavailable, validate web build and register actual blocker; do not install unapproved paid software. Use sandbox local mock tests.
6. Output exact repo tree, lockfile, tested commands/logs, base/commit SHA, ADR, outstanding dependencies, no-spend evidence. Handoff. COORD has write authority for root/contract/CI scaffold only during P0.

## P0-02 MARKET — independent planning
Copy Indonesian-default and English-alternative survey/interview questions into Survey.md and Interview-Guide.md in private project storage, outside this repository; add recruitment screening, participant consent summary and planned success metrics. Do not contact people, send a form, launch landing page or create paid assets. Provide survey draft for founder. Does not depend on app scaffold.

## P0-03 QA
After COORD and MARKET changes accepted into integration baseline, inspect actual commands/test results, reproduce mock smoke and verify absence of paid APIs. Confirm scope and shared paths. If native toolchain missing, record block and required local action; P1 setup may proceed only with explicit gate decision. Submit G0.

## P1-01 CORE — mock engine + fixtures
- Implement provider interface as deterministic async event stream (seeded by fixture scenario, stable order and sequence); include text chunks, tool progress, fake estimate/usage tagged mock, artifact references and terminal states.
- Scenarios: normal, slow/abort, quota exceeded, unavailable model, timeout, error, agent approval/cancel, media progress, Arena comparison and Council multi-stage sample. Model names "Mock Model A" and "Mock Model B"; never real identities.
- Prepare non-sensitive synthetic sample files (DOCX/XLSX/PPTX/PDF) and sample media/illustrations; verified readable artifacts, hashed and labeled; keep asset size modest. Use self-authored or appropriately licensed assets and record provenance. No generated outputs claimed live. Localize scripted mock fixtures for both languages, preserve stable synthetic model IDs.
- Unit tests asserting deterministic events, cancellation, failure, no external fetch, sample file signature and discoverability. Handoff contract mismatch to COORD.

## P1-02 UX — desktop/web shell
- Implement responsive workspace, model picker, mode banner, navigation, composer, attachment sample, result view and skeletons for all planned categories. Use typed fixture contract/fake stub until CORE merged; no rewriting shared schema.
- Implement onboard/reset, local demo state persistence, accessibility keyboard, error/disabled states and clear mock status. No credentials. Original AI Hub brand design (docs/08 and Design System v1.1). First-launch Bahasa Indonesia with English selector in onboarding/settings/workspace; persist offline, use typed catalogs, accessible names, status/errors and consent in both. Preserve task/history/theme on switching.
- Build normal browser demo first with Tauri shell integration. Implement web fallback without native API assumptions. Screenshots at representative desktop viewport and keyboard test.
- Root dependency requests go to COORD, do not change lockfile independently. Handoff.

## P1-03 MARKET
Prepare Indonesian-first, English-alternative copy for landing/waitlist, onboarding script, demo tasks, consent and feedback questionnaire. No public publishing.

## P1-04 UX — integration and native package
- After P1-01 and 02 accepted, connect actual fixture mock provider and test all P1 demo journeys (docs/08), downloads including sample files. Handle cancellation and no network.
- Build actual Windows x64 installer in a supported Windows environment (local Claude session if needed). Validate cold start offline; install, launch, reset, restart, uninstall/reinstall. Record exact build command/output, OS/hardware, version, SHA-256 and signing status.
- If unsigned installer blocked or Windows environment unavailable, mark native validation blocked and provide browser fallback, do not disable OS controls or mark installer pass. Don't distribute.
- Document install requirements and supported environment in release notes generated only after tests.

## P1-05 QA — G1 packet
Use approved integrated SHA. Check mock feature labels in both locales, default/persistence/switch/reset/offline, catalog parity, no untranslated state, network deny, file fixture downloads open, all core journeys, accessible controls, native installer proof/fallback, no provider key anywhere in client. Review PR diff, screenshots, test logs and artifacts. Provide pass/conditional/fail with explicit user-facing limitations; founder decides next gate/distribution.

## Out of scope P0/P1
Paid APIs, real usage metering, actual cloud auth/payments, Ollama dependency/download, live computer control, general code execution, real search, actual video generation, user account data collection, publishing extension or installer. Mock visuals/features cannot be accepted as true AI functionality. All future functions remain roadmap items, not tasks to accelerate scope in these phases.
