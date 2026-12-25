# Phase review: G2

- **Phase:** P2, model layer, local server, simulated credits and the page for the server. Checked on 2026-12-24 and 2026-12-25 (WIB) by P2-04, a thread that wrote none of the Phase 2 product code.
- **Checked commits:** first `dc416a9850be44d2369d0f650262c321474ed9e0`, then `b6b431a90b96af53b836891d6f1e74ee03453301`, which adds only the fixes of the findings below (PR 28). The pull request of this document adds tests, records and this review, and gives one existing test more time. It changes no product code.
- **Approved baseline:** `e083119e2056f0937445bd5f3388a179973e8fe3` (Phase 1)
- **Founder approval for this phase:** given on 2026-12-24 in the project chat, for simulated mode on one computer only
- **Gate recommendation:** **CONDITIONAL**. Every criterion that could be tested here passes at the final commit. Excluded are the environments in the last row of the criteria, a real Ollama, and any use beyond simulated mode on one computer.
- **Founder decision:** conditional pass, 2026-12-25, see [G2-ACCEPTANCE.md](G2-ACCEPTANCE.md). This review approves nothing, and nothing has been distributed.

## Tasks

| Task | Status | Pull requests | Merge commits |
| --- | --- | --- | --- |
| P2-00 stricter guards and error codes | Accepted | 18 | `b31fd77` |
| P2-01 model layer and switched-off Ollama adapter | Accepted | 20 | `3a3dae7` |
| P2-02 local server, invites and simulated ledger | Accepted | 19, 21 | `1fc388e`, `075ce8f` |
| P2-03 editing and versions, engine on the server, page for the server | Accepted | 22, 23, 24, 25, 26, 28 | `176a0c9`, `07da186`, `13d08c9`, `0e835b4`, `dc416a9`, `b6b431a` |
| P2-04 this check | Accepted | 29 | `4dd7717` |

From the baseline to `dc416a9`, 161 files changed. The pull requests describe the implementation.

**Deferred:** real providers, local mode, a real Ollama, hosting, payment, screens for invites and the pause.

## Criteria

"Page" is the production build in Chromium on Linux, delivered by the real server with a real PostgreSQL 16.

| Criterion | Evidence | Result |
| --- | --- | --- |
| G2-1 Everything at one commit | Commands below, at `b6b431a` | PASS, after one unit test got more time, see QA-G2-03 |
| G2-2 R04: new, edit, versions, answer again, continue in a branch | Scripted walk with screenshots, demo and page, both languages. The page keeps everything after a restart of the server, the demo after a reload. Deleting removes every version from the storage. | PASS |
| G2-3 R05: estimate, reservation, charge, returned and held credits, too few, pause | The page and the ledger show the same numbers after each step, both languages. New in `tests/e2e/server-page.spec.ts`. | PASS |
| G2-4 Ledger under load | Eight people start, repeat and stop at once. The server is killed at ten moments, then the same requests come again. Eight separate SQL checks add up the entries. No double reservation or charge, no limit exceeded. The new tests noticed 5 of 5 faults planted in the ledger code. New in `tests/integration/ledger-load.test.ts`. | PASS |
| G2-5 Two people | Every route called by the second person, once with the check of the server and once without it, so that only row security is left. A control without row security shows the leak. Page, address, other tab and export are clean. New in `tests/integration/other-person.test.ts`. | PASS |
| G2-6 Accounts | Invites work once and not after their end. What the database keeps after a deletion is what ADR-013 and the page name. Two tabs, lost answers and a tab that does not answer. New in `tests/integration/account-and-modes.test.ts` and `tests/e2e/server-page.spec.ts`. | PASS after the fixes of QA-C3-04 and QA-G2-01 |
| G2-7 Providers | The contract suite runs against the mock and the Ollama adapter with a simulated server. Requests in local or live mode are refused, and the server does not start in either. A model is never replaced. | PASS. A real Ollama: NOT RUN |
| G2-8 Stream and stop | Reload, second tab, stop, approval denied and closed: right message and credits. A stop on a slow database returns the credits, or holds them with `UNKNOWN_USAGE`. It never charges and never loses the reservation. | PASS |
| G2-9 No outbound request, no secret stored | System calls of the server: connections to 127.0.0.1 only. Page: its own address only. Planted question, password, invite and session: none in the log. Password, invite and session are not in the files of the browser profile, except the session in its cookie. The database holds the session identifier, as ADR-013 says, but not the signed cookie. | PASS on Linux |
| G2-10 Simulation is visible | The label is on all 14 screens in every layout below. No raw text key. | PASS |
| G2-11 Layout and keyboard | 280 layouts: 14 screens, 5 widths, 2 languages, 2 themes. 28 more at real 200% zoom. 112 axe runs without a violation. The path from the invite to an approval by keyboard, both languages. | PASS, with one low limit, QA-G2-02 |
| G2-12 This packet | Follows `templates/PHASE-REVIEW.md` and the handoff list for the end of a phase. Every criterion has its evidence, and what was not run is named. | PASS |
| Environments that were not available or not approved: Windows 11 with a Phase 2 build, server on Windows, Firefox, Safari, phones, real screen reader, independent Indonesian proofread | None available or approved | NOT RUN |

