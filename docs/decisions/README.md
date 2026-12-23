# Architecture decisions

Rayyan accepted ADR-001 to ADR-008 at gate G0 on 2026-12-23, including their documented limits. See the [G0 acceptance record](../reviews/G0-ACCEPTANCE.md). Rayyan accepted ADR-009 on 2026-12-23, before the P1-R2 merge.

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

[DEPENDENCY-INVENTORY.md](DEPENDENCY-INVENTORY.md) lists every npm package and its license.

## Known defects

P0-03 QA reproduced both defects. Rayyan made them the first Phase 1 tasks and mandatory before gate G1 and any distribution. The [remediation plan](../../planning/P1-REMEDIATION-PLAN.md) has the changes and tests. Both stay open until P1-R3 has verified the fixes independently. The fix for QA-02 is the P1-R2 pull request, with its tests in `tests/e2e/tabs.spec.ts`, `tests/e2e/upgrade.spec.ts` and `packages/mock-client/test`.

| Defect | Owner | Fixed when |
| --- | --- | --- |
| QA-01: once the offline worker is installed, the third-party licenses link opens the app instead of the license text | UX | The link shows the license text online and offline, and the QA-01 test checks for it |
| QA-02: a tab can bring deleted messages back, and the last tab to save removes the other tab's messages | COORD with UX | A reset reaches every open tab, deleted messages never return, messages from both tabs are kept, a run started before a reset never charges the new balance, and tests check for all of it |
