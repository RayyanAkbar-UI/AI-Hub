# Phase review: G1

- **Phase:** P1, clickable demo. Checked on 2026-12-23 and 2026-12-24 (WIB) by P1-05, a thread that wrote none of the Phase 1 product code.
- **Checked commit:** `74b662211c36d6b4985544e174b41569a1b4dd21` on `phase/p1`. The pull request of this document corrects one test, adds seven tests in two test files, and changes records and this review. It changes no product code.
- **Approved baseline:** `cf7a8e3f1f29c9e8e0706c00c42a09b0901befa0` (G0 closure)
- **Founder approval for this phase:** the G0 decision of 2026-12-23, item 8, in [G0-ACCEPTANCE.md](G0-ACCEPTANCE.md)
- **Gate recommendation:** **CONDITIONAL**. Every criterion that was tested in the web demo passes. The functional test on one Windows 11 computer passed on 2026-12-24, after the decision. It accepts neither the installer nor its distribution. QA-11 is fixed since then (PR 16), and the installer with the fix passed a second test there.
- **Founder decision:** conditional pass, 2026-12-24, see [G1-ACCEPTANCE.md](G1-ACCEPTANCE.md). This review approves nothing, and nothing has been distributed.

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
| P1-05 this check | Accepted, conditional pass | 15 | `bf29618` |
| P1-06 safe deletion and test timing (QA-11, QA-12), after this check | Accepted | 16 | `d0cb73e` |

Since the baseline, 196 files changed. The pull requests describe the implementation in detail.

**Deferred:** live and local AI, billing, accounts, signing, hosting, the questionnaire and any contact with testers.

## Criteria

"Web" is the production build in Chromium 159 on Linux. "Server" is the installed app on GitHub's Windows Server 2025 machine. "Laptop" is Windows 11.

| Requirement | Evidence | Result |
| --- | --- | --- |
| R01 Two mock models with labels, switch in one conversation | Walk through journeys 1 and 2, both languages | PASS |
| R02 Every module can be explored, tasks can be stopped, files can be downloaded | Nine journeys of `docs/08` by hand, both languages, screenshots below | PASS |
| R03 Installs without setup and works offline, with a web fallback | Server: PASS. Web: PASS with the server switched off. Laptop: PASS in airplane mode. | PASS for use on the tested computers. Windows warns about the unsigned file. |
| R19 Indonesian first, full English, switch without reload | First start in Indonesian on an English browser. The switch keeps messages, draft, theme, titles, credits and the address. Restart, offline, invalid preference and reset behave as specified. | PASS |
| No raw key, mixed language or cut text | 240 layouts: 12 views, 5 widths, 2 languages, 2 themes | PASS |
| Keyboard, focus and names | Every stop named and visibly focused, dialog keeps the focus, Escape denies or stops. 96 axe runs without a violation. Real 200% zoom in both languages. | PASS |
| Simulated output is labeled | Label on every answer, document page, slide, sheet, image, video and usage display. No real provider or model is named. | PASS |
| Sample files open | All 13 downloaded and compared with the catalog. DOCX, XLSX, PPTX and PDF opened and drawn with LibreOffice and Poppler, formulas recalculated, videos decoded. | PASS |
| Sample files in Microsoft Office | Laptop: the 6 DOCX, XLSX and PPTX files opened in Word, Excel and PowerPoint 16.0 | PASS |
| No provider key or outside request | 0 outside requests in both walks. No key in the build, in the 45 files unpacked from the installer or in the history (gitleaks 8.30.1, 36 commits). | PASS |
| Installer hash and support note | Hashes below, unsigned, see [INSTALL.md](../../apps/desktop/INSTALL.md) | PASS |
| Firefox, Safari, screen readers, independent Indonesian proofread | None available | NOT RUN |

The installer cannot be reproduced byte for byte, so each build has its own hash. All are unsigned and contain the same product code. Later commits of this pull request are built too, and the log of their Windows run records the hash:

| Built from | Size in bytes | SHA-256 | Used for |
| --- | --- | --- | --- |
| `1f0c0a6`, the head of PR 14, with the same files as `74b6622` | 2,627,077 | `c7953393cbfeee21d82f9eb06e1946ba10e22ad3c8334a4653a2d150570b7280` | Unpacked and searched here, and tested on the laptop |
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

