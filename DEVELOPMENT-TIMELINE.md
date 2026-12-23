# AI Hub — Development Timeline and Decision Gates

Baseline: 24 weeks for zero-incremental-cost pre-beta development, followed by 30 days of controlled live testing. Week 1 starts after founder approval, not on a fixed calendar date. Indicative for part-time development; schedule slips are preferable to quality or budget breaches.

| Phase / weeks | Deliverables | Parallel tracks after dependencies | Exit gate | Incremental spend |
|---|---|---|---|---:|
| P0 / W1 | Repo bootstrap, ADRs, typed contracts, bilingual i18n scaffold, fixtures, baseline tests, project setup | Coordinator; independent market planning; QA after scaffold | G0: repeatable mock baseline; architecture and i18n accepted | Rp0 |
| P1 / W2–4 | Windows-first interactive desktop demo; Indonesian default + English switch; distinct task views; bilingual labeled scripted flows and usable fixture downloads; waitlist/survey | UX, mock/core, market; QA reviews integrated build | G1: demo installed on eligible clean Windows; both languages and persistence tested; no keys/API; signing limits documented | Rp0* |
| P2 / W5–8 | Persisted chats, local adapter, stream/cancel, typed model registry, simulated credit ledger, invite/auth foundation | Provider/core, backend/ledger, UI | G2: contract and data isolation tests; local prerequisites; deterministic costs | Rp0 |
| P3 / W9–12 | DOCX/XLSX/PPTX/PDF engine, uploads, projects, memory, local execution proof | Artifacts, data/memory, desktop | G3: file structure and rendering checks, isolated fixture jobs, export/delete | Rp0 |
| P4 / W13–16 | AI Arena/Council, smart routing, context sharing, quality check, workflow basics, dev-mode Chrome extension | Orchestration, UX, extension | G4: reproducible cross-model mock/local flows with source and usage labels | Rp0 |
| P5 / W17–20 | Local fixture-page browser agent; research orchestration; mock image/video/audio jobs; optional local voice; automation skeleton | Agent, media/research, QA | G5: bounded jobs, approvals, cancellation, honest modes | Rp0 |
| P6 / W21–24 | Security/cost hardening; invite-only backend plan; admin controls; provider permissions and pricing check; installer; live preflight plan | Backend, security QA, desktop, beta ops | G6: preflight approved separately; controls and provider verification complete | Rp0 until authorization |
| P7 / after separate approval | Controlled, invite-only live beta | Beta operations, QA and bug fixes; narrow updates | G7: approved limits met, evidence reviewed | Separate approval |
| P8 / after P7 | Release decision, including legal, support, signing and capacity review | Plan only after beta | G8: independent release review and founder decision | Separate approval |

*Existing hardware/accounts/free-tier eligibility assumed. Unsigned installers may be blocked. Never ask testers to weaken OS security: offer a web demo or delay distribution.

## Critical path
P0 contracts → P1 mock-core + UI + packaged desktop → P2 provider/ledger/auth → P3 artifact and data integrity → P4 cross-model workflows → P5 high-risk tool adapters → P6 security/cost readiness → spend authorization + live preflight → P7 beta → commercial decision.

Use no more than two active implementation threads initially; three only with founder approval after checking Claude usage. Contract freeze and one writer per shared file. Review milestone evidence, not arbitrary percentage completion. At the end of every week record accepted tasks, blockers, usage/spend, next tasks and scope changes. Freeze features in the final week of each gate.

## Post-beta backlog (months 8–12+)
Production cloud sandbox, robust deep research, media APIs, real-time voice/screen sharing, workflow schedules, external OAuth integrations and teams. Release only where demand, safety, provider permissions and reliability justify them. Some proprietary features may never have public APIs. No full parity or launch date is promised.

## Language milestone
Engineering docs remain English. Establish both locale catalogs during P0 and deliver clean-install Bahasa Indonesia, instant English switch, persistence and offline support in P1. Each later release includes bilingual UX, safety/consent, help and credit/error states. Bahasa Indonesia remains the default for Indonesian beta and marketing; English is selectable.
