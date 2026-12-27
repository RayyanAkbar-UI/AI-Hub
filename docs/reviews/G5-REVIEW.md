# Phase review: G5

- **Phase:** P5, research with sources, a controlled browser, media tasks, voice, planned workflows and the cost of each model. Checked on 2026-12-26 and 2026-12-27 by P5-04, a thread that wrote none of the Phase 5 product code.
- **Checked commits:** first `d782a84bf64f64b0aa01da8c1cedd442131a5c45`, everything except the screens for media, voice, research and the browser. Then `6e1fe538d8a7943ddf9f6b1810bc8d68d415c614` with those screens and the corrections of QA-G5-01 to QA-G5-03. The pull request of this document adds tests, records and this review. It changes no product code.
- **Approved baseline:** `77d121b5cd928fb03f8682b8e80e49cbe43efab5` (Phase 4)
- **Founder approval for this phase:** given on 2026-12-26 in the project, for simulated AI on one computer only
- **Gate recommendation:** **CONDITIONAL**. What was built passes every criterion that could be tested here, and no finding of medium weight or above is open. Two low findings are open. Some parts that the plan marks for G5 were not built, see below. Excluded are also the environments in the last row of the criteria, real websites, and any use beyond simulated mode on one computer.
- **Founder decision:** **CONDITIONAL PASS**, by Rayyan on 2026-12-27, "Accept with these limits", for simulated use on one computer only. It closes QA-G5-01, QA-G5-02 and QA-G5-03. QA-G5-04 and QA-G5-05 are corrected in the change after this gate. It does not start Phase 6.

## Tasks

| Task | Status | Pull requests | Merge commits |
| --- | --- | --- | --- |
| P5-00 contract 2.9.0, design record, cost of each model | Accepted | 52 | `20084bf` |
| P5-01 research on practice pages, controlled browser, pause | Accepted | 54, 55 | `a51c49d`, `10cd6ad` |
| P5-02 voice, schedules, media tasks | Accepted | 53, 56 | `2b2f833`, `17f5c72` |
| P5-03 screens for all of it | Accepted | 57, 58, 60, 61 | `d782a84`, `ce87c29`, `cf91f23`, `6e1fe53` |
| Corrections of QA-G5-01 and QA-G5-02 | Merged | 59 | `6d8be0a` |
| P5-04 this check | Accepted | 62 | `c039b70` |

From the baseline to `6e1fe53`, 237 files changed. The pull requests describe the implementation.

## Planned for G5 and not built

`docs/02-FEATURE-CAPABILITY-MATRIX.md` and the requirements R12 to R15 mark these for G5. Rayyan decides about each one.

| Not built | What it means for a person |
| --- | --- |
| Editing and enlarging images (matrix "Image generation/edit/upscale") | A task makes one to four new simulated images. An existing one cannot be changed. |
| Making and editing videos (matrix "Video generation/edit") | A video task copies one prepared video of 6 seconds. The page says so before the start. |
| Speech by an AI model, and a spoken conversation (matrix "Voice, STT/TTS") | Reading aloud and speech input use only what the browser offers on this computer. If it offers nothing, the page says why. |
| Research and browser use on real websites | Both work only with practice pages inside AI Hub. This was the approved scope. Real websites need a security review of their own first (ADR-023, ADR-024). |
| Schedules that run with the page closed, and notifications outside the page (matrix "Scheduled automations/notifications") | A planned time asks on the open page and never starts by itself. A time that comes while AI Hub is closed is listed as missed. |

## Criteria

"Page" is the production build in Chromium on Linux, delivered by the real server with a real PostgreSQL 16. "Browser" is the real controlled browser, not a stand-in.

