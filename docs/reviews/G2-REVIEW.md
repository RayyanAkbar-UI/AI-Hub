# Phase review: G2

- **Phase:** P2, model layer, local server, simulated credits and the page for the server. Checked on 2026-12-24 and 2026-12-25 (WIB) by P2-04, a thread that wrote none of the Phase 2 product code.
- **Checked commits:** first `dc416a9850be44d2369d0f650262c321474ed9e0`, then @@FIX@@, which adds only the fixes of the findings below (PR 28). The pull request of this document adds tests, records and this review. It changes no product code.
- **Approved baseline:** `e083119e2056f0937445bd5f3388a179973e8fe3` (Phase 1)
- **Founder approval for this phase:** given on 2026-12-24 in the project chat, for simulated mode on one computer only
- **Gate recommendation:** @@REC@@
- **Founder decision:** pending. This review approves nothing.

## Tasks

| Task | Status | Pull requests | Merge commits |
| --- | --- | --- | --- |
| P2-00 stricter guards and error codes | Accepted | 18 | `b31fd77` |
| P2-01 model layer and switched-off Ollama adapter | Accepted | 20 | `3a3dae7` |
| P2-02 local server, invites and simulated ledger | Accepted | 19, 21 | `1fc388e`, `075ce8f` |
| P2-03 editing and versions, engine on the server, page for the server | Accepted | 22, 23, 24, 25, 26, 28 | `176a0c9`, `07da186`, `13d08c9`, `0e835b4`, `dc416a9`, @@FIX7@@ |
| P2-04 this check | In review | @@PR@@ | none yet |

From the baseline to `dc416a9`, 161 files changed. The pull requests describe the implementation.

**Deferred:** real providers, local mode, a real Ollama, hosting, payment, screens for invites and the pause.

## Criteria

"Page" is the production build in Chromium on Linux, delivered by the real server with a real PostgreSQL 16.

| Criterion | Evidence | Result |
| --- | --- | --- |
| G2-1 Everything at one commit | Commands below, at @@FIX7@@ | @@R1@@ |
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
| Windows 11 with a Phase 2 build, server on Windows, Firefox, Safari, phones, real screen reader, independent Indonesian proofread | None available or approved | NOT RUN |

Screenshots of the page: [Bahasa Indonesia](g2/g2-server-page-id.webp) and [English](g2/g2-server-page-en.webp). They are taken from the full page, so the status line can cover some text in them. On the screen it stays at the edge.

## Commands and results

Clean clone, Linux, Node 26.15.1, pnpm 12.30.1, PostgreSQL 16.

| Command | `dc416a9` | @@FIX7@@ |
| --- | --- | --- |
@@CMDS@@

`check:env` fails in this cloud workspace because the workspace itself sets two AWS variable names. The check is right to refuse them. It passes with both left out, and on GitHub.

**On a slowed computer**, everything on one processor core, at `dc416a9`: `pnpm test` 1,972 of 1,972 passed in 184 seconds. `pnpm test:e2e` with two workers: 236 of 240 passed in 17 minutes. The four others are the same accessibility test in both languages and themes. It reached its limit of 30 seconds. Repeated alone on the same core with a longer limit, all four passed in about 35 seconds each. So the page has no fault there, but this test can fail on a very slow computer.

## Findings

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| QA-C3-04 | Low | Language, theme or introduction setting could stay in the browser after an account was deleted, if the stored state could not be read or another tab reset it. The page said "deleted". | Fixed in PR 28, verified here |
| QA-G2-01, new | Medium | Another tab of the same account that was in use during the deletion created its database again. The page said "deleted". The database was empty or held only a draft typed at that moment. No older conversation was seen in it. | Fixed in PR 28, verified here |
| QA-G2-02, new | Low | A control that has the focus in the first moment after loading can lose it, and one key press goes nowhere. Demo: the language switch moved, fixed in PR 28. Page for the server: the top bar is built twice within 0.1 seconds. | Demo fixed. The page stays as a limit. |

**How the fixes were checked:** @@VERIFY@@

Rayyan closes a finding. No Critical, High or Medium finding is open.

**Windows test of the 200% zoom.** It failed in three runs on 2026-12-24. The fourth failure printed a diagnosis: the test had released Ctrl before the 0 reached the app, so the app was right not to zoom. PR 28 corrects the test. This check read that diagnosis in the [log of the run](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51645511141). It does not prove the cause of the three earlier failures, which printed nothing.

## Known limits and what they mean for a person

| Limit | Effect |
| --- | --- |
| Credits of a run with unknown usage stay held | The person sees and understands them, but nobody can release them yet. Needed before any live beta. |
| Conversations stay in the browser after signing out, and are not encrypted | Someone who uses the same browser profile can read them with developer tools. The page says so. |
| Conversations do not move to another browser | They exist only where they were written. Deleting the account does not reach other browsers. |
| A page that closes exactly during a start | The run can finish without a visible answer. Its credits show in the list. |
| Answers that were complete before a stop are charged on the server | Accepted by Rayyan. The demo charges nothing for a stopped run. |
| An approval in the last moment of the total time | The person can be told yes, and the run then ends without the action. |
| A run does not survive a crash of the server | It ends as failed, and its credits can stay held. |
| A lost answer to a deletion | The page cannot tell whether the account still exists. It keeps the data and says so. |
| A tab that does not answer during a deletion | The page says that not everything is deleted yet, and finishes on the next visit. |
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
- **Independent review:** ChatGPT reviewed the Phase 2 pull requests. Its review of this packet is pending.

## Recommended next steps

1. Rayyan decides about G2 and the merge of this pull request.
2. Separately, and only if wanted: a test of a Phase 2 build on the Windows 11 laptop, and whether anyone may receive the demo.
3. Before any live beta: a route that settles held credits. Before any hosting: QA-06.

Phase 3 does not start without Rayyan's explicit approval.
