# G0 acceptance record

- **Decision:** CONDITIONAL PASS, given by Rayyan (founder) on 2026-12-23 at 06:59 UTC
- **Accepted commit:** `a5a2c75b4be391caf326b97cf17169093c7d60e8` on `phase/p0`
- **Baseline:** `683300923cb44361c20e4ede63f67341d33f9468`
- **Independent review:** ChatGPT reviewed the G0 packet before the decision, as reported by Rayyan
- **Tests on the accepted commit:** 339 unit and integration tests, 13 configuration cases and 42 Chromium tests passed. [CI run](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51269078343)

## Tasks

| Task | Status | Integrated by |
| --- | --- | --- |
| P0-01 scaffold, contracts, localization | ACCEPTED | PR 2 |
| P0-02 market research materials | ACCEPTED, kept in private storage | not in this repository |
| Merge gate | ACCEPTED | PR 3 and PR 6 |
| P0-03 QA and security | ACCEPTED | PR 4 |

## Conditions

1. ADR-001 to ADR-008 are accepted, including their documented limits.
2. QA-01 and QA-02 are the first Phase 1 tasks. Until both are independently verified as fixed, there is no G1 and no distribution. See the [remediation plan](../../planning/P1-REMEDIATION-PLAN.md).
3. All other findings keep their owner and deadline in the private findings register.
4. Phase 1 starts after G0 closure, in the approved task order, with at most two implementation threads.
5. ChatGPT's final verdict on the exact commit comes before each request to authorize a merge.
6. Development stays mock-only, with Rp0 of additional spending.

These still need separate approval: Windows toolchain installation, the app icon, tester recruitment, research distribution, deployment, live providers and paid services.

## Not available at this gate

The Windows build and installer, Firefox, Safari and screen readers were NOT RUN. Three of the 42 browser tests describe QA-01 and QA-02 as they behave today. They do not show a fix.

G0 closes when Rayyan authorizes the merge of the closure pull request into `main`.
