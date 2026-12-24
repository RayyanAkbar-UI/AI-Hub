# G1 acceptance record

- **Decision:** CONDITIONAL PASS, given by Rayyan (founder) on 2026-12-24 at 06:00 UTC
- **Checked commit:** `74b662211c36d6b4985544e174b41569a1b4dd21` on `phase/p1`
- **Evidence:** [G1 review](G1-REVIEW.md), merged with PR 15 as `bf29618e9a2867d65919a84814cbfde8c640df2e` on Rayyan's instruction
- **Independent review:** ChatGPT gave two verdicts on the final commit of PR 15, "conditional pass" and "pending evidence". Both name the same open points, listed below, and ask for no further change to the packet.

## What was accepted

- The web demo is accepted.
- QA-07, QA-08 and QA-09 are closed, decided by Rayyan on 2026-12-24.

## Conditions

1. The Windows installer stays excluded until it is tested on Windows 11. A functional test on one Windows 11 computer passed on 2026-12-24, after this decision: see "Windows 11 laptop" in the review. It shows that the tested build works there. It is no acceptance of the installer and does not allow giving it to anyone. The web demo stays the alternative.
2. QA-11 is fixed and independently verified before anyone receives the demo. Done: P1-06 was merged with PR 16 as `d0cb73e7f882cc891a112eee4a8b0e8289355c3c`, P1-05 verified QA-11, and Rayyan closed QA-11 and QA-12 on 2026-12-24. ChatGPT's verdict on PR 16 is "pending evidence": it asked for a Windows 11 test of the new installer, including the deletion. That test passed on 2026-12-24 with the installer built from `d0cb73e`.
3. Development stays mock-only, with Rp0 of additional spending.

This decision does not start Phase 2 and does not allow signing, hosting or giving the demo to anyone. Each of these needs Rayyan's separate approval.

The gate decision, the closing of findings, distribution and the start of Phase 2 are four separate decisions. This record contains only the first two.
