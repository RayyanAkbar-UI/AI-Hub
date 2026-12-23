# Architecture decisions

Each record needs Rayyan's acceptance at gate G0. "Authorized" marks a point that Rayyan already decided on 2026-12-23.

| Record | Decision | Status |
| --- | --- | --- |
| [ADR-001](ADR-001-stack.md) | Technology stack and versions | proposed |
| [ADR-002](ADR-002-localization.md) | Indonesian-first localization | proposed, direction authorized |
| [ADR-003](ADR-003-monetary-units.md) | Integer micro-rupiah and separate simulated credits | proposed, unit authorized |
| [ADR-004](ADR-004-design-system-package.md) | `packages/ui`, logo and bundled fonts | proposed |
| [ADR-005](ADR-005-public-repository.md) | Public repository without a license | proposed, visibility authorized |
| [ADR-006](ADR-006-mock-only-safety.md) | Fail-closed configuration, network denial and secret scanning | proposed |
| [ADR-007](ADR-007-contracts-v1.md) | Contracts v1 and changes to the kit's draft | proposed |
| [ADR-008](ADR-008-merge-gate.md) | CI checks and founder approval before merge | proposed, direction authorized |

[DEPENDENCY-INVENTORY.md](DEPENDENCY-INVENTORY.md) lists every npm package and its license.

## Known defects

P0-03 QA reproduced both defects. Rayyan made the fixes mandatory before gate G1. Neither is fixed yet, and the tests in `tests/e2e/regression.spec.ts` describe the current, wrong behavior.

| Defect | Owner | Fixed when |
| --- | --- | --- |
| QA-01: once the offline worker is installed, the third-party licenses link opens the app instead of the license text | UX | The link shows the license text online and offline, and the QA-01 test checks for it |
| QA-02: a tab can bring deleted messages back, and the last tab to save removes the other tab's messages | COORD with UX | A reset reaches every open tab, deleted messages never return, messages from both tabs are kept, and both QA-02 tests check for it |
