# Phase review: G1

- **Phase:** P1, clickable demo. Checked on 2026-12-23 and 2026-12-24 (WIB) by P1-05, a thread that wrote none of the Phase 1 product code.
- **Checked commit:** `74b662211c36d6b4985544e174b41569a1b4dd21` on `phase/p1`. The pull request of this document corrects one test, adds seven tests in two test files, and changes records and this review. It changes no product code.
- **Approved baseline:** `cf7a8e3f1f29c9e8e0706c00c42a09b0901befa0` (G0 closure)
- **Founder approval for this phase:** the G0 decision of 2026-12-23, item 8, in [G0-ACCEPTANCE.md](G0-ACCEPTANCE.md)
- **Gate recommendation:** **CONDITIONAL**. Every criterion that was tested in the web demo passes. The installer is excluded until its test on Windows 11 is done.
- **Founder decision:** pending. This review approves nothing, and nothing has been distributed.

## Tasks

| Task | Status | Pull request | Merge commit |
| --- | --- | --- | --- |
| P1-R1 license link (QA-01) | Closed | 8 | `ed3f616` |
| P1-R2 several open tabs (QA-02) | Closed | 9 | `d59531f` |
| P1-R3 verification of both | Accepted | 10 | `c686266` |
| P1-00 contract and packages for the journeys | Accepted | 11 | `8306df2` |
| P1-01 simulated engine and sample files | Accepted | 12 | `feddf08` |
| P1-02 bilingual interface | Accepted | 13 | `5bcebd3` |
| P1-03 demo copy and tester tasks | Accepted, private | none | not in this repository |
| P1-04 Windows app and integrated demo | Accepted | 14 | `74b6622` |
| P1-05 this check | In review | this one | none |

Since the baseline, 196 files changed. The pull requests describe the implementation in detail.

**Deferred:** live and local AI, billing, accounts, signing, hosting, the questionnaire and any contact with testers.

## Criteria

"Web" is the production build in Chromium 159 on Linux. "Server" is the installed app on GitHub's Windows Server 2025 machine. "Laptop" is Windows 11.

| Requirement | Evidence | Result |
| --- | --- | --- |
| R01 Two mock models with labels, switch in one conversation | Walk through journeys 1 and 2, both languages | PASS |
| R02 Every module can be explored, tasks can be stopped, files can be downloaded | Nine journeys of `docs/08` by hand, both languages, screenshots below | PASS |
| R03 Installs without setup and works offline, with a web fallback | Server: PASS. Web: PASS with the server switched off. Laptop: not run yet. | PASS, except Windows 11: NOT RUN |
| R19 Indonesian first, full English, switch without reload | First start in Indonesian on an English browser. The switch keeps messages, draft, theme, titles, credits and the address. Restart, offline, invalid preference and reset behave as specified. | PASS |
| No raw key, mixed language or cut text | 240 layouts: 12 views, 5 widths, 2 languages, 2 themes | PASS |
| Keyboard, focus and names | Every stop named and visibly focused, dialog keeps the focus, Escape denies or stops. 96 axe runs without a violation. Real 200% zoom in both languages. | PASS |
| Simulated output is labeled | Label on every answer, document page, slide, sheet, image, video and usage display. No real provider or model is named. | PASS |
| Sample files open | All 13 downloaded and compared with the catalog. DOCX, XLSX, PPTX and PDF opened and drawn with LibreOffice and Poppler, formulas recalculated, videos decoded. | PASS |
| Sample files in Microsoft Office | Part of the laptop test, if Office is installed there | NOT RUN |
| No provider key or outside request | 0 outside requests in both walks. No key in the build, in the 45 files unpacked from the installer or in the history (gitleaks 8.30.1, 36 commits). | PASS |
| Installer hash and support note | Hashes below, unsigned, see [INSTALL.md](../../apps/desktop/INSTALL.md) | PASS |
| Firefox, Safari, screen readers, independent Indonesian proofread | None available | NOT RUN |

The installer cannot be reproduced byte for byte, so each build has its own hash. All are unsigned and contain the same product code. Later commits of this pull request are built too, and the log of their Windows run records the hash:

| Built from | Size in bytes | SHA-256 | Used for |
| --- | --- | --- | --- |
| `1f0c0a6`, the head of PR 14, with the same files as `74b6622` | 2,627,077 | `c7953393cbfeee21d82f9eb06e1946ba10e22ad3c8334a4653a2d150570b7280` | Unpacked and searched here, and meant for the laptop |
| `74b6622`, the checked commit | 2,627,079 | `feba1540512cdcc4b6649c1d665348d643681b69a767754f0e244ed0c9ad3035` | 13 steps on Windows Server only |
| `f41c68a`, the first version of this pull request | 2,627,082 | `db863ff42b7b46dee1d43cfe679017f17907ee76255930b42c2fd5da45775eb4` | 13 steps on Windows Server only |
| `58b4357`, the second version of this pull request | 2,627,084 | `e5c814567e9962c679a3236781db0b613e199b419bfb40f4915add8dbdd482e0` | 13 steps on Windows Server only |