Rayyan approved this test for this laptop only, and it ran on 2026-12-24. **Tested build:** the installer from `1f0c0a6` in the table above, without the correction of QA-11. **Computer:** Windows 11 Home Single Language 10.0.26300 (64-bit), an ordinary user without administrator rights, Smart App Control off, WebView2 159.0.4402.78 already present. Rayyan installed the app by hand the first time, and a script did the rest. Its complete output: [windows-11-log.txt](g1/windows-11-log.txt).

| Step | Result |
| --- | --- |
| What Windows shows | For a copy with the internet mark, Rayyan saw a Windows Defender window with a "Don't run" button and did not go on. The copy without the mark showed no warning. |
| First start | PASS: Bahasa Indonesia, dark, introduction, no data |
| Restart | PASS: language, theme, history, draft and credits are kept |
| Closing | PASS, see "Closing the demo" |
| Start and one task in airplane mode | PASS |
| Uninstall and install again | PASS: the data is kept and appears again |
| Sample files | PASS: all 13 saved in Downloads, same hashes as in the catalog. 16 more downloads of one file, after forced ends, two windows and restarts: 16 of 16 saved. |
| Microsoft Office 16.0 | PASS: 2 DOCX, 2 XLSX and 2 PPTX files opened |
| Uninstall with "Delete the application data" | PASS: program, data, list entry and shortcuts are gone |

**Two steps of the test failed first, because of the test.** It looked for the first button with the name of the file. That is the preview button, so no file was saved. In Chromium, with the same version of the interface, the preview button saves nothing and the download button saves the file. With the right button, both steps passed. The demo was not changed.

**What this shows:** the demo works on this computer, with this build. It does not accept the installer in general. Windows warns about the unsigned file, so the web demo stays the alternative, and nobody is asked to turn protection off. A computer without WebView2, Smart App Control turned on, and a Windows shutdown were NOT RUN on Windows 11.

**Second test, with the fix of QA-11.** With Rayyan's separate approval, the installer built from `d0cb73e` ran once on the same computer on 2026-12-24. SHA-256: `556595078b3b81e92f9e6c6ca303bf5361775adf7c3fc7eefcf8f500c51caaf4`. All 22 checks passed ([complete output](g1/windows-11-log-2.txt)). In both languages:

- **Storage one second late:** the window waits, and the data is gone after a new start.
- **Storage later than the window waits:** the window stays open and warns. Once the deletion is stored, the data is gone, also after a new start.
- **Storage refuses:** the message appears, the data stays visible, and a second try deletes.

A second close after the warning ends the app, and the data was still there on the next start. This is the known limit. Office, airplane mode and the Windows warning were not repeated with this build.

**Limit of both tests:** the scripts ran inside another desktop app, which may see its own copy of the folder for application data. That the demo left nothing behind was not checked from outside that app.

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
- **What the stricter check found:** its first version failed in 4 of 60 slowed runs, always after a deletion as the last step. In 12 more runs examined, a late write happened in 6, and it was the deletion itself each time. The demo shows nothing while a deletion waits for storage, which is QA-11 again. No message or credit was wrong. The test then remembered its own deletions until they were stored. Since PR 16, the mark of the page covers them.
- **Late-write control, now a test of its own:** it shows that a running task, a missing button and a late write are noticed. The late write is undone at once, so a comparison of the stored text could miss it. On a CPU slowed 6 times: 30 of 30 noticed.
- **Repeated on a CPU slowed 6 times:** old version 55 of 60 passed, this version **60 of 60**. All 5 failures of the old version showed an answer that arrived after the test had read the stored data.
- **What this does not prove:** the check sees only the half second that it watches. A later write by a tab that shows no task would be missed. The runs are evidence and not a proof.

## Closing the demo

