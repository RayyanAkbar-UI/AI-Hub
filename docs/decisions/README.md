# Architecture decisions

Rayyan accepted ADR-001 to ADR-008 at gate G0 on 2026-12-23, including their documented limits. See the [G0 acceptance record](../reviews/G0-ACCEPTANCE.md). Rayyan accepted ADR-009, ADR-010 and ADR-011 on 2026-12-23, before the P1-R2, P1-00 and P1-04 merges, and ADR-012, ADR-013 and ADR-014 on 2026-12-24, before the merges of P2-01, P2-02 and step C of P2-03. The change of ADR-014 in PR 28 was accepted with that merge. Rayyan accepted ADR-015 on 2026-12-25, with the merge of P3-00. Rayyan accepted ADR-016 and ADR-017 on the same day, with the merges of P3-01 and P3-02. The change of ADR-014 for P3-03 was accepted on the same day, with the merge of its step A (PR 35). Rayyan accepted ADR-018 on the same day, with the merge of step B (PR 36), and the part of ADR-014 about created files and the consent text `local-server-3` with the merge of step C (PR 37). Existing test accounts are not asked again. Rayyan accepted ADR-019 on the same day, with the merge of P4-00 (PR 40). Rayyan accepted ADR-021 on the same day, with the merge of P4-02 (PR 42). Rayyan accepted ADR-022 on 2026-12-26, with the merge of P4-03 (PR 45). Rayyan accepted the parts of ADR-020 about suggestions and reviews on 2026-12-25, with the merge of step A of P4-01 (PR 41), the parts about instructions and temporary chats on 2026-12-26, with the merge of step B (PR 44), and the part about a new consent text on the same day, with the merge of step B of P4-04 (PR 49). Rayyan accepted ADR-023 on 2026-12-26, with the merge of P5-00 (PR 52). Rayyan accepted its part about how research is built on the same day, with the merge of step A of P5-01 (PR 54). Rayyan accepted the parts of ADR-025 about voice and schedules on the same day, with the merge of step A of P5-02 (PR 53). Rayyan accepted its part about media on the same day, with the merge of step B (PR 56). Rayyan accepted ADR-024 on the same day, with the merge of step B of P5-01 (PR 55). Rayyan accepted the part of ADR-025 about a question over a reload on the same day, with the merge of step A of P5-03 (PR 57). Rayyan accepted its parts about language packages and about voice on the page on the same day, with the merge of step B (PR 60). Rayyan accepted ADR-026 on 2026-12-27, with the merge of P6-00 (PR 64). Rayyan accepted ADR-027 on 2026-12-30, with the merge of P7-00 (PR 74). That approves no real call.

| Record | Decision | Status |
| --- | --- | --- |
| [ADR-001](ADR-001-stack.md) | Technology stack and versions | accepted |
| [ADR-002](ADR-002-localization.md) | Indonesian-first localization | accepted |
| [ADR-003](ADR-003-monetary-units.md) | Integer micro-rupiah and separate simulated credits | accepted |
| [ADR-004](ADR-004-design-system-package.md) | `packages/ui`, logo and bundled fonts | accepted |
| [ADR-005](ADR-005-public-repository.md) | Public repository without a license | accepted |
| [ADR-006](ADR-006-mock-only-safety.md) | Fail-closed configuration, network denial and secret scanning | accepted |
| [ADR-007](ADR-007-contracts-v1.md) | Contracts v1 and changes to the kit's draft | accepted |
| [ADR-008](ADR-008-merge-gate.md) | CI checks and founder approval before merge | accepted |
| [ADR-009](ADR-009-tab-safe-state.md) | Safe shared state for several tabs, contracts v2 | accepted |
| [ADR-010](ADR-010-demo-journeys.md) | Contract additions for the demo journeys, version 2.1.0 | accepted |
| [ADR-011](ADR-011-desktop-shell.md) | Windows app, installer, encrypted builds and two license additions | accepted |
| [ADR-012](ADR-012-local-models.md) | Local models through Ollama, switched off | accepted |
| [ADR-013](ADR-013-local-server.md) | Local server, sign-in, database and simulated ledger | accepted |
| [ADR-014](ADR-014-server-page.md) | Page for the local server | accepted |
| [ADR-015](ADR-015-files-projects-memory.md) | Created files, projects, memory and uploads, contract 2.5.0 | accepted |
| [ADR-016](ADR-016-renderers-and-sandbox.md) | File renderers and isolated code | accepted |
| [ADR-017](ADR-017-library-storage.md) | Storage of projects, notes, files and memory | accepted |
| [ADR-018](ADR-018-created-files.md) | Tasks that create files, and their charge | accepted |
| [ADR-019](ADR-019-models-workflows-extension.md) | Several models, instructions, temporary chat, workflows and the browser extension, contract 2.7.0 | accepted |
| [ADR-020](ADR-020-suggestions-and-reviews.md) | Suggested models, reviews, custom instructions and temporary runs in the engine and on the server | accepted |
| [ADR-021](ADR-021-browser-extension.md) | Browser extension: access, handover and what a hostile page can do, contract 2.8.0 | accepted |
| [ADR-022](ADR-022-workflow-runner.md) | How a workflow runs, goes on after a crash, and ends | accepted |
| [ADR-023](ADR-023-research-browser-media-schedules.md) | Research, a controlled browser, media, voice and schedules, contract 2.9.0 | accepted |
| [ADR-024](ADR-024-controlled-browser.md) | How the controlled browser works, what it refuses, pause | accepted |
| [ADR-025](ADR-025-voice-schedules-media.md) | How voice, schedules and media work in detail | accepted |
| [ADR-026](ADR-026-limits-access-privacy-live-adapters.md) | Spending limits, access, privacy and connections that stay off, contracts 2.10.0 and 2.11.0 | accepted |
| [ADR-027](ADR-027-bounded-real-calls.md) | Real AI answers under an approval with an amount and a last day, contracts 2.12.0 and 2.13.0 | accepted |

