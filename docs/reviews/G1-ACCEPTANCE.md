# G1 acceptance record

- **Decision:** CONDITIONAL PASS, given by Rayyan (founder) on 2026-12-24 at 06:00 UTC
- **Checked commit:** `74b662211c36d6b4985544e174b41569a1b4dd21` on `phase/p1`
- **Evidence:** [G1 review](G1-REVIEW.md), merged with PR 15 as `bf29618e9a2867d65919a84814cbfde8c640df2e` on Rayyan's instruction
- **Independent review:** ChatGPT gave two verdicts on the final commit of PR 15, "conditional pass" and "pending evidence". Both name the same open points, listed below, and ask for no further change to the packet.

## What was accepted

- The web demo is accepted.
- QA-07, QA-08 and QA-09 are closed, decided by Rayyan on 2026-12-24.

## Conditions

1. The Windows installer stays excluded until it is tested on Windows 11. The test ran on 2026-12-24, after this decision, and passed: see "Windows 11 laptop" in the review. It does not allow giving the installer to anyone.
2. QA-11 is fixed and independently verified before anyone receives the demo. The task is P1-06.
3. Development stays mock-only, with Rp0 of additional spending.

This decision does not start Phase 2 and does not allow signing, hosting or giving the demo to anyone. Each of these needs Rayyan's separate approval.
