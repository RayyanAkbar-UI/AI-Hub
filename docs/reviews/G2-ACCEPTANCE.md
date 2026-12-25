# G2 acceptance record

- **Decision:** CONDITIONAL PASS, given by Rayyan (founder) on 2026-12-25 at 00:33 UTC
- **Checked commit:** `b6b431a90b96af53b836891d6f1e74ee03453301` on `phase/p2`
- **Evidence:** [G2 review](G2-REVIEW.md), merged with PR 29 as `4dd7717ad077c4a78fb5e84f6be8d6b643f07cfc` on Rayyan's instruction. PR 29 changes no product code.
- **Independent review:** ChatGPT gave a conditional pass twice, at [`5d8c9ab`](https://github.com/RayyanAkbar-UI/AI-Hub/pull/29#issuecomment-8045267307) and, after two corrections to the tests, at [`ab3adf2`](https://github.com/RayyanAkbar-UI/AI-Hub/pull/29#issuecomment-8045914230). The second one asks for no further correction.
- **Final checks at `ab3adf2`:** 1,996 of 1,996 unit tests, 264 of 264 browser tests, 1 of 1 Rust test, and 14 of 14 steps with the installed demo on Windows Server ([CI](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51661309207), [Windows app](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51661309202)).

## What was accepted

- Phase 2, for simulated use on one computer only.
- QA-C3-04 and QA-G2-01 to QA-G2-05 are closed, decided by Rayyan on 2026-12-25. QA-G2-02 is closed as an accepted limit of the page for the server: one key press in the first moment after loading can be lost.

## Conditions

1. Development stays mock-only, with Rp0 of additional spending.
2. These environments were not tested and are not part of the acceptance: a Phase 2 build on Windows 11, the local server on Windows, Firefox, Safari, phones, a real screen reader, a real Ollama and an independent Indonesian proofread.
3. The known limits in the review stay. Two of them have a deadline: held credits need a way to be settled before any live beta, and QA-06 must be fixed before any hosting.

This decision does not start Phase 3. It does not allow real providers, local mode, hosting, spending or giving the demo to anyone. Each of these needs Rayyan's separate approval.
