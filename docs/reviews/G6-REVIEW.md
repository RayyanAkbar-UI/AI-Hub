# Phase review: G6

- **Phase:** P6, preparation for a later test: spending limits, access and administration, privacy, prices and switched-off connections of real providers, the updated Windows app. Checked on 2026-12-27 and 28 by P6-05, a thread that wrote none of the Phase 6 product code.
- **Checked commits:** `82886f89850053cd43469271e97027640662ea54` (server and providers), `a868c707844f81d3ef68110e2c9d540f76cacfbd` (with the first screens), and the complete `2b49dbf6b8c48dd3ddba2f049285bc5bbaca3648`. The final commit of Phase 6, `cef01f0aaaf8f53848a48608fe53cabc8c7fdfe6`, has exactly the same content. The pull request of this document adds tests, records and this review. It changes no product code.
- **Approved baseline:** `f5bccf77cd124ecef268226abcec7f87879c107b` (Phase 5 with its corrections)
- **Founder approval for this phase:** given on 2026-12-27 in the project, at Rp0 and for simulated AI only
- **Gate recommendation:** **CONDITIONAL**. What was built passes every criterion that could be tested here. No finding of medium weight or above is open in the software. One failure of a Windows test is **not explained**, and this blocks every distribution of the app. Excluded are the environments in the last row of the criteria and any use beyond simulated mode on one computer.
- **Founder decision:** **CONDITIONAL PASS**, by Rayyan on 2026-12-28, "Accept with these limits", for simulated use on one computer. QA-G6-06 and QA-G6-08 are corrected in the change after this gate. QA-P6-04B-01 stays open and blocks every distribution. The decision does **not** start Phase 7 and does not approve real AI, keys, spending, hosting, contact with testers or giving the app to anyone. Each needs its own decision.

## Tasks

| Task | Status | Pull requests | Merge commits |
| --- | --- | --- | --- |
| P6-00 contract 2.10.0, ADR-026 | Accepted | 64 | `4851d37` |
| P6-01 limits, access, administration, privacy | Accepted | 66, 67 | `77caef5`, `82886f8` |
| P6-02 prices, terms, adapters that stay off | Accepted | 65, 68 | `b83341a`, `72304a0` |
| P6-03 plans for a later test | Drafts written, private, not accepted yet | none | none |
| P6-04 screens and installer, contract 2.11.0 | Merged | 69, 70, 71 | `415415b`, `a868c70`, `cef01f0` |
| P6-05 this check | Accepted | 72 | `5f291e6` |

## Criteria

"Page" is the production build in Chromium on Linux, delivered by the real server with a real PostgreSQL 16.

| Criterion | Evidence | Result |
| --- | --- | --- |
| G6-1 Everything at one commit | Commands below | PASS, see QA-G6-06 for the one failure |
| G6-2 Hard limits | Random mixtures of starts, pauses, stops, settlements and ended accesses. A trigger in the database recorded the highest amounts at the moment they were stored. No limit was passed, and nobody had more than three unfinished tasks. No address raises a limit. | PASS |
| G6-3 Emergency stop | Each run of the test makes 180 stops during starts, ends of an access and deletions of accounts. Every stop has to answer with success at the first try, and no task may be left. It passed twice at `a868c70` (360 stops), again at `2b49dbf`, and in every run on GitHub. | PASS |
| G6-4 A crash or a lost database | 15 kills of the server and 6 of the database at different moments, and 25 times all connections cut at once. The records added up each time. | PASS, with QA-G6-06 |
| G6-5 Reconciliation | Planted damage was found, also when it cancels itself out in the totals. New tasks stayed paused. | PASS |
| G6-6 Roles and access | 44 of the 47 addresses, tried signed out, with an invented session, after an access was ended or deleted, as another tester and as an administrator. The other three are redeeming an invite, signing in and signing out, which work without a session and have tests of their own. After an access has expired, exactly the listed addresses for reading, exporting, stopping and deleting work. Deleting the whole account was not tried across people, because that address takes no ID. The things of the other person exist and open for that person, also a file that a task created. Nothing of another person was shown or changed. | PASS |
| G6-7 Invites | An invite used and cancelled at the same moment leaves no working access. The number of an invite is the same beside its code, in the list, in the name of the button and in the question. | PASS |
| G6-8 Privacy | No question of ten kinds of task is in a log or in the statistics. After a deletion only what the app names stays. Access ends on day 30, the content is deleted on day 60, statistics after 60 days, and groups of fewer than three are not shown. | PASS |
| G6-9 Consent texts | The texts for statistics and feedback were compared with the behavior of the server, in both languages. | PASS |
| G6-10 Providers stay off | 12 odd settings are refused, each for its own reason, on a server that starts without them. No request reaches a live mode, and no price record is complete, so every model is refused. | PASS |
| G6-11 Prices | Read a second time on official pages and calculated a second time with own code. The fees of OpenRouter could not be read again and are marked so. | PASS, except these fees |
| G6-12 List of providers | The reasons on the settings page say the same as the [register](../../packages/providers/docs/PRICES-AND-TERMS.md), in both languages. Nothing there can be switched on. | PASS |
| G6-13 The page cannot connect outside | The ways of the browser to connect were tried from the page. | PASS. One private hardening point, low |
| G6-14 Language and theme | A change keeps a started feedback. Nothing of the administrator's page stays for the next person. | PASS |
| G6-15 Keyboard and small windows | The new pages in 320 x 256 and 320 x 568, and a paused task in six small windows, both languages. No control in focus is hidden. | PASS |
| G6-16 Layout in narrow windows | Ten pages in seven widths from 320 to 1280 pixels, both languages. Nine have no broken word. | **Not complete:** QA-G6-08 |
| G6-17 Windows app 0.2.0 | On GitHub's Windows Server: install, reinstall, deletion of the data, and update from the app of Phase 1. All 20 tests passed at this commit. | PASS there, **with the open condition QA-P6-04B-01** |
| G6-18 Phases 1 to 5 | All their tests pass. QA-G5-04 and QA-G5-05 are corrected. | PASS |
| Environments that were not available or not approved: Windows 11 and other real Windows computers with this build, macOS, Edge, Firefox, Safari, phones, a real screen reader, any real AI provider, any key or payment, any hosting, any tester, legal review, independent Indonesian proofread | None available, approved or done | NOT RUN |

