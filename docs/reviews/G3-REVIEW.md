# Phase review: G3

- **Phase:** P3, created files, projects, notes, uploads, memory and the proof of isolated code. Checked on 2026-12-25 by P3-04, a thread that wrote none of the Phase 3 product code.
- **Checked commits:** first `8a6d9ca95ae32186f31ccba37309086aadc9b7d0`, then `c2cba0d547762a18643c6d8dc6e870ecdf412c40`, which adds only the fixes of QA-G3-02 and QA-G3-03 (PR 38). The pull request of this document adds tests, records and this review, and corrects two existing tests. It changes no product code.
- **Approved baseline:** `c4bd93a07f9df374ff6fb328387aa246e0de0664` (Phase 2)
- **Founder approval for this phase:** given on 2026-12-25 in the project chat, for simulated mode on one computer only
- **Gate recommendation:** **CONDITIONAL**. What was built passes every criterion that could be tested here. Several parts that the plan marks for G3 were not built, see the next section, so R06, R07, R08 and R17 are not complete in the sense of `docs/02-FEATURE-CAPABILITY-MATRIX.md`. Excluded are also the environments in the last row of the criteria and any use beyond simulated mode on one computer.
- **Founder decision:** **conditional pass**, by Rayyan on 2026-12-25, for simulated use on one computer with the limits below. See [the end of this document](#founder-decision). Nothing has been distributed.

## Tasks

| Task | Status | Pull requests | Merge commits |
| --- | --- | --- | --- |
| P3-00 contract 2.5.0 and design record | Accepted | 32 | `74d531c` |
| P3-01 file renderers and the proof of isolated code | Accepted | 34 | `4ddb0ec` |
| P3-02 projects, notes, uploads and memory on the server | Accepted | 33 | `40a1c00` |
| P3-03 page for all of it, simulated tasks that create files | Accepted | 35, 36, 37, 38 | `70bf9e7`, `95ab72c`, `8a6d9ca`, `c2cba0d` |
| P3-04 this check | Accepted | 39 | `8d0e71b` |

From the baseline to `8a6d9ca`, 168 files changed. The pull requests describe the implementation.

## Planned for G3 and not built

`docs/02-FEATURE-CAPABILITY-MATRIX.md` and the requirements mark these for G3. Rayyan decides whether each is moved, dropped or built before Phase 4.

| Not built | What it means for a person |
| --- | --- |
| Images as input (R06, matrix "Multimodal input") | A person cannot upload a picture. Understanding pictures needs a real model, which is not approved. |
| Reading Office files, PDF and scans, and analysis of uploads (matrix "File upload, OCR, analysis") | Only `txt`, `md` and `csv` in UTF-8 can be uploaded. Other files are refused with a reason. |
| Editing a created file (matrix "creation and edit") | A person creates a file, downloads it and edits it in another program. The matrix says "basic creation first; edit incremental". |
| Running code, charts and data analysis for a person (R08) | The sandbox exists only as a proof in automated tests. No screen and no route reaches it. The Code page still shows a prepared sample. |
| Interactive pages and website preview | The preview of a created file shows its text and tables only. |
| Custom instructions (matrix "Projects, memory, knowledge base, custom instructions") | A person cannot set standing instructions. A note in a project is the closest thing, and it is used only when it matches the question. |
| Temporary chat | Every conversation stays in the browser until a person deletes it. |
| Export of a single conversation | The export on the Account page contains everything at once. Sharing was already marked as deferred. |
| Opt-in event counts (R17) | AI Hub counts nothing and sends nothing. No consent for it is needed today. |

## Criteria

"Page" is the production build in Chromium on Linux, delivered by the real server with a real PostgreSQL 16.

| Criterion | Evidence | Result |
| --- | --- | --- |
| G3-1 Everything at one commit | Commands below | PASS |
| G3-2 R06: four formats, preview, download, deletion | By hand on the page, both languages. The eight files were read strictly, their sums calculated again, and every page looked at with LibreOffice 24.2 and a PDF reader. Every line of each preview is in its file. | PASS. Microsoft Office: NOT RUN |
| G3-3 Hostile content | HTML, formulas, links and control characters go from the plan to the download and stay text. No macro, script, outside link or attached file. New in `tests/integration/created-files.test.ts`, which reads the outer document. The workbooks inside the charts of a presentation are covered by `workers/artifacts/test/render.test.ts`. | PASS |
| G3-4 R07: only what was chosen, with consent | Marked notes and files in and outside the project. The simulated model received only the chosen ones, and the answer names exactly those. Nine wrong requests are refused, also with an estimate from a harmless one. New in the same file. | PASS |
| G3-5 Withdrawal and deletion at every moment | 160 tasks. A person stops the task, withdraws consent, or deletes the note, file or project at many different moments, chosen by the number of events so far or after the end. Nothing arrives afterwards, no credits stay held, and no note or file stays. This is a load test, not a proof for every action at every possible moment. New in the same file. | PASS |
| G3-6 Two people | Every new route called by the second person, with the check of the server and without it, so that only row security is left. Without row security the test fails, as it should. | PASS |
| G3-7 Credits | No file costs nothing, a file that was delivered costs once. Page, ledger and stored bytes agree after each step, also when the server is killed at ten moments, which is a sample and not every moment. One case is different on purpose: if the server crashes after the file was stored and before the task ended, the file stays, nothing is charged, and the credits stay held. A test of its own checks this. New in the same file. | PASS |
| G3-8 Limits under load | Uploads and tasks at once never pass 50 files or 20 MiB, previews included, and exactly as many are stored as fit. New in the same file. | PASS |
| G3-9 R08: isolated code | More than 40 attempts to reach files, network, processes, the environment or more time and memory. Each was refused or ended one run only. Only prepared programs were run. **This proves isolation in tests. It is not a feature that a person can use.** | PASS on Linux, as a proof only |
| G3-10 Export and account deletion | The export holds every byte of every file. After the deletion, no table holds a file, note, project or answer. New in the same file. | PASS |
| G3-11 No outbound request, nothing in the log | System calls of the server while it creates all four formats: connections to 127.0.0.1 and one local socket only. The page talks to its own address only. Planted question, note, file, name, password and invite: none in the log. | PASS on Linux |
| G3-12 Upgrade of a Phase 2 database | 127 rows in 17 tables from a real Phase 2 server. Every old row is unchanged, credits are equal, a second run changes nothing, and the old server refuses the newer database. | PASS |
| G3-13 Simulation visible, texts true | The label is on all 16 screens in every layout and on every page, slide and sheet of the files. No raw text key. Texts about cost, consent, storage and deletion were compared with the behavior. | PASS after the fixes of QA-G3-02 and QA-G3-03 |
| G3-14 Layout and keyboard | 320 layouts: 16 screens, 5 widths, 2 languages, 2 themes. 32 more at real 200% zoom. 128 axe runs without a violation. The whole path by keyboard, both languages. | PASS |
| G3-15 Phase 1 and Phase 2 | All their tests pass. The Windows app passes on GitHub's Windows Server. | PASS |
| G3-16 This packet | Follows `templates/PHASE-REVIEW.md` and the handoff list for the end of a phase | PASS |
| Environments that were not available or not approved: Microsoft Office, Windows 11 with a Phase 3 build, server and sandbox on Windows, Firefox, Safari, phones, real screen reader, real Ollama, independent Indonesian proofread | None available or approved | NOT RUN |

**Who saw which evidence?**

- *Runs on GitHub:* lint, types, builds, licenses, secrets, audit, all unit, integration and browser tests, and the installed Windows app. Anyone can open them, and ChatGPT read their logs.
- *Only by this check, not repeated by anyone else:* files opened and recalculated by hand (G3-2), the upgrade (G3-12), system calls and planted words (G3-11), the attempts on the sandbox beyond its own tests (G3-9), the layouts, zoom and keyboard walk beyond the browser tests (G3-14), planted faults, and the slowed computer. Output, screenshots, files and scripts are in the project's private folder, where Rayyan can open them.

**Do the new tests notice faults?** Twelve faults were planted in the product code, one at a time, for example no check before a file is stored, or notes of all projects searched. The tests noticed eleven. The twelfth changes nothing, because the database deletes created files together with their tasks.

Screenshots of the page: [a created file in its answer, Bahasa Indonesia](g3/g3-created-file-id.webp) and [the list of created files, English](g3/g3-created-files-en.webp). They were taken from the full page and cut at the bottom. The project and note in the first one have names that look like HTML on purpose.

## Commands and results

Clean clone, Linux, Node 26.15.1, pnpm 12.30.1, PostgreSQL 16.

| Command | `8a6d9ca` | `c2cba0d` with the tests of this pull request |
| --- | --- | --- |
| `pnpm lint`, `typecheck`, `check:config`, `build`, `build:server`, `check:licenses`, `scan:secrets` | exit 0 | exit 0 |
| `pnpm check:env` without the two AWS names of this workspace | exit 0 | exit 0 |
| `pnpm test` | 2,571 of 2,571 passed in 61 files | 2,583 of 2,583 passed in 62 files |
| `pnpm audit --audit-level high` | exit 0 | exit 0 |
| `pnpm test:e2e` | 306 of 306 passed | 307 of 307 passed |
| GitHub, CI and Windows app | passed ([CI](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51775032910), [Windows app](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51775032892)) | passed at `78fa8e4`: 2,583 unit tests, 307 browser tests, 1 Rust test, 15 steps with the installed app on Windows Server ([CI](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51785061747), [Windows app](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51785061647)) |

The second run was made at `0570cc0`, this pull request on top of `c2cba0d`. After it, only this review, its two pictures and the clean-up of one test in `created-files.test.ts` changed. That test file ran again here, 8 of 8 passed.

**On a slowed computer**, everything on one processor core, at `8a6d9ca`: `pnpm test` passed completely in 5 minutes. `pnpm test:e2e` with two workers: 305 of 306 passed in 17 minutes. The other one is QA-G3-04, a fault of the test. After the correction, the tests with several tabs passed 18 of 18 times on one core.

**Largest files**, on three cores: Word 0.3 s, PDF 0.5 s, Excel with formulas 1.1 s, PowerPoint 0.3 s. The longest pause for other work was 45 ms and the memory at most 283 MiB. They were not measured alone on one core.

## Findings

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| QA-G3-01 | Low, test only | "a tab that the browser froze" in `tests/e2e/verification.spec.ts` failed once on 2026-12-25. It pressed start before the cost was on the screen. The page then shows the cost and asks for a second press, as designed. With a slowed browser, the task did not start in 18 of 18 attempts without waiting for the cost, and started in 24 of 24 with waiting. | Fixed in this pull request: the test waits for the cost. No retry was added. |
| QA-G3-02 | Low | The question before the deletion of a created file did not say that its name, size and fingerprint stay in the record of the task until the account is deleted. | Fixed in PR 38, checked here on the page in both languages |
| QA-G3-03 | Low | One page used two words for the same unit: "byte" and "bita" in Indonesian. In English it said "47 byte". | Fixed in PR 38, checked here on the page in both languages |
| QA-G3-04 | Low, test only | The random test of three tabs expected all questions of a conversation below each other. If two tabs ask at the same moment, the page keeps both as versions, see the known limits. Every message and charge was right. | Fixed in this pull request: the check visits every version and still demands each stored message in order. A new test produces the case on purpose. |

No fault of medium or higher severity was found in the product.

## Known limits

| Limit | Effect |
| --- | --- |
| Every created file holds the same prepared sales report | The files are real, their content is simulated and says so. It does not follow the instruction, the notes or the uploads. |
| The search in notes and files compares words | "jual" does not find "penjualan". The answer lists what was used, so a person can see what is missing. |
| Uploaded text and notes are not encrypted in the database, and deleted rows can stay in its files until PostgreSQL cleans up | Somebody who can read the disk of this computer could find parts of them. No query can. |
| Conversations stay in the browser, not encrypted. Text of a deleted conversation can stay in the files of the browser profile until the browser cleans up. | Each person should have a browser profile of their own. |
| After a created file is deleted, its name, size and fingerprint stay until the account is deleted | The page says so since PR 38. |
| Answers that repeat a note stay after the note is deleted or consent is withdrawn | The person deletes the conversation as well. |
| A project deleted in one browser leaves its conversations in another browser, without a project | They have to be deleted there. |
| Two tabs that ask in the same conversation at the same moment | One question appears as another version ("Version 2 of 2") and is not visible at once. Nothing is lost. |
| A server that crashes after a file was stored and before the task ended | The file stays and can be downloaded, and the credits stay held. The page says so. Nothing can release them yet, a limit since Phase 2. |
| Excel and PowerPoint take the sign for thousands from the computer | An Indonesian file shows `22,320,000` on a computer set to English. |
| Emoji and Chinese, Arabic and similar letters are boxes in a PDF, and a PDF has no tags for screen readers | The document says at its end that some characters cannot be shown. The other formats keep them. |
| An export can reach about 28 MB | It is one JSON document with all files. |
| Existing test accounts are not asked again after the changed consent text `local-server-3` | Accepted by Rayyan with PR 37. |
| An existing database needs `setup:database` once | The README of the server names the step, and the server does not start before it. |
| The QuickJS engine of the sandbox is the newest release on npm (0.32.0), but it lacks a fix that QuickJS itself received on 2025-12-11 (CVE-2025-69654, a crash) | A crash ends one run only. Update once a release on npm has the fix, and before the sandbox runs anything that a person or a model wrote. |
| The sandbox has no user and no container of its own | Both are needed before it runs foreign code (ADR-016). |
| Still open from Phase 2: QA-06, no HTTPS, no screen for invites and the pause, the list of credit entries ends after 100 | See the [G2 review](G2-REVIEW.md). Hosting needs its own decision and review. |

## Cost, sources and decisions

- **Cost:** Rp0. No provider was called and no paid service used. Claude plan usage is not measured here.
- **Decision records:** ADR-014 to ADR-018 are accepted. Five free packages came in with ADR-016.
- **Contract:** 2.5.0 with P3-00, 2.6.0 with P3-03.
- **Sample artifacts and private evidence:** the created files, complete output, screenshots and scripts are in the project's private folder.
- **Independent review:** ChatGPT reviewed the Phase 3 pull requests. Its [first review of this packet](https://github.com/RayyanAkbar-UI/AI-Hub/pull/39#issuecomment-8066636996), at `78fa8e4`, is a conditional pass without a blocking fault. It asked for more exact words about G3-3, G3-5, G3-7 and the kinds of evidence, and for a safer end of one test. All of that is done here.
- **Sources for the engine:** [Debian security tracker](https://security-tracker.debian.org/tracker/CVE-2025-69654), [NVD](https://nvd.nist.gov/vuln/detail/CVE-2025-69654). Read on 2026-12-25. Details of CVE-2025-69653 could not be read, so it counts as open as well.

## Recommended next steps

1. Rayyan decides about G3, about each part that was not built, and about the merge of this pull request.
2. Separately, and only if wanted: open the sample files in Microsoft Office, and test a Phase 3 build on the Windows 11 laptop.
3. Before any live beta: a way to settle held credits. Before any hosting: QA-06. Before the sandbox is used: the engine update, a user and a container of its own.

Phase 4 does not start without Rayyan's explicit approval.

## Founder decision

Rayyan decided on 2026-12-25, on a decision card in the project:

- **G3: conditional pass**, for simulated use on one computer, with the limits of this review.
- **QA-G3-01 to QA-G3-04 are closed.**
- **The parts that were not built** have their place:

| Part | Place |
| --- | --- |
| Custom instructions, temporary chat, export of a single conversation | Phase 4 |
| Pictures as input, reading and analysis of Office files and PDF, running code for a person | Wait for a real model, which is not approved. Running code also needs the engine update, a user and a container of its own. |
| Opt-in event counts (R17) | Before other people test |
| Editing created files, interactive pages | Later, without a date |

Pull request 39 was merged on the same day as `8d0e71b1b9f14497a744bd5c2d49fccbb1d2119b`. Its last checks, at `0b07982`, passed: 2,583 unit tests, 307 browser tests, 15 steps with the installed Windows app and 1 Rust test ([CI](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51787691227), [Windows app](https://github.com/RayyanAkbar-UI/AI-Hub/actions/runs/51787691344)). All checks on the merge commit passed as well.

The start of Phase 4 was a separate decision, on the same day.