| Criterion | Evidence | Result |
| --- | --- | --- |
| G5-1 Everything at one commit | Commands below | PASS |
| G5-2 R12: sources are true | A claim appears only with a passage that is in a page that was read. Invented passages, addresses and page texts from a hostile model are refused. The report also lists the pages that were not used, not opened or not readable, with the reason. | PASS |
| G5-3 R12, R13: limits | Steps, sources, size, redirects and time end the task in a way that the page shows. | PASS |
| G5-4 R13: the browser is alone | Two locks of the network, each tried without the other. System calls of the server during research and browser tasks: only its own database and the browser. Hostile pages with frames, downloads, popups, WebRTC and scripts reached nothing. After a task that completed, failed or was stopped, and after a normal end of the server, no browser and no profile is left. After a server that was killed, no browser is left, but its temporary profile can stay (ADR-024). | PASS on Linux |
| G5-5 R13: nothing is sent without a yes | The question names the address and every value, also one that the page hides. A page that changes after the question is not sent. A yes that is late, sent twice or lost on its way sends the form at most once. | PASS |
| G5-6 R13: sensitive actions are refused | Sign-in, passwords, uploads, payments and deletions are refused, also with an approval. About 60 hostile forms and more than 150 names of buttons were tried. | PASS after the fix of QA-G5-01, with the limits of ADR-024 |
| G5-7 Pause, stop and time limits | In the page and for real: an approval without an answer ended after 2 minutes and nothing was sent. A pause ended after 10 minutes and the credits came back. Stop works in every state. | PASS |
| G5-8 A crash in every state | The server was killed while a task ran, was paused, waited for a yes, had just got it, and while it stored media files. The page never says that something was sent that was not. Files are stored all together or not at all. | PASS |
| G5-9 Reload, lost answers, two tabs | Reload in every state, lost answers to start, pause, going on and decision: one task, one form, one charge. A deletion in one tab ends the paused or waiting task of the other. | PASS, with the limit that a second tab does not show a running task of the first |
| G5-10 R14: media tasks | Images, sounds and the video are whole, as long as the page says, and labeled as simulated in the page and in the images. A stopped task leaves no file and costs nothing. | PASS. Sounds were measured, not heard. |
| G5-11 R14: voice stays here | The code refuses every recognition that could send sound away. Spoken words are in no log, not on the server and not in the storage of the tab. The language package is asked for only after a click. No test downloads it. | PASS with a stand-in for the speech of the browser |
| G5-12 R15: planned times | 6,000 planned times agree with a second program and its own time zone data, also when clocks change. Six tabs with different clocks start a time once at most. Nothing starts without a yes. The question comes back after a reload of up to 30 seconds and is missed after 31, after a crash of the tab, or if the clock was set back. | PASS |
| G5-13 Cost | It stands beside every start, and the ledger charges exactly that. A second program recalculates the ledger after crashes and deletions. A task that ended by a crash keeps its credits held, and the page says why. | PASS |
| G5-14 Upgrade from Phase 4 | Rows of a real Phase 4 server are unchanged after migration 0005. A second run changes nothing. | PASS |
| G5-15 Simulation visible, texts true | The label is on every new screen and on every file. No raw text key. Texts about cost, sending, pause and storage were compared with the behavior. | PASS, except QA-G5-04 |
| G5-16 Layout | 280 layouts: 14 new screens or states, 5 widths from 320 to 1440 pixels, 2 languages, 2 themes. 112 axe runs without a violation. No clipping, no sideways scrolling. | PASS |
| G5-17 Keyboard and 200% zoom | Every control of the same 14 screens can be reached and seen at the size of 200% zoom, in both languages. A form was sent with the keyboard alone. At the size of 400% zoom, a focused control can be hidden while a task is paused (QA-G5-05). | PASS at 200%. **Not complete at 400%** |
| G5-18 Phases 1 to 4 | All their tests pass. The Windows app passes on GitHub's Windows Server. | PASS |
| Environments that were not available or not approved: the controlled browser on Windows, macOS and with Edge, a real microphone and real voices, sounds by ear, Windows 11 with a build of Phase 5, Firefox, Safari, phones, a real screen reader, any real AI provider, any real website, a slowed computer in this phase, independent Indonesian proofread | None available, approved or done | NOT RUN |

The hard stops of `docs/11-QA-AND-RELEASE-GATES.md` for G5 were not met: no external action without approval, no fake source, no job without a limit, no media labeled as live.

**Who saw which evidence?**

- *Runs on GitHub:* lint, types, builds, licenses, secrets, audit, all unit, integration and browser tests including the new ones of this check, and the installed Windows app.
- *Only by this check, not repeated by anyone else:* the upgrade (G5-14), system calls (G5-4), the hostile forms and names beyond the existing tests (G5-6), the two limits that ran out for real (G5-7), the comparison of planned times (G5-12), and the layouts, zoom and keyboard walks (G5-16, G5-17). Output, screenshots and scripts are in the project's private folder, where Rayyan can open them.

**Do the tests notice faults?** Faults were planted in the product code, one at a time. In the first part there were 18, and three were missed. Two of those guards have a second one behind them. For the third, a pause that is ended too late, PR 59 added a test, which notices it. In the second part there were eight in the new screens and the browser, and two were missed. One guard has no effect that a person could reach. The other showed a real gap: no test looked at the address in the question before a form is sent. `phase5-flow.spec.ts` checks it now and notices the fault.

Screenshots: [the question before a form is sent, Bahasa Indonesia](g5/g5-approval-id.webp), [a research report, English](g5/g5-research-en.webp) and [simulated images, Bahasa Indonesia](g5/g5-images-id.webp). They are cut from the full page.

## New tests

| File | What it does |
| --- | --- |
| `tests/integration/phase5-server.test.ts` | The real server process: killed or ended in every state, answers sent twice, media stored or not |
| `tests/integration/phase5-browser.test.ts` | The browser against hostile pages |
| `tests/integration/phase5-rules.test.ts` | Claims and planned times against rules that were written a second time |
| `tests/e2e/phase5-schedules.spec.ts` | Planned times in the page, also by keyboard and in six tabs |
| `tests/e2e/phase5-flow.spec.ts` | From the built page through the real server to the browser, in both languages: keyboard, media, voice, crashes, lost answers, two tabs, deletion |

## Commands and results

Linux, Node 26.15.1, pnpm 12.30.1, PostgreSQL 16.