The hard stops of `docs/11-QA-AND-RELEASE-GATES.md` for G6: no secret is exposed, and a way to stop everything exists. **Costs and commercial rights of the real providers are not cleared.** That is a hard stop for real AI, and the reason why every model stays off.

**What only this check saw:** the second reading of prices, the comparison of texts, the measurements of broken words and the reading of the Windows logs. GitHub runs all tests, also the new ones.

Screenshots: [the list of providers, Bahasa Indonesia](g6/g6-providers-id.webp) and [invites with their numbers, English](g6/g6-invites-en.webp). They are cut from the full page.

## The Windows failure that nobody could explain at this gate (QA-P6-04B-01)

On `7d1b885` the test "removes the data too when the person chooses that" failed [once](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/52144602939). The app was removed with its data, installed again and started. WebView2 answered, but the test found no page within 15 seconds.

This check read the logs of all 218 runs of the Windows workflow that were not cancelled. The test passed 209 times and failed this one time. The same error did not appear in any other test. The code that opens the window gave no cause. The log cannot tell whether the window was empty or only the test did not get the page. A diagnosis was added that can tell it the next time. The test passed again at `cef01f0`, after this count.

**So at this gate, it is neither fixed nor shown to be a fault of the test.** Before any distribution, installing, reinstalling, deleting and updating has to be repeated on real Windows computers.

**After the gate, on 2026-12-28,** the same error came twice more: in the first test of the [run after the merge of this review](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/52214114008/attempts/1), and in "updates while the old app is open" in the [first run of the change after it](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/52214858786). So it does not depend on a deletion or a reinstall.

- **What the diagnosis shows, both times:** WebView2 listed the page of the app with its right address. The window was visible and answered, and its title was the one of the loaded page. So the page was there, and the connection of the test did not get it.
- **What is not shown:** that its content was on the screen, because the title already stands in the HTML file. The failure on `7d1b885` had no diagnosis.
- **What changed:** the test had connected as soon as WebView2 answered, which can be before the window opens its page. It now connects after WebView2 lists the page. Nothing is tried twice. If a page is still missed, the log says which heading its document has. **The early connection is the likely cause, and this is watched, not proven:** 2,326 early connections to Chromium on Linux all got their page, and only more than 200 runs without this failure would say much.
- **The condition stays:** repeat it on real Windows computers before any distribution. No test here looks at the pixels of the window, so a person has to.

## Findings

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| QA-G6-01 | Low | A sign-in at the moment of a deletion was answered with a server error. | Fixed in PR 70, checked here |
| QA-G6-02 | Medium | One broken database connection ended the whole server. | Fixed in PR 70, checked here |
| QA-G6-03 | Low, accessibility | A pause hid the focused control in narrow windows of 420 pixels height and more. | Fixed in PR 71, checked here |
| QA-G6-04 | Low | The end of an access could fail if the administrator paused at the same moment. | Fixed in PR 71 (migration 0008), checked here |
| QA-G6-05 | Medium with several testers | The list of invites did not show whose access a row is. | Fixed in PR 71 with a short number, checked here |
| QA-G6-06 | Low, before hosting | If the database is away for longer than about 0.6 seconds when a task ends, the task stays open and holds its credits until its person stops it or the server starts again. No credits are lost. | Open at this gate. Corrected in the first change after it: the server keeps the end of the task and stores it as soon as the database answers, with a test |
| QA-G6-08 | Low, readability | Under about 480 pixels the administrator page breaks the amounts letter by letter, mostly in Bahasa Indonesia. At 320 pixels also the buttons of the invites. | Open at this gate. Corrected in the first change after it, with a test for broken words in both languages |
| QA-P6-04B-01 | Not known | The Windows failure above. | **Open.** Blocks distribution |

## Conditions