| Moment | Result |
| --- | --- |
| Right after typing | Web: the browser asks first. Server: text kept in 10 of 10. Laptop: 5 of 5. |
| During a task | The question stays, nothing is charged, there is no partial answer, and "Answer again" works. Laptop: question kept, nothing charged, a new task works. |
| Right after deleting the demo data | Normal storage: deleted. Slow storage: **the data stays without a warning**, see QA-11. Fixed in PR 16. Laptop, normal storage: deleted in 3 of 3. |
| With blocked storage | Web: message, and the browser asks first. Server: the window stays open with a warning, a second close ends the app. |
| With two windows | Server and laptop: both stay in step, and text typed just before both close is kept. |
| Ended by force | Laptop: at once and 1 second after typing, the data stayed readable and the text was kept, 1 run each. |
| Windows shuts down | NOT RUN |

## Findings

QA-11 and QA-12 describe the checked commit. Both were fixed in PR 16, and Rayyan closed them on 2026-12-24.

**Independent check of QA-11 by P1-05**, at `ab20436`, with the builds before and after the fix, in both languages. The browser was closed completely and started again:

- **Slow storage:** before, no question appeared and the data came back. Now the browser asks. If the person stays, the deletion finishes and the data is gone on the next start.
- **Failing storage:** the message appears, the data stays visible, and a second try deletes.
- **Leaving in spite of the question:** the data can still be there. This limit stays.
- **Windows app:** GitHub's test of the installed app passed in both languages, 14 of 14 steps on Windows Server. The second test on Windows 11 passed too, see above.

ChatGPT's verdict on PR 16 is "pending evidence", with no problem found in the code. It asked for a Windows 11 test of the new installer, including the deletion, before anyone receives the demo. That test was done afterwards. ChatGPT has not given a verdict on it yet.

| ID | Severity | Finding | Status or proposed deadline |
| --- | --- | --- | --- |
| QA-11, new | Low | Deleting the demo data is not marked as unsaved. If storage is slow and the page is closed right after confirming, the deletion is lost without a question, and the data stays. This concerns privacy. Checked here in both languages: normal storage deletes, even if closed at once. Slow storage keeps the data and shows nothing. Failing storage keeps the data and shows the storage message. The close question never appears. | Closed. It blocked any distribution. |
| QA-12, new | Low | Test only. `workspace.spec.ts:163` presses Enter before the first cost is on the screen. The demo then asks for a second press, as designed, and the test times out on a slow computer. It passed in the last runs, which does not show that it is fixed. | Closed |
| QA-04, QA-05 | Low | Gaps in two development guards | Before P2-01 |
| QA-06 | Low | One browser feature is not covered by the page policy | Before any hosting |
| P1-R3-A | Low | An old version in a frozen tab can hold up a data upgrade | Before the next database version |

No Critical, High or Medium finding is open.

For QA-12, these places also started a task right after opening a page without waiting for the cost. PR 16 corrected those that start a task:

- the helpers `runTask` in `apps/web-demo/e2e/fixtures.ts`, `start` in `journeys.spec.ts`, `fillWithLongTexts` in `layout-checks.ts` and `startTask` in `tests/e2e/support.ts`
- `demo.spec.ts:21`, `journeys.spec.ts:200`, `language.spec.ts:51`, `layout.spec.ts:39`, and `workspace.spec.ts:223`, `293` and `329`

## Known limits and what they mean for a person

| Limit | Effect |
| --- | --- |
| Leaving while a deletion is not stored yet | The browser asks, and the Windows app waits and warns. If the person leaves anyway, the data can still be there on the next start. |
| The installer is not signed | Windows warned on the laptop when the file had the internet mark, and it may refuse elsewhere. Nobody is asked to turn protection off. The web demo is the alternative. |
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
- **Independent review:** ChatGPT reviewed each Phase 1 pull request. On each of the first two versions of this packet (`f41c68a` and `58b4357`) it gave two verdicts, "pending evidence" and "conditional pass". On the final version it did the same and asked for no further change. The evidence it still missed was the Windows 11 test, which is done for that build, and the fix of QA-11, which is merged.

## Recommended next steps

1. Rayyan decides separately whether anyone may receive the demo.
2. If Rayyan approves Phase 2: first QA-04, QA-05, the new error codes (contract 2.2.0) and P1-R3-A, then P2-01. At most two implementation threads.

Phase 2 does not start without Rayyan's explicit approval.
