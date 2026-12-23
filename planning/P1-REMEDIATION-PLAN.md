# Phase 1 remediation plan: QA-01 and QA-02

Status: proposed on 2026-12-23. Work starts only after Rayyan has authorized the G0 closure merge.

Both defects are Medium and open. They block G1 and any distribution until P1-R3 has verified the fixes.

## Order

| Task                            | Role          | Starts from                | Branch                 | Writes                                                                                                                                                                                                                                  |
| ------------------------------- | ------------- | -------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1-R1, fix QA-01                | UX            | G0 closure commit          | `p1-r1-license-link`   | `apps/web-demo/build/`, the QA-01 test in `tests/e2e/regression.spec.ts`                                                                                                                                                                |
| P1-R2, fix QA-02                | COORD with UX | G0 closure commit          | `p1-r2-tab-safe-state` | `packages/contracts/`, `packages/mock-client/`, `packages/i18n/` (new texts), `apps/web-demo/src/`, `docs/decisions/`, the push trigger in `ci.yml`, the QA-02 tests in `tests/e2e/`, tests of the old contract in `tests/integration/` |
| P1-R3, independent verification | QA            | `phase/p1` with both fixes | `p1-r3-verification`   | `tests/integration/`, `tests/e2e/`                                                                                                                                                                                                      |

- The coordinator creates `phase/p1` from the G0 closure commit on `main`. All pull requests target `phase/p1`.
- P1-R1 and P1-R2 run at the same time, which uses both allowed threads. P1-R1 merges first. P1-R2 then updates its branch.
- P1-R2 is one pull request, because a new contract version cannot compile without its service and interface.
- P1-01, P1-02 and P1-03 start after P1-R3 has passed.
- No new dependency is needed. Everything stays mock-only, with Rp0 of additional spending.
- Each pull request needs both CI checks, ChatGPT's final verdict on the exact commit, Rayyan's approval in GitHub, and Rayyan's merge instruction.

## P1-R1: the license link opens the app

**Cause.** The offline worker answers every page navigation with `index.html` (`offlineWorker` in `apps/web-demo/build/plugins.ts`).

**Change.** A navigation to a file in the worker's own file list gets that file. The comparison ignores the query and the fragment. The app's own address gets the app. Any other address below it is redirected to the app's address, because the app loads its files by relative path and would not start from a nested address.

| ID   | Acceptance criterion                                                                                                                                                                                | Test                              |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| R1-1 | With the worker active, the link shows the license text, in Bahasa Indonesia and in English                                                                                                         | Browser                           |
| R1-2 | The same works offline, both through the link and by opening the address directly                                                                                                                   | Browser                           |
| R1-3 | Going back returns to the app with the language, theme, messages and draft unchanged                                                                                                                | Browser                           |
| R1-4 | Offline, the app is usable from its normal address and from nested unknown addresses such as `/a/b/c`: a task runs to completion, and fonts and styles load. An HTML response alone does not count. | Browser                           |
| R1-5 | The QA-01 test of the wrong behavior is replaced by these tests, and they fail when the fix is removed                                                                                              | Red run shown in the pull request |

An installed worker is replaced only after all tabs of the app are closed. That is the existing update rule and does not change.

## P1-R2: several tabs lose, restore or charge wrongly

**Design.** [ADR-009](../docs/decisions/ADR-009-tab-safe-state.md). It covers Rayyan's four requirements:

| Requirement                 | Design                                                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------ |
| Persistent reset protection | A stored `epoch` that changes with every reset, and a database version that old code cannot open |
| Atomic state updates        | One transaction for each start, completion, stop, draft and reset                                |
| Cross-tab synchronization   | A signal after each commit, a fresh read on resume, and one ordered queue per tab                |
| Stale-run rejection         | Work keeps the `epoch` it started with, and every transaction compares it                        |

"Service" tests use two clients on one store with controlled timing, so each order of commits is forced, not left to chance. "Browser" tests use real tabs and IndexedDB. "Signal off" means that the test disables the `BroadcastChannel`.