| Before | What has to happen |
| --- | --- |
| Any distribution of the Windows app | The repeated tests on real Windows computers, see above |
| Any tester | Consent texts reviewed by a qualified person and proofread. The list that connects invite numbers with people kept confidential and deleted in time. Its rules exist in the private plans and were judged as enough. Two invites could by chance show the same short number, so the rules say to replace such an invite. |
| Any hosting | A security review of its own. Password reset and a second administrator. The server answers only on its own computer today. |
| Any real AI | A separate approval with an amount and an end. Tax, fees and terms cleared. The work listed in [LIVE-ADAPTERS.md](../../packages/providers/docs/LIVE-ADAPTERS.md). |

## Known limits

| Limit | Effect |
| --- | --- |
| There is one administrator and no password reset | Acceptable while everything is simulated and on one computer. If the password is lost, nobody can use the administrator page. The server program can still be ended by hand. |
| An administrator can see when tasks run | In a small group this can hint at one person. The page and ADR-026 say so. |
| The adapters have only read invented answers | They follow the documentation. That they work with a provider is not shown. |
| Costs count bytes instead of tokens | Too much is reserved, most of all for research. Safe, but it needs a better count before real use. |
| Prices and terms expire 30 days after they were read | They have to be read again before any use. |
| An existing database needs `setup:database` once, for migrations 0006 to 0008 | The server does not start before it. |
| Still open from earlier phases | See the [G2](G2-REVIEW.md), [G3](G3-REVIEW.md), [G4](G4-REVIEW.md) and [G5](G5-REVIEW.md) reviews. |

## New tests

| File | What it does |
| --- | --- |
| `tests/integration/phase6-limits.test.ts` | Limits, emergency stop, reconciliation, kills of the server and the database |
| `tests/integration/phase6-access.test.ts` | All addresses for every kind of person and access |
| `tests/integration/phase6-privacy.test.ts` | What is stored, logged, counted and deleted |
| `tests/integration/phase6-providers.test.ts` | Providers stay off, costs calculated a second time |
| `apps/web-demo/e2e-server/phase6-closing.spec.ts` | The sign-out text, and focus in small windows |
| `apps/web-demo/e2e-server/phase6-screens.spec.ts` | Feedback, account, settings and the administrator page in both languages |

Two helpers of the tests changed: `real-server.ts` and `cluster.ts` now share one way to find a free port, because two servers could get the same one.

## Commands and results

Linux, Node 26.15.1, pnpm 12.30.1, PostgreSQL 16. No retry was used.

| Command | `2b49dbf` with the tests of this pull request |
| --- | --- |
| `pnpm check:env`, `typecheck`, `check:config`, `build`, `check:licenses`, `scan:secrets`, `audit --audit-level high` | exit 0 |
| `pnpm lint` | exit 0, after a type in one of the new tests was corrected |
| `pnpm test` | 5,582 of 5,583 passed in 129 files |
| `pnpm test:e2e`, in four parts | 725 of 725 passed |
| GitHub at `2b49dbf` | passed ([CI](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/52146180060), [Windows app](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/52146180155)) |
| GitHub at `cef01f0` | passed ([CI](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/52203697199), [Windows app](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/52203697124), 20 of 20) |
| GitHub at `5f291e6`, the merge of this review | not at the first try. The [Windows app](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/52214114008) passed in the second run, the first one had QA-P6-04B-01. [CI](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/52214114039) did not pass: one part of the browser tests first reached its time limit, and in the second run 361 of 362 passed. That test measured the contrast of a button while its color was still changing. The change after this gate corrects the test and the time limit |

The one failure was in a new test of this check. It expected that no task stays open after the connections were cut, which led to QA-G6-06. The test now accepts only a task that the log of the server names, and requires that its person can stop it. A second test does this on purpose. The changed file then passed 15 of 15. One more change lets the second test also accept a server that ends the task by itself, and its group passed 3 of 3. The complete run was not repeated here.

On GitHub, the first run of this pull request had one more failure in the same file. No limit was passed, but on a slower computer the random mixture had not filled the period, so the test refused to count as a proof. It now reaches both limits on purpose, with and without load. A test of invites that depended on speed in the same way was corrected too.

## Cost, sources and decisions

- **Cost:** Rp0. No provider was called and no paid service used. Claude plan usage is not measured here.
- **Decision records:** ADR-026 is accepted. Contract 2.11.0.
- **Independent review:** ChatGPT reviewed the pull requests of Phase 6. Its [first review of this packet](https://github.com/RayyanAkbar-UI/AI-Hub/pull/72#issuecomment-8136883308), at `807c7b0`, is a conditional pass for simulated use only. It found no fault in the product, and three places where this review claimed more than the tests showed: the number of stops, the addresses that were tried, and the settings that were refused on a server that would not have started anyway. All three are corrected here, two of them with stronger tests. It does not count the private plans of P6-03 as checked, and neither does this review count them as accepted.

## Recommended next steps

1. Rayyan decides about G6 and about the merge of this pull request.
2. The first change after G6 corrects QA-G6-06 and QA-G6-08.
3. A next step, if Rayyan wants one: a few people, one after the other, on one prepared computer with simulated AI. It needs its own yes and the conditions above.

Phase 7 does not start without Rayyan's explicit approval.
