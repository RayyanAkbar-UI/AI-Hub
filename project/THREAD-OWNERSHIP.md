# Specialist Threads and Ownership
Logical roles, not permanent agents that all run at once.

| Role | Writes after scaffold | Responsibilities |
|---|---|---|
| COORD — Lead/integrator | root manifests, lockfile, packages/contracts, packages/i18n scaffold, docs/decisions, planning, CI wiring | architecture, P0 scaffold, branch base, freeze, integration and gate |
| UX — Desktop/frontend | apps/desktop, apps/web-demo, designated packages/i18n catalogs | original bilingual UI, catalog integration, accessibility, mode badges, installer |
| CORE — Models/orchestration | packages/providers, packages/orchestrator, packages/fixtures | mock/local/live adapters behind flags, stream, registry, routing, Council/Arena, localized mock fixtures |
| BACK — Data/ledger | apps/api, packages/ledger, packages/storage, db/migrations | auth, invites, reservations, file metadata, memory persistence, admin |
| ART — Artifacts/code | workers/artifacts, workers/sandbox, artifact tests | validated Office/PDF, isolated jobs, preview |
| AGENT — Research/automation/computer | workers/agent, packages/workflow | bounded planner, fixture browser, approvals, citations, scheduling |
| MEDIA — Studio/voice | workers/media | media job contracts, mock samples, local audio option |
| EXT — Extension | apps/extension | minimal permissions, selection/page summaries, explicit consent |
| QA — Independent checks | tests/integration, tests/e2e, docs/reviews | black-box QA, regression, adversarial tests and gates |
| MARKET — Validation/ops | private project storage only, outside this repository | Indonesian-first bilingual survey/interviews, landing copy, tester feedback and beta notes |

No worker edits another module, schema, shared contracts, dependencies, CI or lockfile independently. COORD creates paths/interfaces before work begins. Propose cross-module changes via ADR; one writer for shared paths. QA does not self-certify implementation; a separate follow-up may fix issues.

## Coordination cadence
- Coordinator posts task IDs, base SHA, frozen contract version, paths, test criteria, scope and dependency order.
- Separate branch per thread. PR target = approved integration branch, never auto-merge to main. Record actual branch/commit.
- Worker completion report uses handoff template and includes exact commands, actual results, cost, failures, screenshots if UI.
- If dependency is missing, stop or work only on independent fixtures; do not invent interface.
- Coordinator integrates only after approval; QA checks integrated SHA. Founder authorizes merges and gate progression.
- Conflicts: assign single-writer fix; no repeated speculative rebases.
- Record decisions in docs/decisions/ADR-NNN-*.md and explicit founder approvals.
- Two active workers max initially; third only explicitly approved. No extra paid usage, unbounded auto-fix, or repeated retries.

COORD owns shared i18n schema and catalog ownership; UX is the designated catalog writer after scaffold approval. CORE, BACK, ART, AGENT, MEDIA and EXT propose new keys with Indonesian and English values to UX/COORD. QA independently checks catalogs and both languages. See docs/13-LOCALIZATION-SPEC.md.

## Recorded scope exceptions

P1-02, approved by COORD on 2026-12-23 before the changes were made, and compared with the approval at commit `25d0546` of PR 13. These are not founder approvals.

| File | Approved change |
|---|---|
| `packages/fixtures/scripts/check-in-browser.ts` | Finds the 13 sample files in the Documents and Studio views. The hash, playback, decoding and network checks are unchanged. Manual check, not part of CI. |
| `tests/e2e/verification.spec.ts` (two tests), `tests/e2e/tabs.spec.ts` (R2-15), helper in `tests/e2e/tabs-support.ts` | Compare every conversation on screen with the stored one, because the canvas shows one conversation. Stored data, credit and status checks are unchanged. |
| `packages/i18n/src/params.ts` | Entries for new keys only |

P1-04, approved by COORD on 2026-12-23. Not a founder approval.

| File | Approved change |
|---|---|
| `tests/e2e/verification.spec.ts` (random use of three tabs) | A reset step first waits until the button is unlocked in its tab, because the app locks it during a task and a slow machine then reset nothing. No check is removed or weakened. |
| `apps/web-demo/e2e/`: `openView` in `fixtures.ts`, used by `layout.spec.ts` and `layout-checks.ts` | Opens each view with a new page load and waits for the stored data, because a check could still read the view before. `workspace.spec.ts` covers the way between views without a reload, now also in English. |
| `apps/web-demo/e2e/language.spec.ts` (draft after a reload) | Waits until the draft is in the database before the reload. Every check stays. |
