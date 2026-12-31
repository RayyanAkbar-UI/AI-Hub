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

Phase 3, approved by COORD on 2026-12-25. Not founder approvals.

| Task | File | Approved change |
|---|---|---|
| P3-01 | lockfile, license inventory, two texts in both catalogs, records rows | The five packages of ADR-016, their texts, the records of P3-00 and ADR-015 |
| P3-01 | `apps/api/test/support.ts` | One prompt more gets 60 seconds in the stand-in engine, because the waiting run of `other-person.test.ts` ended too early on a slow computer |
| P3-02 | `tests/integration/other-person.test.ts` | Ten new routes and the new tables. No check is removed. |
| P3-03, step A | `packages/i18n/src/params.ts` | Entries for new keys only |
| P3-03, step A | `packages/mock-client/src/local-state.ts` | `export` in front of `withoutConversations` |
| P3-03, step B | `packages/contracts` | Contract 2.6.0, exactly as written in the handover |
| P3-03, step B | both catalogs, `apps/api/package.json`, lockfile, `tests/integration/other-person.test.ts` | Two keys for the preview, one workspace link, one new route. No check is removed. |
| P3-03, step C | ADR-013, ADR-014 or ADR-015, ADR-017, ADR-018, `docs/decisions/README.md`, `planning/TASKS.csv` | Records of the merge of PR 36 and the changed consent text |

Phase 4, approved by COORD on 2026-12-25 and 2026-12-26. Not founder approvals.

| Task | File | Approved change |
|---|---|---|
| P4-02 | `packages/contracts` | Contract 2.8.0: `cleanSelection`, its rule in `SelectionHandoff`, `SELECTION_STATE_ATTRIBUTE` |
| P4-02 | both catalogs, `packages/i18n/src/params.ts` | The texts of the extension and its receiver |
| P4-02 | `apps/web-demo/playwright.config.ts` | The project `extension`, and its build before the tests |
| P4-02 | `apps/web-demo/src`: `App.tsx`, `extension.ts`, `server-main.tsx` | The place of the receiver on the server page |
| P4-02 | `scripts/licenses.ts` | The extension counts as shipped |
| P4-02 | `packages/ui/test/design-system.test.ts` | The test against raw colors also reads the extension. No check is removed. |
| P4-03 | `docs/decisions/ADR-022`, its row in `docs/decisions/README.md`, `planning/TASKS.csv` | The record of what ADR-019 leaves open, and the state of the task |
| P4-04, step B | `packages/storage/src/library.ts` (`setMemoryConsent`), `apps/api/test` | A new consent text replaces the old one and deletes nothing. One old expectation changed for this reason. |
| P4-04, step B | `apps/extension/e2e/pages.spec.ts` | One test waits for the close event of the page instead of the report of the click that closes it. No check is removed. |
| P4-04, step C | `packages/server-client/src/client.ts` | The method `readBalance`, with its test |
| P5-01, step A | `docs/decisions/ADR-023`, its row in `docs/decisions/README.md`, `planning/TASKS.csv` | The acceptance of ADR-023 and P5-00, and how research is built |
| P5-01, step B | lockfile, `apps/api/package.json`, `docs/decisions/DEPENDENCY-INVENTORY.md`, `scripts/licenses.ts` | `playwright-core` 1.63.0 in the local server, with its license and notice texts (approved by Rayyan on 2026-12-26). It must not be in anything that is shipped. |
| P5-01, step B | `docs/decisions/ADR-024`, its row in `docs/decisions/README.md` | How the browser and the pause work |
| P5-01, step B | `apps/web-demo/e2e-server/built-page.spec.ts` | The page holds nothing of the browser control. No check is removed. |
| P5-01, step B | `tests/integration/other-person.test.ts` | Two new routes, for the pause. No check is removed. |
| P5-01, step B | `apps/web-demo/e2e-server/journey.spec.ts` | An approved task has a report of what was done, in place of the sentence about a simulated action |
| COORD, PR 51 | `apps/web-demo/e2e/workflows.spec.ts`, two texts in both catalogs | The questions before the deletion of a workflow and of a run say what stays (QA-G4-02) |

Phase 5, approved by COORD on 2026-12-26. Not founder approvals.