Screenshots of both walks: [Bahasa Indonesia](g1/g1-journeys-id.webp) and [English](g1/g1-journeys-en.webp). They show the full page, so the status line that stays on the screen while scrolling can cover some text in the picture.

## Commands and results

Clean clone of the checked commit, Linux, Node 26.15.1, pnpm 12.30.1.

| Command | Result |
| --- | --- |
| `pnpm check:env`, `lint`, `typecheck`, `build`, `check:licenses`, `scan:secrets` | exit 0 |
| `pnpm test` | 1,122 passed in 27 files. With this pull request 1,124. |
| `pnpm check:config` | exit 0 |
| `pnpm audit --audit-level high` | no known vulnerabilities |
| `pnpm test:e2e` at `74b6622`, while other checks used the same computer | 176 passed, **1 failed**, see QA-12 |
| `pnpm test:e2e` with the change of this pull request, nothing else running | 182 of 182 passed |
| GitHub [CI](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51387294209) and [Windows app](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51387294701) at `74b6622` | passed, 13 of 13 steps with the installed app |

The first English walk recorded one failed check out of 28, "developer is marked as a concept": the script counted before the page had loaded. With a wait for the page, the whole English walk was repeated and all 28 checks passed, like all 28 in Indonesian.

## Windows 11 laptop

Rayyan approved this test for this laptop only, on 2026-12-23. The preparation passed: Windows 11 Home Single Language 10.0.26300 (64-bit), an ordinary user without administrator rights, WebView2 159.0.4402.78 present, the installer has the recorded hash, and no earlier copy or data was found.

The test itself is **NOT RUN**: the app was not installed within the 45 minutes that the script waits. It still needs installing by hand, what SmartScreen shows, first start, restart, closing, offline use, sample files, removing and installing again.

## Verification of earlier findings

Recommendations only. Rayyan closes a finding. "In CI" can be repeated by anyone. "Private" is a script of this check whose output is stored outside the repository.

| Finding | In CI | Private | Recommendation |
| --- | --- | --- | --- |
| QA-07 A stopped answer is marked | Single answer: `workspace.spec.ts`. Comparison and joint answer, both languages, after a reload, no charge: new in `tests/e2e/verification.spec.ts`. | The same in both walks | Close |
| QA-08 Message when storage is blocked | The blocked-storage tests of the web demo | Storage that throws, fails, never answers, or breaks while the demo is open. Message in both languages, text kept, no charge. | Close |
| QA-09 Output limit | For both models: the limit itself is accepted. One more, 1,000,000 more, and a limit raised between estimate and start are refused. New in `tests/integration/mock-service.test.ts`. | none | Close |

## The random three-tab test

The test sometimes failed because it read the stored data while a tab was still working. It waited for a button that is always there. The question was whether that hid a fault in the demo.

- **No wrong message or credit was found in the runs observed.** In 18 runs on a CPU slowed 6 times, the old wait read too early once, and at that moment a tab showed "Simulasi sedang berjalan…". After every tab showed that it had finished, no further write was seen in 18 of 18 runs.
- **Second fault in the test:** its "stop" steps never pressed the stop button. Tasks were still stopped, because a "start" step presses the same button while a task runs. The "stop" steps now work as well.
- **Change:** the test waits until every tab shows its start button and has stored every edit, all at the same moment. It then counts the writes that each tab commits in the next half second, and expects none. No other check was changed or removed.
- **What the stricter check found:** its first version failed in 4 of 60 slowed runs, always after a deletion as the last step. In 12 more runs examined, a late write happened in 6, and it was the deletion itself each time. The demo shows nothing while a deletion waits for storage, which is QA-11 again. No message or credit was wrong. The test now remembers its own deletions until they are stored.
- **Late-write control, now a test of its own:** it shows that a running task, a missing button and a late write are noticed. The late write is undone at once, so a comparison of the stored text could miss it. On a CPU slowed 6 times: 30 of 30 noticed.
- **Repeated on a CPU slowed 6 times:** old version 55 of 60 passed, this version **60 of 60**. All 5 failures of the old version showed an answer that arrived after the test had read the stored data.
- **What this does not prove:** the check sees only the half second that it watches. A later write by a tab that shows no task would be missed. The runs are evidence and not a proof.

## Closing the demo

| Moment | Result |
| --- | --- |
| Right after typing | Web: the browser asks first. Server: text kept in 10 of 10. Laptop: NOT RUN. |
| During a task | The question stays, nothing is charged, there is no partial answer, and "Answer again" works. Laptop: NOT RUN. |
| Right after deleting the demo data | Normal storage: deleted. Slow storage: **the data stays without a warning**, see QA-11. Laptop: NOT RUN. |
| With blocked storage | Web: message, and the browser asks first. Server: the window stays open with a warning, a second close ends the app. |
| With two windows | Server: both stay in step. Laptop: NOT RUN. |
| Ended by force | NOT RUN on Windows |
| Windows shuts down | NOT RUN |

