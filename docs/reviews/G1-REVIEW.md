# Phase review: G1

- **Phase:** P1, clickable demo. Checked on 2026-12-23 and 2026-12-24 (WIB) by P1-05, a thread that wrote none of the Phase 1 product code.
- **Checked commit:** `74b662211c36d6b4985544e174b41569a1b4dd21` on `phase/p1`. The pull request of this document changes one test, records and this review, and no product code.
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
| Installer hash and support note | SHA-256 `c7953393cbfeee21d82f9eb06e1946ba10e22ad3c8334a4653a2d150570b7280`, unsigned, see [INSTALL.md](../../apps/desktop/INSTALL.md) | PASS |
| Firefox, Safari, screen readers, independent Indonesian proofread | None available | NOT RUN |

Screenshots of both walks: [Bahasa Indonesia](g1/g1-journeys-id.webp) and [English](g1/g1-journeys-en.webp). They show the full page, so the status line that stays on the screen while scrolling can cover some text in the picture.

## Commands and results

Clean clone of the checked commit, Linux, Node 26.15.1, pnpm 12.30.1.

| Command | Result |
| --- | --- |
| `pnpm check:env`, `lint`, `typecheck`, `build`, `check:licenses`, `scan:secrets` | exit 0 |
| `pnpm test` | 1,122 passed in 27 files |
| `pnpm check:config` | exit 0 |
| `pnpm audit --audit-level high` | no known vulnerabilities |
| `pnpm test:e2e` at `74b6622`, while other checks used the same computer | 176 passed, **1 failed**, see QA-12 |
| `pnpm test:e2e` with the change of this pull request, nothing else running | 177 of 177 passed |
| GitHub [CI](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51387294209) and [Windows app](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51387294701) at `74b6622` | passed, 13 of 13 steps with the installed app |

One line in the kept output of the English walk says FAIL ("developer is marked as a concept"). The script counted before the page had loaded. The screenshot shows the mark, and the Indonesian walk passed.

## Windows 11 laptop

Rayyan approved this test for this laptop only, on 2026-12-23. The preparation passed: Windows 11 Home Single Language 10.0.26300 (64-bit), an ordinary user without administrator rights, WebView2 159.0.4402.78 present, the installer has the recorded hash, and no earlier copy or data was found.

The test itself is **NOT RUN** yet: installing by hand, what SmartScreen shows, first start, restart, closing, offline use, sample files, removing and installing again.

## Verification of earlier findings

Recommendations only. Rayyan closes a finding.

| Finding | Independent check | Recommendation |
| --- | --- | --- |
| QA-07 A stopped answer is marked | Single answer, comparison and joint answer, both languages, after a reload, no charge | Close |
| QA-08 Message when storage is blocked | Storage that throws, fails or never answers, and storage that breaks while the demo is open: clear message in both languages, text kept, no charge | Close |
| QA-09 Output limit | For both models the limit itself is accepted. One more, 1,000,000 more, and a limit raised between estimate and start are refused with `INVALID_INPUT`. | Close |

## The random three-tab test

The test sometimes failed because it read the stored data while a tab was still working. It waited for a button that is always there. The question was whether that hid a fault in the demo.

- **No product fault found.** In 18 runs on a CPU slowed 6 times, the old wait read too early once, and at that moment a tab showed "Simulasi sedang berjalan…". After every tab showed that it had finished, nothing more was written in 18 of 18 runs.
- **Second fault in the test:** its "stop" steps never pressed the stop button. Tasks were still stopped, because a "start" step presses the same button while a task runs. The "stop" steps now work as well.
- **Change:** the test waits until every tab is quiet at the same moment, then checks for half a second that nothing more is written. No other check was changed or removed.
- **Repeated on a CPU slowed 6 times:** old version 55 of 60 passed, corrected version **60 of 60**. All 5 failures of the old version showed an answer that arrived after the test had read the stored data.
- **The new check can fail:** when a tab started another task right after it had looked finished, the check failed in 5 of 6 runs. The sixth run passed. Its cause was not examined.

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
| QA-11, new | Low | Deleting the demo data is not marked as unsaved. If storage is slow and the page is closed right after confirming, the deletion is lost without a question. | Before anyone receives the demo |
| QA-12, new | Low | Test only. `workspace.spec.ts:163` presses Enter before the first cost is on the screen. The demo then asks for a second press, as designed, and the test times out on a slow computer. | Next change of that file |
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
- **Independent review:** ChatGPT reviewed each Phase 1 pull request. Its review of this packet is pending.

## Recommended next steps

1. Rayyan decides on G1, on closing QA-07, QA-08 and QA-09, and separately on whether anyone may receive the demo.
2. Fix QA-11 before anyone receives it.
3. If Rayyan approves Phase 2: first QA-04, QA-05, the new error codes (contract 2.2.0) and P1-R3-A, then P2-01. At most two implementation threads.

Phase 2 does not start without Rayyan's explicit approval.