Screenshots of the page: [Bahasa Indonesia](g2/g2-server-page-id.webp) and [English](g2/g2-server-page-en.webp). They are taken from the full page, so the status line can cover some text in them. On the screen it stays at the edge.

## Commands and results

Clean clone, Linux, Node 26.15.1, pnpm 12.30.1, PostgreSQL 16.

| Command | `dc416a9` | `b6b431a` with the tests of this pull request |
| --- | --- | --- |
| `pnpm lint`, `typecheck`, `check:config`, `build`, `build:server`, `check:licenses`, `scan:secrets` | exit 0 | exit 0 |
| `pnpm check:env` without the two AWS names | not run in this form | exit 0 |
| `pnpm test` | 1,972 passed in 45 files | 1,993 of 1,994 passed in the complete run. The last one, QA-G2-03, timed out at 5 seconds. Repeated alone, it passed 7 of 8 times, and 0 of 3 times on a computer made busy. With its new limit it passed 3 of 3 times on a busy one. |
| `pnpm audit --audit-level high` | exit 0 | exit 0 |
| `pnpm test:e2e` | 240 of 240 passed | 264 of 264 passed |
| GitHub, CI and Windows app | passed, 14 of 14 steps with the installed app on Windows Server | passed ([CI](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51654386421), [Windows app](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51654386515)) |

The complete run was made at `3fce668`, this pull request on top of `b6b431a`. After it, only the review, the time limit of QA-G2-03 and stricter checks in `account-and-modes.test.ts` changed. Those test files ran again here.

At `5d8c9ab`, GitHub ran everything: 1,994 of 1,994 unit tests, 264 of 264 browser tests and 14 of 14 steps with the installed app ([CI](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51657987834), [Windows app](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51657987809)). After it, only tests and this review changed, for QA-G2-04 and QA-G2-05. That adds two unit tests. The two changed test files ran again here: `ledger-load.test.ts` 6 of 6, `server-page.spec.ts` 14 of 14. The results at the head are in the pull request.

`check:env` fails in this cloud workspace because the workspace itself sets two AWS variable names. The check is right to refuse them. It passes with both left out, and on GitHub.

**On a slowed computer**, everything on one processor core, at `dc416a9`: `pnpm test` 1,972 of 1,972 passed in 184 seconds. `pnpm test:e2e` with two workers: 236 of 240 passed in 17 minutes. The four others are the same accessibility test in both languages and themes. It reached its limit of 30 seconds. Repeated alone on the same core with a longer limit, all four passed in about 35 seconds each. So the page has no fault there, but this test can fail on a very slow computer.

## Findings

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| QA-C3-04 | Low | Language, theme or introduction setting could stay in the browser after an account was deleted, if the stored state could not be read or another tab reset it. The page said "deleted". | Fixed in PR 28, verified here |
| QA-G2-01, new | Medium | Another tab of the same account that was in use during the deletion created its database again. The page said "deleted". The database was empty or held only a draft typed at that moment. No older conversation was seen in it. | Fixed in PR 28, verified here |
| QA-G2-02, new | Low | A control that has the focus in the first moment after loading can lose it, and one key press goes nowhere. Demo: the language switch moved, fixed in PR 28. Page for the server: the top bar is built twice within 0.1 seconds. | Demo fixed. The page stays as a limit. |
| QA-G2-03, new | Low, test only | "is either decided or stopped if both come at the same time" in `apps/api/test/engine.test.ts` does ten rounds within a limit of 5 seconds. Here they took about 4 seconds on a quiet computer and 7 on a busy one, so the test timed out in the final run. With a longer limit it passed 3 of 3 times on a busy computer. GitHub needed 2.5 seconds. | Fixed in this pull request: a limit of 30 seconds for this one test. The rounds and checks are unchanged. The planning thread allowed this exception to the paths of the check. |
| QA-G2-04, new | Low, test only | Found by ChatGPT. The separate SQL check of the events could not see an ended run without any event, or an event after the end. | Fixed in this pull request. A new test plants five such faults, and the check finds each. |
| QA-G2-05, new | Low, test only | Found by ChatGPT. The load test could keep a lock or a connection after a failed check, which would hide the first error. | Fixed in this pull request. A new test lets the work fail on purpose and finds nothing left behind. |
| QA-G2-06, found after the G2 decision, on the merged branch | Low | At `20a4a0c` the Windows app stayed open once on GitHub's machine, after 120 requests to close. Cause: a tool such as `taskkill` can send its request to the hidden helper window of the program. The app then ignored every later request, also from its own close button. Only an inference: that this happened in that run, because its log lists no windows. With the request sent to the helper window the app stayed open 4 of 4 times. In 255 normal rounds it always closed. | Fixed in [PR 31](https://github.com/RayyanAkbar-UI/AI-Hub/pull/31): the app ends itself in that case, after 3 seconds. Limit: a text or a deletion that is not stored by then is lost or stays unfinished, without a warning. A new step with the installed app fails without the fix. The case with blocked storage was not run. |