## Open findings

| ID | Severity | Finding | Proposed deadline |
| --- | --- | --- | --- |
| QA-11, new | Low | Deleting the demo data is not marked as unsaved. If storage is slow and the page is closed right after confirming, the deletion is lost without a question, and the data stays. This concerns privacy. Checked here in both languages: normal storage deletes, even if closed at once. Slow storage keeps the data and shows nothing. Failing storage keeps the data and shows the storage message. The close question never appears. | **Blocks any distribution** until it is fixed and checked in both languages, with slow and failing storage |
| QA-12, new | Low | Test only. `workspace.spec.ts:163` presses Enter before the first cost is on the screen. The demo then asks for a second press, as designed, and the test times out on a slow computer. It passed in the last runs, which does not show that it is fixed. | Next change of that file |
| QA-04, QA-05 | Low | Gaps in two development guards | Before P2-01 |
| QA-06 | Low | One browser feature is not covered by the page policy | Before any hosting |
| P1-R3-A | Low | An old version in a frozen tab can hold up a data upgrade | Before the next database version |

No Critical, High or Medium finding is open.

For QA-12, these places also start a task right after opening a page without waiting for the cost. They passed here, but the same correction fits them:

- the helpers `runTask` in `apps/web-demo/e2e/fixtures.ts`, `start` in `journeys.spec.ts`, `fillWithLongTexts` in `layout-checks.ts` and `startTask` in `tests/e2e/support.ts`
- `demo.spec.ts:21`, `journeys.spec.ts:200`, `language.spec.ts:51`, `layout.spec.ts:39`, and `workspace.spec.ts:223`, `293` and `329`

## Known limits and what they mean for a person

| Limit | Effect |
| --- | --- |
| Deleting the demo data while storage is slow (QA-11) | If the demo is closed right after confirming a deletion while storage is slow, the data can still be there on the next start. |
| The installer is not signed | Windows may warn or refuse. Nobody is asked to turn protection off. The web demo is the alternative. |
| A missing WebView2 is downloaded from Microsoft, NOT RUN | On a computer without it, installing needs internet and may behave differently. |
| WebView2 may contact Microsoft on its own | The demo sends nothing, but the Windows component can have its own traffic. It was not recorded. |
| Demo data is not encrypted | Anyone who uses the same Windows account can read it. The introduction says so. |
| Removing the app keeps the data unless the person chooses otherwise | An installation later shows the old conversations again. |
| A stopped answer that is still being stored when the page closes | The partial answer is lost without a question. Nothing is charged. |
| A project name or note that is typed but not saved | Lost on closing, without a question. |
| Second model, format, project and attachment are not kept after a reload | The person chooses them again. The draft and first model are kept. |
| The composer does not stay on the screen on phones | More scrolling below 720 px. |
| Some messages say "tab" in the Windows app | Slightly unfitting wording, no effect. |
| Error messages for a provider failure or malformed event use stand-in codes | Only tests can cause them in this demo. |
| A silent model holds up the other one in a comparison | The person waits until its time limit. |
| Denying an agent action still costs 10 demo credits | The answer explains it. Demo credits have no value. |
| The questionnaire is not available | The feedback dialog says so and opens nothing. |
| Two builds of the installer differ in their hash | Only the recorded hash identifies a file. |
| The key for the encrypted installer exists in one place | If it is lost, a new key and a new build are needed. No effect on a person. |

## Cost, sources and decisions

- **Cost:** Rp0. No provider was called and no paid service used. GitHub's machines are free for a public repository. Claude plan usage is not measured here.
- **Decision records:** ADR-009, ADR-010 and ADR-011 are accepted.
- **Private evidence:** complete output, all single screenshots and the downloaded files are in the project's private folder.
- **Independent review:** ChatGPT reviewed each Phase 1 pull request. On each of the first two versions of this packet (`f41c68a` and `58b4357`) it gave two verdicts, "pending evidence" and "conditional pass". The evidence still missing is the Windows 11 test and the fix of QA-11. This version corrects records only.

## Recommended next steps

1. Rayyan decides on G1, on closing QA-07, QA-08 and QA-09, and separately on whether anyone may receive the demo.
2. Fix QA-11 and QA-12, and check QA-11 independently across closing and starting again. Nobody receives the demo before that.
3. Run the Windows 11 test before anyone receives the installer.
4. If Rayyan approves Phase 2: first QA-04, QA-05, the new error codes (contract 2.2.0) and P1-R3-A, then P2-01. At most two implementation threads.

Phase 2 does not start without Rayyan's explicit approval.