| ID                               | Acceptance criterion                                                                                                                                                                                                                                                                     | Test                                                       |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **Data restoration**             |                                                                                                                                                                                                                                                                                          |                                                            |
| R2-1                             | After a reset in tab A, nothing that tab B does brings an old message, conversation or draft back, also after both tabs reload                                                                                                                                                           | Service, browser                                           |
| R2-2                             | R2-1 also holds with the signal off, and for a tab that was in the background during the reset                                                                                                                                                                                           | Browser                                                    |
| R2-3                             | A draft edit from before the reset is refused, both while it waits in the queue and when it is sent later with the old epoch                                                                                                                                                             | Service                                                    |
| R2-4                             | A reset between estimate and start, and between start and its commit, refuses the start. The old estimate cannot be used in the new epoch.                                                                                                                                               | Service                                                    |
| **Lost messages**                |                                                                                                                                                                                                                                                                                          |                                                            |
| R2-5                             | Messages and answers from two tabs are all kept, for runs one after another and at the same time                                                                                                                                                                                         | Service, browser                                           |
| R2-6                             | Each answer directly follows its own question                                                                                                                                                                                                                                            | Service                                                    |
| R2-7                             | Text typed after the start of a run is not cleared by that run, in the same tab or in another one. A refused start keeps its text.                                                                                                                                                       | Service, browser                                           |
| R2-8                             | Closing a tab during a run keeps the question, stores no answer and charges nothing. A completed answer and its charge survive the closing of every tab.                                                                                                                                 | Browser                                                    |
| **Incorrect charges**            |                                                                                                                                                                                                                                                                                          |                                                            |
| R2-9                             | Reset commits before completion: no charge, no answer, and the run ends as cancelled with reason `reset`                                                                                                                                                                                 | Service, browser                                           |
| R2-10                            | Completion commits before reset: the run ends as completed, and the state after the reset is empty with 1,000 credits                                                                                                                                                                    | Service                                                    |
| R2-11                            | Stop and completion at the same time, in both commit orders: one stored answer, a charge only if completion came first, and a job status that matches                                                                                                                                    | Service                                                    |
| R2-12                            | A duplicate start, at the same time or as a retry, gives one run, one user message and at most one charge                                                                                                                                                                                | Service                                                    |
| R2-13                            | If the completion write fails, neither the charge nor the answer is stored. Repeating a completion that did commit changes nothing.                                                                                                                                                      | Service, with a failing store                              |
| R2-14                            | Two completed runs in two tabs cost exactly 10 credits                                                                                                                                                                                                                                   | Service, browser                                           |
| R2-15                            | With 5 credits left, two competing tabs complete exactly one run. The balance ends at 0, and the other tab shows the refusal in its language.                                                                                                                                            | Service, browser in both languages                         |
| **Synchronization and language** |                                                                                                                                                                                                                                                                                          |                                                            |
| R2-16                            | An open tab shows new messages and the new balance from another tab without a reload, and keeps the draft on its screen                                                                                                                                                                  | Browser                                                    |
| R2-17                            | A read that is delayed until after a newer commit never replaces the newer state, within one epoch and across a reset                                                                                                                                                                    | Service, with a delayed store                              |
| R2-18                            | A late event or callback of an old run shows nothing after a reset                                                                                                                                                                                                                       | Service, browser                                           |
| R2-19                            | After a reset elsewhere, a tab that was in English and light, and one in Bahasa Indonesia and dark, both show: Bahasa Indonesia, dark, the empty state, 1,000 credits, the notice in Bahasa Indonesia, and no old text anywhere on the page. Switching to English translates the notice. | Browser, also with the signal off and for a background tab |
| R2-20                            | R2-19 for a tab with a running task: the streaming text disappears, and the notice says that the task was stopped                                                                                                                                                                        | Browser                                                    |
| R2-21                            | The notice is announced through the status region, `lang` is correct, focus does not move, and the axe scan passes                                                                                                                                                                       | Browser                                                    |
| R2-22                            | A language chosen after the reset is kept when a background tab resumes                                                                                                                                                                                                                  | Browser                                                    |
| **Old and new code**             |                                                                                                                                                                                                                                                                                          |                                                            |
| R2-23                            | Version 1 data is upgraded once with messages, draft and balance intact, also when two tabs load at the same time. Unreadable data is reported and left unchanged.                                                                                                                       | Browser                                                    |
| R2-24                            | A real version 1 client next to version 2: after the upgrade, its load, draft save, start, pending completion, reset and reload all fail and leave the version 2 data identical                                                                                                          | Browser                                                    |
| R2-25                            | A version 1 write that is in progress during the upgrade is either converted completely or refused                                                                                                                                                                                       | Browser                                                    |
| R2-26                            | Contract tests pass for 2.0.0, and `contracts.v1.json` is unchanged                                                                                                                                                                                                                      | Contract tests                                             |
| R2-27                            | Every new text exists in both languages. The existing language, theme, draft and offline tests pass.                                                                                                                                                                                     | Existing suites                                            |
| **Proof**                        |                                                                                                                                                                                                                                                                                          |                                                            |
| R2-28                            | Both QA-02 tests of the wrong behavior are replaced. Each of these changes makes a named test fail: no `epoch` check, completion in two writes, no signal, no queue, database version left at 1.                                                                                         | Red runs shown in the pull request                         |

For R2-24 and R2-25, the version 1 client is not rewritten for the test. It is bundled from `packages/mock-client` at the G0 closure commit with the existing build tools, and stored as a test fixture with its commit, build command and SHA-256.

`ci.yml` also gets `phase/p1` in its push trigger, so CI runs on each integrated commit. The job names stay the same.

## P1-R3: independent verification

A QA thread that wrote neither fix works on the integrated `phase/p1` commit.

1. Run the full suite from a fresh clone, and again without network.
2. Repeat the original QA-01 and QA-02 reproductions, including the stale charge.
   Also open a full version 1 build and a version 2 build on the same address, and repeat R2-24 by hand in the interface.
3. Add its own cases: three tabs, resets in two tabs at once, a tab in the background, and repeated random interleavings of start, stop, reset and draft edits. After each interleaving: no message from an older epoch, no lost message, and a balance that equals 1,000 minus 5 for each completed run since the last reset.
4. Close the loopback listener in `tests/e2e/safety.spec.ts` in a `finally` block.
5. Report PASS or FAIL for each criterion. Only a PASS for every criterion closes QA-01 and QA-02.

A failure goes back to the thread that wrote the fix. QA does not repair it.

## Not covered

Windows, Firefox, Safari and screen readers stay NOT RUN until their own tasks. Tabs in different browsers or profiles do not share data, so they are out of scope.