| Command | `d782a84` | `6e1fe53` with the tests of this pull request |
| --- | --- | --- |
| `pnpm check:env`, `lint`, `typecheck`, `check:config`, `build`, `check:licenses`, `scan:secrets` | exit 0 | exit 0 |
| `pnpm audit --audit-level high`, gitleaks | exit 0 | exit 0 |
| `pnpm test` | 4,317 of 4,317 passed | 4,678 of 4,678 passed in 112 files |
| `pnpm test:e2e` | 529 of 529 passed | 637 of 637 passed |
| GitHub, CI and Windows app at `6e1fe53` | | passed ([CI](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/52047185531), [Windows app](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/52047185536)) |

No retry was used. After the second run came this review and the check of the address in the question. Its two tests were run again, and GitHub runs everything on the final commit.

The upgrade (G5-14), the system calls (G5-4) and the comparison of planned times (G5-12) were made at `d782a84`. Between the two commits, no migration, no code for the network of the browser and no code for planned times was changed. The forms and names (G5-6), the time limits (G5-7) and everything about the new screens were checked at `6e1fe53`.

## Findings

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| QA-G5-01 | Medium | The name of a button could come from a picture or a style, so that a forbidden action was not recognized. The practice site has no such button. | Fixed in PR 59. Checked again here at `6e1fe53`. Closed by Rayyan with G5. |
| QA-G5-02 | Low | A form that arrived late was reported as failed. | Fixed in PR 59, checked here. Closed by Rayyan with G5. |
| QA-G5-03 | Low | The schedule page said "No time has come yet" while a time waited. | Fixed in PR 61, checked here in both languages. Closed by Rayyan with G5. |
| QA-G5-04 | Low | Before a sign-out, the Account page says that running tasks are still completed on the server. A paused task ends after 10 minutes instead, and one that waits for a yes goes no further than that and sends nothing. | Open at this gate. Corrected in the first change after it: the page says what happens to a paused task and to an action that waits for a yes, with a test in both languages. |
| QA-G5-05 | Low, accessibility | At the size of 400% zoom (320 x 256) while a task is paused, the status and the pause bar stay on top and take 180 pixels. A control that has the keyboard focus can lie fully under them. This breaks the rule that the focus must not be fully hidden (WCAG 2.2, 2.4.11). At 200% nothing is hidden. | Open at this gate. Corrected in the first change after it: in windows lower than 420 pixels both move with the page. A keyboard walk at 320 x 256 and 360 x 225 in both languages fails without the correction. |

Both open findings are to be corrected in the first change after G5, and before anybody else tests the app.

## Known limits

| Limit | Effect |
| --- | --- |
| Every page, plan, claim, image, sound and video is prepared or made by code | Nothing follows the request of the person. The page says so. |
| The rules for sensitive forms read words. They do not understand every page (ADR-024) | Enough for the practice site, **not for real websites**. |
| The browser runs as the same user as the server | An error in the browser itself is not contained by AI Hub. |
| A server that is ended by force can leave the profile of its browser in the folder for temporary files | It holds only practice pages. |
| A task that ends by a crash keeps its credits held | They cannot be released from the page. Known since G2. |
| While one tab carries a task, another tab does not show it live | It shows it after the first one is closed. |
| Speech input depends on the browser. Today it probably needs a language package, which the browser downloads from its maker after a question | Accepted by Rayyan. Not tried for real. |
| A clock that was set far ahead can silence a schedule until that date (ADR-025) | Deleting the schedule and making a new one helps. |
| A schedule lists the last 10 missed times only | Accepted by Rayyan with PR 53. |
| An existing database needs `setup:database` once, for migration 0005 | The server does not start before it. |
| Still open from earlier phases | See the [G2](G2-REVIEW.md), [G3](G3-REVIEW.md) and [G4](G4-REVIEW.md) reviews. |

## Cost, sources and decisions

- **Cost:** Rp0. No provider was called and no paid service used. Claude plan usage is not measured here.
- **Decision records:** ADR-023, ADR-024 and ADR-025 are accepted. This pull request removes one sentence of ADR-025 that the preview of PR 58 made untrue.
- **Contract:** 2.9.0. One package from outside became part of the local server, `playwright-core` 1.63.0, approved by Rayyan on 2026-12-26.
- **Independent review:** ChatGPT reviewed the pull requests of Phase 5. Its [first review of this packet](https://github.com/RayyanAkbar-UI/AI-Hub/pull/62#issuecomment-8112052172), at `e988ccf`, is a conditional pass without a new fault in the product. It asks for tests in both languages with the corrections of QA-G5-04 and QA-G5-05, and for the exact words about profiles that G5-4 has now.

## Recommended next steps

1. Rayyan decides about G5, about the parts that were not built, and about the merge of this pull request.
2. The first change after G5 corrects QA-G5-04 and QA-G5-05, with tests in both languages.
3. Before any real website: the security review and the stronger separation that ADR-023 and ADR-024 ask for.

Phase 6 does not start without Rayyan's explicit approval.
