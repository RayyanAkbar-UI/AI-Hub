# Phase review: G4

- **Phase:** P4, several models in one task, suggested models, answer checks, custom instructions, temporary chat, saved workflows, download of a conversation and the Chrome extension. Checked on 2026-12-26 by P4-05, a thread that wrote none of the Phase 4 product code.
- **Checked commits:** first `72daa83e470d885fe39ed18b9a987a37f9fb0697`, then `dde581574397b27ae042fed2085e91c0bcbad78e`, which adds only the fix of QA-G4-02 (PR 51). The pull request of this document adds tests, records and this review. It changes no product code.
- **Approved baseline:** `8d0e71b1b9f14497a744bd5c2d49fccbb1d2119b` (Phase 3)
- **Founder approval for this phase:** given on 2026-12-25 in the project chat, for simulated mode on one computer only
- **Gate recommendation:** **CONDITIONAL**. What was built passes every criterion that could be tested here. A few parts that the plan marks for G4 were not built, see the next section. Excluded are also the environments in the last row of the criteria and any use beyond simulated mode on one computer.
- **Founder decision:** **conditional pass**, by Rayyan on 2026-12-26, for simulated use on one computer only, with the limits below. See [the end of this document](#founder-decision).

## Tasks

| Task | Status | Pull requests | Merge commits |
| --- | --- | --- | --- |
| P4-00 contract 2.7.0 and design record | Accepted | 40 | `3374825` |
| P4-01 suggested models, answer checks, instructions, temporary runs | Accepted | 41, 44 | `0ebd731`, `4f477b5` |
| P4-02 Chrome extension, contract 2.8.0 | Accepted | 42 | `a4351d8` |
| P4-03 saved workflows | Accepted | 45 | `3e8a236` |
| P4-04 screens for all of it | Accepted | 46, 48, 49 | `ef978b2`, `c7ea3d6`, `72daa83` |
| Browser tests in two parts, end of the Windows app, texts of QA-G4-02 | Merged | 43, 47, 51 | `3b6fff6`, `991174b`, `dde5815` |
| P4-05 this check | Accepted | 50 | `77d121b` |

From the baseline to `72daa83`, 211 files changed. The pull requests describe the implementation.

## Planned for G4 and not built

`docs/02-FEATURE-CAPABILITY-MATRIX.md` and the requirements R09 to R11 mark these for G4. Rayyan decides whether each is moved, dropped or built before Phase 5.

| Not built | What it means for a person |
| --- | --- |
| Page summaries (matrix "Chrome extension, page summaries") | The extension hands over selected text and nothing else. It cannot read or summarize a whole page. A useful summary needs a real model, which is not approved. |
| Custom assistants (matrix "Smart routing, quality assurance, custom assistants") | A person can save up to 20 custom instructions and choose one for a task. There is no assistant with a name, files and a model of its own. |
| The extension with the demo and the Windows app (ADR-019) | It works only with the page of the local server. The other two have no address that an extension could send to. |
| The cost of each model after the end of a task (R09 "per-model costs") | Before the start, the page shows the cost of each model. After the end, it shows the total of the task only. The page already receives the cost of each answer, so it could show it right after the task. To keep it after a reload, a stored message needs one more optional field. Recommendation: a small task of its own at the start of the next phase. |

## Criteria

"Page" is the production build in Chromium on Linux, delivered by the real server with a real PostgreSQL 16.

| Criterion | Evidence | Result |
| --- | --- | --- |
| G4-1 Everything at one commit | Commands below | PASS |
| G4-2 R09: comparison and council | Each answer of each kind of task fails in turn, in four ways. This is about how they behave, not about all of R09, see the section above. The others stay, nothing runs twice, and the failure is shown. If the usage of one answer is unknown, the task ends as failed and its credits stay held, as ADR-013 and ADR-020 decide. New in `tests/integration/phase4.test.ts`. | PASS |
| G4-3 R10: suggested models | A second program calculates the rule for every combination of preference, ability, price and answer length that the test builds, and always agrees. No other tier is taken silently. | PASS |
| G4-4 Check by a second model | It costs what the estimate says, its failure leaves the answer untouched, and the page says that it is no proof. | PASS |
| G4-5 Bounded cost | The page, the ledger and the prices agree. Three workflows at once with too few credits, and a balance that falls between the plan and the start or during a run: never more is used than was accepted. New in `tests/integration/workflows.test.ts`. | PASS |
| G4-6 R11: workflows | More than 3,000 changes by hand to two stored runs were refused. The test lists the changes that are allowed, for example names, times and what a step that has not begun will ask. This finds a damaged or changed run. It does not stop somebody who controls the browser. Stop, failure, reload, crash and a second tab are covered by the suites of P4-03 and P4-04. | PASS |
| G4-7 Results of earlier steps stay data | 5,000 random prompts, read by an independent reader. No text closes its own marks, and every cut is named. | PASS |
| G4-8 Extension | Its rights are exactly those of ADR-021. Ten hostile pages with hidden text, password fields, frames and replaced functions: nothing that the person did not select was read, and nothing is stored. | PASS in Chromium on Linux |
| G4-9 Custom instructions | Used only when chosen, shown with the answer, gone after withdrawal. The simulated models do not follow them, and the page says so. | PASS |
| G4-10 New consent texts | 25 rounds of seven requests at once: two tabs agree to the new text, one withdraws, others store, and another request begins in each round. Both outcomes were seen, not every possible order. The decision that came too late was refused each time, and a new text deleted nothing. | PASS |
| G4-11 Temporary chat | Five kinds of task, each completed, stopped, and with its last model call refused, broken or invalid, with the expected end for each. The question was in no table at any of these moments, and the answer was gone after the page asked for its deletion. The deletion by time and at the start of the server is covered by `apps/api/test/temporary.test.ts`, with a limit of 2 seconds instead of 9 minutes. Planted words were also searched in the log, the browser and the files of its profile. | PASS |
| G4-12 Download of a conversation | 3,000 files with hostile text, read by an independent Markdown reader. No text becomes a heading, link, picture or HTML of the file. | PASS |
| G4-13 Deletion and full export | Both cover all new data. After the deletion of an account during a temporary task, nothing comes back. One case of the Windows app is different, see the first known limit. | PASS after the fix of QA-G4-02, with that limit |
| G4-14 Upgrade from Phase 3 | 363 rows from a real Phase 3 server are unchanged, credits are equal, a second run changes nothing, and the old server refuses the newer database. Demo and server page keep conversations, draft, theme and sign-in. | PASS |
| G4-15 No outbound request, nothing in the log | System calls of the server during 11 kinds of task: connections to 127.0.0.1 and one local socket only. The page talks to its own address only. No planted word is in the log. | PASS on Linux |
| G4-16 Simulation visible, texts true | The label is on all screens in every layout. No raw text key. Texts about cost, storage, consent and deletion were compared with the behavior. | PASS after the fix of QA-G4-02 |
| G4-17 Layout and keyboard | 640 layouts: 32 screens, 5 widths, 2 languages, 2 themes. 64 more at real 200% zoom. 256 axe runs without a violation. The whole path by keyboard in both languages, 223 stops each. | PASS |
| G4-18 Phases 1 to 3 | All their tests pass. The Windows app passes on GitHub's Windows Server. | PASS |
| G4-19 The Windows app ends (QA-G4-01) | 34 rounds on GitHub's Windows Server with the hidden helper window closed at the bad moment: 11 while a task ran, 10 with blocked storage, 13 with a deletion waiting. The program ended every time, at most after 3.3 seconds. **That it ends does not mean that everything was stored or deleted.** Text that was not stored was lost. A deletion that was still waiting did not happen, and one that was only late did. ADR-011 describes both. | PASS on Windows Server for the end of the program |
| G4-20 This packet | Follows `templates/PHASE-REVIEW.md` and the handoff list for the end of a phase | PASS |
| Environments that were not available or not approved: Windows 11 with a build of Phase 2 to 4, Chrome on Windows, Firefox, Safari, phones, real screen reader, real Ollama, any real AI provider, Microsoft Office, independent Indonesian proofread | None available or approved | NOT RUN |

**Who saw which evidence?**

- *Runs on GitHub:* lint, types, builds, licenses, secrets, audit, all unit, integration and browser tests, and the installed Windows app. The [run of the 34 rounds](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51917359968) is there too. Its test was temporary and is no longer in the branch.
- *Only by this check, not repeated by anyone else:* the upgrade (G4-14), system calls and planted words (G4-11, G4-15), hostile exports and pages beyond the existing tests (G4-8, G4-12), layouts, zoom and keyboard walk beyond the browser tests (G4-17), planted faults, and the slowed computer. Output, screenshots and scripts are in the project's private folder, where Rayyan can open them.

**Do the new tests notice faults?** Thirteen faults were planted in the product code, one at a time, for example another tier taken silently, or the text of a temporary answer kept. The tests noticed twelve. The thirteenth, a comparison that ends as failed because one answer failed, showed a gap in the new test itself. After one more check in it, the fault is noticed as well.

**Does a failing part stop a merge?** The browser tests run in two parts since PR 43. A test that fails on purpose was pushed to this pull request once. [Its part failed](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51917359991), and so did the required check `browser`. The test is removed.

Screenshots: [a suggested model with an answer check, English](g4/g4-suggested-model-en.webp), [a finished workflow, Bahasa Indonesia](g4/g4-workflow-run-id.webp) and [the extension, Bahasa Indonesia](g4/g4-extension-id.webp). The first two are cut from the full page. The long names in the second one are there on purpose.

## Commands and results

Clean clone, Linux, Node 26.15.1, pnpm 12.30.1, PostgreSQL 16.

| Command | `72daa83` | `dde5815` with the first version of this pull request |
| --- | --- | --- |
| `pnpm check:env`, `lint`, `typecheck`, `check:config`, `build`, `build:server`, build of the extension, `check:licenses`, `scan:secrets` | exit 0 | exit 0 |
| `pnpm audit --audit-level high`, gitleaks | exit 0 | exit 0 |
| `pnpm test` | 3,596 of 3,596 passed in 80 files | 3,654 of 3,654 passed in 82 files |
| `pnpm test:e2e` | 483 of 483 passed | 489 of 489 passed |
| GitHub, CI and Windows app | passed ([CI](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51916805350), [Windows app](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51916805340)) | see the checks of [pull request 50](https://github.com/RayyanAkbar-UI/AI-Hub/pull/50/checks) |

The second run was made at `6b30e06`, this pull request on top of `dde5815`. After it came this review, and after the first review by ChatGPT stricter checks in `phase4.test.ts` and `ledger-audit.ts`: the exact end of every temporary task, and a test that the audit of the events notices a gap or a wrong end. With them, `pnpm test` passed 3,655 of 3,655 here.

**On a slowed computer**, everything on one processor core, at `72daa83`: `pnpm test` passed completely, 3,596 of 3,596 in 9 minutes. `pnpm test:e2e` with two workers passed completely as well, 483 of 483 in 28 minutes. No retry was used.

## Findings

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| QA-G4-01 | Medium | Once, the process of the Windows app stayed after its window had closed. The cause was a hidden helper window that closes at the same moment. | Fixed in PR 47. Checked here, see G4-19. Rayyan decides whether it is closed. |
| QA-G4-02 | Low | The questions before the deletion of a workflow and of a run promised more than happens. The input and the texts of the steps stay in the conversation until that is deleted. | Fixed in PR 51. Checked here on the page in both languages, in both orders of deletion and for a run without a conversation. |

No fault of higher severity was found in the product.

## Known limits

| Limit | Effect |
| --- | --- |
| A deletion in the Windows app that is not finished when the program has to end by itself, because a tool closed its hidden helper window | **The data stays on the computer, and no message says so.** The person sees it at the next start and can delete it again. Accepted with ADR-011. To be tested on a real Windows 11 computer before any distribution. |
| Every answer is a prepared sample | No model reads a question, an instruction, an earlier step or an answer that it checks. The page says so. |
| The tiers and prices of the four models are invented | A suggestion shows how the rule works, not which real model is good or cheap. |
| A check by a second model can be wrong | It is no proof, and the page says so. |
| A workflow runs only while its page is open, by hand, in one browser | Closing the page pauses it. It goes on when the person opens the page again. It cannot be planned for a time. |
| The dry run of `packages/workflow` does not pass on the server's warning about a low balance | The page reads the balance itself, warns, and blocks the start if a single step costs more. Another program that uses the package has to do the same. |
| Two browsers of one person that use the same request ID at the same moment, once temporary and once normal | The normal question could be stored for a moment. It needs a page that was changed on purpose. Accepted by Rayyan for the simulated demo with PR 44, and to be closed before any real or hosted use. |
| The server deletes the text of a temporary answer, but PostgreSQL can keep deleted rows in its files until it cleans up | Somebody who can read the disk of this computer could find parts of them. No query can. |
| The estimate of a task leaves a record with a hash of the question and its cost until it expires | No text is in it. |
| Another program on this computer that takes the port of AI Hub gets the text that the extension sends | The extension cannot tell the difference (ADR-021). |
| A password that a page shows as plain text, in a field without the usual marks, is read if the person selects it | The popup shows the text before it is sent. |
| The extension cannot read PDF files, pages of Chrome or frames of another origin, has no icon of its own, and is not published | It is loaded by hand in developer mode. |
| Existing test accounts are not asked again after the changed text `local-server-4` | Accepted by Rayyan with PR 49. |
| An existing database needs `setup:database` once, for migration 0004 | The server does not start before it. |
| A text that is not yet stored when the Windows app closes is lost | Older data stays intact (ADR-011). |
| Still open from earlier phases: held credits cannot be released from the page, QA-06, no HTTPS, conversations are not encrypted in the browser | See the [G2](G2-REVIEW.md) and [G3](G3-REVIEW.md) reviews. Hosting needs its own decision and review. |

## Cost, sources and decisions

- **Cost:** Rp0. No provider was called and no paid service used. Claude plan usage is not measured here.
- **Decision records:** ADR-019 to ADR-022 are accepted. This pull request records the acceptance of the last part of ADR-020.
- **Contract:** 2.7.0 with P4-00, 2.8.0 with P4-02. No package from outside was added.
- **Private evidence:** complete output, screenshots and scripts are in the project's private folder.
- **Independent review:** ChatGPT reviewed the Phase 4 pull requests. Its [first review of this packet](https://github.com/RayyanAkbar-UI/AI-Hub/pull/50#issuecomment-8089806613), at `4b34363`, is a conditional pass without a new fault in the product. It asked for the limit of deletions in the Windows app, for more exact words about G4-6, G4-10 and G4-11, and for stricter tests. All of that is done here.

## Recommended next steps

1. Rayyan decides about G4, about each part that was not built, and about the merge of this pull request.
2. Separately, and only if wanted: test a Phase 4 build on the Windows 11 laptop, which is needed before any distribution, and the extension in Chrome there.
3. Before any real or hosted use: reserve a request ID together with its kind, a way to settle held credits, and QA-06.

Phase 5 does not start without Rayyan's explicit approval.

## Founder decision

Rayyan decided on 2026-12-26, on a decision card in the project:

- **G4: conditional pass**, "Accept with these limits", for simulated use on one computer only.
- **QA-G4-01 and QA-G4-02 are closed.**
- **The parts that were not built** have their place:

| Part | Place |
| --- | --- |
| The cost of each model after a task | First small task of Phase 5 (P5-00) |
| Page summaries, custom assistants | Wait for a real model, which is not approved |
| The extension with the demo and the Windows app | Later, without a date |

ChatGPT's [second review](https://github.com/RayyanAkbar-UI/AI-Hub/pull/50#issuecomment-8090255301), at `fcca200`, is a pass. Pull request 50 was merged on the same day as `77d121b5cd928fb03f8682b8e80e49cbe43efab5`. Its last checks passed: 3,655 unit tests, 489 browser tests and the installed Windows app ([CI](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51929662361), [Windows app](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51929662363)).

The start of Phase 5 was a separate decision, on the same day.