| Task | File | Approved change |
|---|---|---|
| P5-02, step A | `packages/mock-client/package.json`, `pnpm-lock.yaml` | One workspace link to `packages/workflow`, for the check that a decided time belongs to its schedule. No new package. |
| P5-02, step A | `apps/web-demo/src/voice-*.ts` | The module for voice, without screens |
| P5-02, step B | `workers/media/package.json`, `apps/api/package.json`, `pnpm-lock.yaml` | The new workspace package and the link of the server to it. No package from outside. |
| P5-02, step B | `packages/storage/src/library.ts` | `storeArtifacts` and `requireRoomForAll` for several files at once. `storeArtifact` and `requireRoomFor` call them and keep their signatures. |
| P5-02, step B | `packages/providers/src/mock-provider.ts` | One line that passes the media options to the prepared text |
| P5-02, step B | both catalogs, `packages/i18n/src/params.ts`, `apps/web-demo/src/server-texts.ts` | Six keys `media.*` for the names, metadata and previews of the files, and `created.mediaIntro`, because the Studio view of the server page said that no new media is created |
| P5-02, step B | `docs/decisions/README.md` | Records of the merge of PR 53, and the row of ADR-025 |
| P5-02, step B | `apps/web-demo/e2e/layout.spec.ts` (text of the other language) | The list of file endings gets `wav`, because the Studio view lists the new sample sound under its name, like the other samples. No check is removed. |
| P5-03, step A | `packages/contracts/src/service.ts`, `packages/mock-client/src/schedule-store.ts` and its test, `docs/decisions/ADR-007` | `setActive` and the optional `replaces` of `save`, so that no tab undoes the edit or the deletion of another one. The rule has to be in the transaction (agreed with the planning thread on 2026-12-26). |
| P5-03, step C | `packages/contracts/src/service.ts`, `packages/mock-client/src/workflow-store.ts` and its test, `packages/server-client/src/recording.ts` and its tests, `docs/decisions/ADR-007`, `docs/decisions/ADR-022`, `docs/decisions/ADR-024` | The optional `replaces` when a workflow is saved, as for schedules in step A, what a stored conversation says about a form that was being sent when the task ended, and what the page shows of a task in another tab (agreed with the planning thread on 2026-12-26) |
| Correction after P5-04, part 1 | `packages/storage/test/pause.test.ts` (new), one test in `apps/api/test/browsing.test.ts`, `workers/agent`, `packages/fixtures/src/browser-report.ts` with their tests, `docs/decisions/ADR-024` | Made by COORD: the findings QA-G5-01 and QA-G5-02 about the controlled browser |
| Change after G5 | `apps/web-demo` (`AccountPage.tsx`, `app.css`, `e2e-server/tasks-under-control.spec.ts`), both catalogs, `packages/i18n/src/params.ts`, `docs/reviews/G5-REVIEW.md` | Made by COORD: QA-G5-04 and QA-G5-05, and the records of the gate |

Phase 6, approved by COORD on 2026-12-27. Not founder approvals.

| Task | File | Approved change |
|---|---|---|
| P6-00 | `packages/server-client/src/client.ts`, `apps/web-demo/e2e-server` (`people-and-faults.spec.ts`, `tasks-under-control.spec.ts`) | Made by COORD: a file of a task that is still going on can be opened at once, and two tests no longer depend on the speed of the computer |
| P6-00 | `packages/workflow/src/runner.ts` and its test, `apps/web-demo/src/use-workflows.ts`, `docs/decisions/ADR-022` | Made by COORD: a new workflow run stays in the tab that started it |
| P6-01, step A | `packages/server-client/src/client.ts` and its test, `tests/integration` (`other-person.test.ts`, `ledger-load.test.ts`, `created-files.test.ts`, `phase4.test.ts`), one address in `apps/web-demo/e2e-server/personal.spec.ts` | The page reserves a request ID before it stores a question, and the tests respect 3 unfinished tasks for each person. No check is removed. |
| P6-01, step A | `docs/04-API-AND-DATA-CONTRACTS.md`, `docs/decisions/ADR-020`, `docs/decisions/ADR-026` (section "As built in P6-01"), the row of P6-01 in `planning/TASKS.csv` | The routes, the list of reasons, the limit that is closed, and what was built |
| P6-01, step B | `tests/integration/other-person.test.ts`, `docs/04-API-AND-DATA-CONTRACTS.md`, `docs/decisions/ADR-026` (section "Step B") | The new routes and tables in the test between two people, the reason `feedback_full`, what the totals mean, and what was built. No check is removed. |
| P6-04, step A1 | `packages/server-client` (`administration.ts`, `client.ts`, `session.ts`), `packages/i18n`, `apps/web-demo/src`, `apps/web-demo/e2e-server`, `apps/web-demo/test/rendering.test.ts`, `tests/integration/administration.test.ts` | The page of the administrator, the end of an access and the texts for all reasons. Two expectations follow a changed text, and one wait for a real file is longer. |
| P6-04, step A1 | `docs/decisions/ADR-026` (section "As built in P6-04"), the rows of P6-02 and P6-04 in `planning/TASKS.csv` | What was built, and the state of both tasks |
| P6-04, step A2 | `packages/contracts` (2.11.0: `OwnFeedbackList`), `apps/api/src/app.ts` and its tests, `tests/integration/other-person.test.ts`, `docs/04`, `docs/decisions/ADR-007` and `README.md` | Allowed by COORD: `GET /feedback`, with its row in the tests that go through all routes. No check is removed. |
| P6-04, step A2 | `packages/storage/src/database.ts`, `privacy.ts`, `apps/api/src/auth.ts`, `tests/integration/connections.test.ts`, `real-server.ts` | Allowed by COORD: corrections of QA-G6-01 and QA-G6-02 from the independent check, and the explanation beside the feedback in the export |
| P6-04, step A2 | `packages/server-client` (`privacy.ts`, `session.ts`, `administration.ts`), `packages/i18n`, `apps/web-demo` | Statistics, feedback, totals and the offer to delete what a deleted account has left in the browser |
| P6-04, step B | `packages/config` (`browser-guard.ts` and its test), `.github/workflows/windows.yml` | Allowed by COORD: the guard for QA-06, and the build of the Phase 1 app for the test of the update. No new action, package, permission or secret. |
| P6-04, step B | `apps/web-demo`, `packages/i18n`, `apps/desktop` (0.2.0), `packages/providers/test/live-stays-off.test.ts`, `docs/decisions/ADR-006`, `ADR-011`, `ADR-026` | The list of real providers, the test of the finished pages, the test of the update, and the records |
| P6-04, step B | `db/migrations/0008_revoke_without_deadlock.sql`, `packages/storage/test/limits.test.ts` | Allowed by COORD: the correction of QA-G6-04 from the independent check |
| P6-04, step A2 | `tests/e2e/phase5-schedules.spec.ts` | Allowed by COORD: the keyboard test waits for the focus on the heading of each new page before its next key, because it lost an Enter on a slow computer. Three checks more, none removed. |
| P6-05 | `packages/storage/test/cluster.ts`, `tests/integration/real-server.ts`, `packages/providers/docs/PRICES-AND-TERMS.md` | Allowed by COORD: one shared way to find a free port for all test servers, and the note that the fees of OpenRouter are not confirmed again. No check is removed. |