[DEPENDENCY-INVENTORY.md](DEPENDENCY-INVENTORY.md) lists every npm package and its license. [RUST-DEPENDENCIES.md](../../apps/desktop/RUST-DEPENDENCIES.md) does the same for the Windows app.

## Fixed defects

P0-03 QA found the first five defects, and P1-05 found QA-11 and QA-12. P1-R3 verified the fixes of QA-01 and QA-02 independently on the integrated code, and Rayyan closed both on 2026-12-23. P1-05 did the same for QA-07 to QA-09, and Rayyan closed them on 2026-12-24. P1-05 also verified the fix of QA-11. QA-12 concerned tests only and was checked by GitHub's runs. Rayyan closed both on 2026-12-24. An independent thread verified QA-04, QA-05 and the result for P1-R3-A, and Rayyan closed all three on 2026-12-24. The [remediation plan](../../planning/P1-REMEDIATION-PLAN.md) has the acceptance criteria.

| Defect | Fixed in | Tests |
| --- | --- | --- |
| QA-01: once the offline worker is installed, the third-party licenses link opens the app instead of the license text | PR 8 | `tests/e2e/regression.spec.ts` |
| QA-02: a tab can bring deleted messages back, and the last tab to save removes the other tab's messages | PR 9 | `tests/e2e/tabs.spec.ts`, `tests/e2e/upgrade.spec.ts`, `tests/e2e/verification.spec.ts`, `packages/mock-client/test` |
| QA-04: the network guard of the tests misses some ways to connect | PR 18 | `packages/config/test/network.test.ts` |
| QA-05: the check for forbidden credential names misses some names | PR 18 | `scripts/scripts.test.ts` |
| QA-07: a stopped answer is saved without a mark | PR 13 | `apps/web-demo/e2e/workspace.spec.ts`, `tests/e2e/verification.spec.ts` |
| QA-08: the message is unclear when the browser blocks storage | PR 13 | `apps/web-demo/e2e/workspace.spec.ts` |
| QA-09: the mock service accepts an output limit above the limit of the model | PR 12 | `packages/mock-client/test/journeys.test.ts`, `tests/integration/mock-service.test.ts` |
| QA-11: closing the demo while storage is slow can lose a confirmed deletion of the demo data without a warning | PR 16 | `apps/web-demo/e2e/unsaved.spec.ts`, `apps/desktop/e2e/installed-app.spec.ts` |
| QA-12: tests start a task before its cost is shown and can time out on a slow computer | PR 16 | `expectCost` in `apps/web-demo/e2e/fixtures.ts` |

P1-R3-A, an old tab that sleeps while saving, was closed without a change to the product. [ADR-009](ADR-009-tab-safe-state.md) describes the accepted limit.