**How the fixes were checked:** six new browser tests failed before the fix and pass after it, in both languages: unreadable state, a reset in another tab, and another tab in use. In repeated runs with a tab in use, 23 of 26 left a database behind before the fix without any added delay, and 0 of 23 after it, with and without one. A tab that is stopped as by a debugger leads to the message that not everything is deleted, never to "deleted", and the next visit deletes the rest.

Rayyan closed the first six findings on 2026-12-25, QA-G2-02 as an accepted limit. QA-G2-06 came later, and Rayyan closed it on the same day with the merge of PR 31. No finding of this check is open.

**Windows test of the 200% zoom.** It failed in three runs on 2026-12-24. The fourth failure printed a diagnosis: the test had released Ctrl before the 0 reached the app, so the app was right not to zoom. PR 28 makes the test hold the keys. A trial of 40 presses on a busy machine lost none, neither held nor released at once, so it does not show that the change is what helps. This check read that diagnosis in the [log of the run](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51645511141). It does not prove the cause of the three earlier failures, which printed nothing.

**A security check has one new exception.** The first commit of this pull request, `5436c0c`, had a made-up text in a constant called "secret". The secret scan takes it for a key, and it reads the history of all branches, so it failed for every pull request. PR 28 adds one line to `.gitleaksignore`, for this line of this commit only. Rayyan accepted this exception with the merge of PR 28. No credential was involved. The constant has another name now.

## Known limits and what they mean for a person

| Limit | Effect |
| --- | --- |
| The top bar of the page for the server is built twice right after loading (QA-G2-02) | One key press in the first moment can be lost. |
| Credits of a run with unknown usage stay held | The person sees and understands them, but nobody can release them yet. Needed before any live beta. |
| Conversations stay in the browser after signing out, and are not encrypted | Someone who uses the same browser profile can read them with developer tools. The page says so. |
| Conversations do not move to another browser | They exist only where they were written. Deleting the account does not reach other browsers. |
| A page that closes exactly during a start | The run can finish without a visible answer. Its credits show in the list. |
| Answers that were complete before a stop are charged on the server | Accepted by Rayyan. The demo charges nothing for a stopped run. |
| An approval in the last moment of the total time | The person can be told yes, and the run then ends without the action. |
| A run does not survive a crash of the server | It ends as failed, and its credits can stay held. |
| A lost answer to a deletion | The page cannot tell whether the account still exists. It keeps the data and says so. |
| A tab that does not answer during a deletion | The page says that not everything is deleted yet, and finishes on the next visit. |
| Storage that fails when the workspace opens and works later | The page says so and takes no text until it is reloaded. Checked here in both languages. |
| A browser profile that used the page before PR 28 | Its old language, theme and introduction settings stay after a deletion. The page was not released before. Development and tests use a clean profile. |
| After a reload, the newest version of a question shows first, and text in an open editor is lost | The versions themselves are kept. |
| The list of credit entries ends after the newest 100 | The totals cover everything. |
| Invites and the pause have no screen | An administrator needs the API. |
| No HTTPS, one shared limit for sign-in attempts, session identifiers unhashed in the database | The server is for one computer only. Hosting needs its own decision and review. |
| QA-06, one browser feature is not covered by the page policy | Open since Phase 1, before any hosting. |
| Local mode needs a sign for cut-off answers and a test with a real Ollama | It stays switched off. |

## Cost, sources and decisions

- **Cost:** Rp0. No provider was called and no paid service used. Claude plan usage is not measured here.
- **Decision records:** ADR-012, ADR-013 and ADR-014 are accepted.
- **Sample artifacts:** unchanged since Phase 1, checked by the tests of `packages/fixtures`.
- **Private evidence:** complete output, single screenshots and scripts are in the project's private folder.
- **Independent review:** ChatGPT reviewed the Phase 2 pull requests. Its [first review of this packet](https://github.com/RayyanAkbar-UI/AI-Hub/pull/29#issuecomment-8045267307), at `5d8c9ab`, is a conditional pass without a new fault in the product. Its two findings about the tests are QA-G2-04 and QA-G2-05. Its [second review](https://github.com/RayyanAkbar-UI/AI-Hub/pull/29#issuecomment-8045914230), at `ab3adf2`, is a conditional pass that counts both as addressed and asks for no further correction. It did not repeat the measurements that were made by hand for this check.

## Recommended next steps

1. Done on 2026-12-25: Rayyan decided about G2, the findings and the merge.
2. Separately, and only if wanted: a test of a Phase 2 build on the Windows 11 laptop, and whether anyone may receive the demo.
3. Before any live beta: a route that settles held credits. Before any hosting: QA-06.

Phase 3 does not start without Rayyan's explicit approval.