Phase 7, started by Rayyan on 2026-12-30 at Rp0, with simulated or pretended providers only. Not founder approvals.

| Task | Extra paths | Why |
| --- | --- | --- |
| P7-00 | `apps/desktop/e2e/windows.ts` | Made by COORD: the installer tests connect only once the page of the app shows its heading, and say apart whether the app or the connection failed (QA-P6-04B-01, seen again in this pull request). No check is removed and nothing is repeated. The cause is not proven. |
| P7-00 | `packages/storage/src/runs.ts`, `apps/api/src/runner.ts`, `packages/storage/test/ledger.test.ts`, `docs/decisions/ADR-026` | Made by COORD: a task that never began is checked and ended in one transaction. A test failed once in this pull request, because a refused start could store another end in between |
| P7-05 | `packages/contracts/src/server.ts`, `apps/api/src/app.ts`, `server.ts`, `docs/04`, `docs/decisions/README.md` | Allowed by COORD: the word `real-runs` for the export, the setting `real` of the server, and the acceptance of ADR-027 |
| P7-05 | `packages/storage/test/access.test.ts`, `apps/api/test/privacy.test.ts`, `tests/integration/phase6-privacy.test.ts` | Allowed by COORD: rows for the new tables and rights in the tests that go through all of them. No check is removed |
| P7-05 | `apps/api/src/commands/start.ts`, `packages/providers/test/live-stays-off.test.ts` | Allowed by COORD: the connection of the ledger with the sending of P7-06. One check more, none removed |
| P7-08 | `apps/api/test/engine.test.ts` | Allowed by COORD: 30 seconds for the one test that does six whole tasks. It is only slow: alone it takes about 1.8 seconds, and 20 of 20 copies ended by themselves in 4.7 to 5.6 seconds with ten at a time. No check is removed and nothing is repeated |
| P7-08 | `docs/decisions/ADR-027-bounded-real-calls.md` | Allowed by COORD: one sentence of the limits. The smallest purchase of credit is confirmed now, the tax is not |
| P7-07 | `packages/mock-client/src/local-state.ts` | Allowed by COORD: a stored answer keeps `cutOff` and the mode of its question. The version of the browser database stays the same |
| P7-07 | `packages/contracts` (2.13.0: `Message`), `docs/04`, `docs/decisions/ADR-007` and `ADR-027` | Agreed with the planning thread and accepted by the founder on 2026-12-31, with PR 77: a stopped or failed answer of a real model keeps its known cost |
| P7-09 | `apps/api/src/log.ts`, `live.ts`, `live-transport.ts`, `runner.ts`, `real.ts`, `real-setup.ts`, `commands/real.ts`, their tests, `apps/api/README.md` | Agreed with the planning thread on 2026-12-31: corrections of the independent check (P7-08) for the commands and the log line of a first real call |
| P7-08 | `apps/web-demo/e2e-server/phase7-real.spec.ts`, `docs/reviews/P7-PREFLIGHT-REVIEW.md`, `planning/TASKS.csv` | Agreed with the planning thread: the independent browser tests next to those of P7-07, the report, and P7-09 as ACCEPTED |
