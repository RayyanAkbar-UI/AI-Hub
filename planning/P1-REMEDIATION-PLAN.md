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

**Change.** A navigation to a file in the worker's own file list gets that file. The comparison ignores the query and the fragment. Every other navigation still gets the app.

| ID   | Acceptance criterion                                                                                   | Test                              |
| ---- | ------------------------------------------------------------------------------------------------------ | --------------------------------- |
| R1-1 | With the worker active, the link shows the license text, in Bahasa Indonesia and in English            | Browser                           |
| R1-2 | The same works offline, both through the link and by opening the address directly                      | Browser                           |
| R1-3 | Going back returns to the app with the language, theme, messages and draft unchanged                   | Browser                           |
| R1-4 | The app still starts offline from its normal address and from an unknown path below it                 | Browser                           |
| R1-5 | The QA-01 test of the wrong behavior is replaced by these tests, and they fail when the fix is removed | Red run shown in the pull request |

An installed worker is replaced only after all tabs of the app are closed. That is the existing update rule and does not change.

## P1-R2: several tabs lose, restore or charge wrongly

**Design.** [ADR-009](../docs/decisions/ADR-009-tab-safe-state.md). It covers Rayyan's four requirements:

| Requirement                 | Design                                                                  |
| --------------------------- | ----------------------------------------------------------------------- |
| Persistent reset protection | A stored `epoch` that changes with every reset                          |
| Atomic state updates        | One transaction for each start, completion, stop, draft and reset       |
| Cross-tab synchronization   | A signal after each commit, and a fresh read when a tab becomes visible |
| Stale-run rejection         | The `epoch` check inside every transaction                              |

"Service" tests use two clients on one store with controlled timing. "Browser" tests use two real tabs and IndexedDB.

| ID                    | Acceptance criterion                                                                                                                                     | Test                                                                                  |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| **Data restoration**  |                                                                                                                                                          |                                                                                       |
| R2-1                  | After a reset in tab A, nothing that tab B does brings an old message, conversation or draft back, also after both tabs reload                           | Service, browser                                                                      |
| R2-2                  | R2-1 also holds when tab B receives no signal at all                                                                                                     | Browser, with the signal switched off                                                 |
| R2-3                  | An open tab B shows the empty state, 1,000 demo credits and a notice in its language, without a reload                                                   | Browser, both languages                                                               |
| R2-4                  | An edit that tab B had not yet stored when tab A reset is refused                                                                                        | Service                                                                               |
| **Lost messages**     |                                                                                                                                                          |                                                                                       |
| R2-5                  | Messages and answers from two tabs are all kept, for runs one after another and at the same time                                                         | Service, browser                                                                      |
| R2-6                  | Each answer directly follows its own question                                                                                                            | Service                                                                               |
| R2-7                  | An open tab shows new messages and the new balance from another tab without a reload, and keeps the draft on its screen                                  | Browser                                                                               |
| **Incorrect charges** |                                                                                                                                                          |                                                                                       |
| R2-8                  | A run that started before a reset never charges the new balance and never stores its answer. It ends as cancelled with reason `reset`.                   | Service, with the reset placed before, during and after the completion write; browser |
| R2-9                  | Two completed runs in two tabs cost exactly 10 credits                                                                                                   | Service, browser                                                                      |
| R2-10                 | If the completion write fails, neither the charge nor the answer is stored. Repeating it charges once.                                                   | Service, with a failing store                                                         |
| R2-11                 | With 5 credits left, two competing tabs complete exactly one run. The balance ends at 0, never below.                                                    | Service                                                                               |
| **Compatibility**     |                                                                                                                                                          |                                                                                       |
| R2-12                 | Version 1 data is upgraded once with messages, draft and balance intact, also when two tabs load at the same time                                        | Service, browser                                                                      |
| R2-13                 | Code of version 1 cannot save over version 2 data                                                                                                        | Service, against the frozen v1 schema                                                 |
| R2-14                 | Contract tests pass for 2.0.0, and `contracts.v1.json` is unchanged                                                                                      | Contract tests                                                                        |
| R2-15                 | New texts exist in both languages. Language, theme, draft and offline behavior pass their existing tests.                                                | Existing suites                                                                       |
| **Proof**             |                                                                                                                                                          |                                                                                       |
| R2-16                 | Both QA-02 tests of the wrong behavior are replaced. Removing the `epoch` check, the single completion write or the signal each makes a named test fail. | Red runs shown in the pull request                                                    |

`ci.yml` also gets `phase/p1` in its push trigger, so CI runs on each integrated commit. The job names stay the same.

## P1-R3: independent verification

A QA thread that wrote neither fix works on the integrated `phase/p1` commit.

1. Run the full suite from a fresh clone, and again without network.
2. Repeat the original QA-01 and QA-02 reproductions, including the stale charge.
3. Add its own cases: three tabs, resets in two tabs at once, a tab in the background, and repeated random interleavings of start, stop, reset and draft edits. After each interleaving: no message from an older epoch, no lost message, and a balance that equals 1,000 minus 5 for each completed run since the last reset.
4. Close the loopback listener in `tests/e2e/safety.spec.ts` in a `finally` block.
5. Report PASS or FAIL for each criterion. Only a PASS for every criterion closes QA-01 and QA-02.

A failure goes back to the thread that wrote the fix. QA does not repair it.

## Not covered

Windows, Firefox, Safari and screen readers stay NOT RUN until their own tasks. Tabs in different browsers or profiles do not share data, so they are out of scope.
