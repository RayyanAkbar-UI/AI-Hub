# ADR-016 — File renderers and isolated code

Date: 2026-12-25
Status: accepted by Rayyan on 2026-12-25, with the merge of P3-01 (PR 34)
Owner: ART (P3-01), reviewed by QA

## Problem

ADR-015 says that a model describes a file and AI Hub writes it. This record decides how the DOCX, XLSX, PPTX and PDF are written, which limits hold, and how prepared code runs apart from the rest. A plan can be hostile, because a model wrote it.

## Decision

### AI Hub writes the files itself, without a library for them

- `workers/artifacts` writes the parts of the Office files and the PDF directly, and packs them with the zlib of Node. A plan has few kinds of elements, the same request has to give the same bytes, and a test can check every part. The libraries that exist are either not maintained, bring many packages, or put times and random IDs into the file.
- Text gets into a file at one place for each format, which escapes it. There is no code that can write a macro, a script, an action, a link, an outside address or an attached file. The only fields are the page numbers of Word and the slide number of PowerPoint. The only embedded files are the workbooks that hold the data of the charts in a presentation.
- Text that begins with `=`, `+`, `-` or `@`, also behind spaces and also in a header, is stored as text and marked, so that Excel keeps it as text after a person edits the cell.
- Charts are charts of Office with their data in cells. A bar always begins at zero.
- A table that does not fit a slide goes on on the next one, with "(1/3)" behind the title. A row is cut between two lines of its text only if it is taller than a slide or a page. Nothing is left out.
- A file of mock mode has "Hasil simulasi. Tidak dibuat oleh model AI." or "Simulated result. Not made by an AI model." in the header of every page, on every slide and page of notes, and in the first row of every sheet. That row is repeated on every printed page.

### Formulas

| Case | Result |
| --- | --- |
| Division by zero, also by an empty cell, and the average of no numbers | `#DIV/0!` |
| Text in `+ - * /` | `#VALUE!`. Every formula of this kind asks each cell it uses for text, whatever the cell holds at first, because Excel would read "5" as a number, in a way that depends on the computer. So the rule also holds after a person changes text into a number or a number into text. |
| Text and empty cells in `SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT` | Passed over, as in Excel |
| A result that is too large or not finite | `#NUM!` |
| A cell with one of these faults in another formula | The fault goes on, except in `COUNT` |
| A number in the plan that Excel cannot hold (over about 1e308) | The plan is refused |
| A formula that depends on itself, also through other cells | The plan is refused |

A date is a number of days, as in Excel. A date before March 1900 is written as text, because Excel counts days wrongly before it.

### Limits, on top of `DOCUMENT_LIMITS`

| Limit | Value |
| --- | --- |
| Request as JSON, before it is parsed, and as an object, before it is checked | 4 MiB, 12 levels |
| Finished file | 10 MiB |
| PDF | 1,000 pages |
| PowerPoint, with the slides that continue a table | 200 slides |
| Largest plans, target | 20 seconds and 256 MB more memory. The test checks the time, and the memory was measured by hand. |

Over a limit there is no file, not a shorter one. The renderer pauses regularly, so a stop ends the work within a fraction of a second and the server keeps answering. Measured in Claude's cloud workspace, one run for each plan at the limits of the contract:

| Plan | Time | Longest pause of other work | Memory at the start and at most |
| --- | --- | --- | --- |
| Word | 0.4 s | 91 ms | 118 and 184 MB |
| PDF | 0.7 s | 87 ms | 117 and 203 MB |
| Excel, 8,000 sums of 2,000 rows | 2.3 s | 135 ms | 116 and 148 MB |
| Excel, 20,000 cells with text | 0.3 s | 164 ms | 117 and 149 MB |
| PowerPoint, 60 charts | 0.5 s | 54 ms | 118 and 152 MB |
| PowerPoint, 50 long rows of tables | 0.3 s | 47 ms | 118 and 146 MB |

### Fonts

- Office files name Arial and embed no font.
- The PDF embeds Noto Sans and Noto Sans Math, only with the shapes it uses. The font files are read once when the module loads. The license is in `workers/artifacts/FONT-LICENSE.txt`.
- The PDF shows Latin, Greek and Cyrillic letters and common signs. Any other character, for example an emoji or a Chinese or Arabic letter, is shown as a box, and the document says at its end that some characters cannot be shown. Copied text keeps the character.

### Isolated code

A prepared program is chosen by its name. It runs in two layers, and each alone already denies files, network, environment and processes:

1. **QuickJS inside WebAssembly.** The program has the language itself and four things from us: `inputNames`, `readText`, `writeText` and `print`. Files are texts in memory. No module can be loaded.
2. **A process of its own**, started for one run with an empty environment and the permission model of Node. It may only read the code of the engine. The caller kills it when it is stopped, when the time is over, and when it answers too much. What it answers is checked like any other input, and counts only if the process then ends without a fault.

| Limit | How it holds |
| --- | --- |
| Memory, 64 MiB | The WebAssembly memory of the engine has this maximum. Programs get 16 MiB less, so that they normally fail in an orderly way. The process of Node around it needs memory of its own, which is not part of this limit. |
| Time, 5 seconds | The engine stops the program and keeps its output. If the engine hangs, the caller kills the process 5 seconds later. |
| Output, input, files, length of the source | Checked before text is copied out of the engine, and again by the caller |

**What this guarantees:** the prepared programs of this repository cannot reach anything of the computer, and a program or an engine that breaks, hangs or runs out of memory never stops the caller.

**What it does not guarantee:**

- It is no approval to run code of a person or a model. That needs its own review and Rayyan's approval (ADR-015). No route and no screen leads to the sandbox, and the package exports no way to pass code.
- The engine is QuickJS 2025-09-13. Two crashes when its memory is full are known, CVE-2025-69653 and CVE-2025-69654. It could not be determined whether this build has the fixes, so they count as open. A crash ends one run with the reason `memory` or `error`. 72 attempts to fill the memory in different ways caused no crash.
- Node itself says that its permission model is no protection against hostile native code. It is the second layer here, not the only one.
- A program can read the clock and random numbers of its engine.
- The process has no own user, no limit for the processor and no container. This must change before foreign code is considered.

## New packages

| Package | Version | License | Published | Use |
| --- | --- | --- | --- | --- |
| `@fontsource/noto-sans` | 5.3.1 | OFL-1.1 | 2026-12-06 | Letters in the PDF |
| `@fontsource/noto-sans-math` | 5.3.1 | OFL-1.1 | 2026-12-06 | Signs in the PDF |
| `quickjs-emscripten-core` | 0.32.0 | MIT | 2026-02-16 | Engine of the sandbox |
| `@jitl/quickjs-wasmfile-release-sync` | 0.32.0 | MIT | 2026-02-16 | QuickJS as WebAssembly |
| `@jitl/quickjs-ffi-types` | 0.32.0 | MIT | 2026-02-16 | Needed by the two above |

None has an install script or a known advisory in the npm service. All are free. They belong to the local server and are not in the web demo or the Windows app.

## Rejected

| Alternative | Reason |
| --- | --- |
| `docx`, `exceljs`, `pptxgenjs`, `pdf-lib`, `pdfkit` | Four libraries with their own packages. `exceljs`, `pptxgenjs` and `pdf-lib` had no stable release for more than a year, and `docx` 9.21.0 was one day old. |
| LibreOffice or a browser as renderer | A large program to install and to keep apart, and other bytes with each version |
| `node:vm` | Node says that it is no isolation |
| QuickJS in the process of the server | An engine that breaks or hangs would stop the server |
| A worker thread | It shares files, network and environment with the server, and the network guard of the tests forbids it |
| The package `quickjs-emscripten` | Brings three more builds of the engine that nothing uses |

## Limits

- **Excel, PowerPoint and LibreOffice show the signs for thousands and decimals of the computer, not of the file.** A file in Bahasa Indonesia shows `Rp22,320,000` on a computer set to English. The sign of the currency and the names of months do follow the file. Text in Word, in tables of slides and in the PDF stays as the plan has it.
- Microsoft Office is NOT RUN. The files were opened with LibreOffice 24.2 and with PDF readers of Linux.
- A PDF has no tags for screen readers, no bookmarks and no right-to-left text.
- A chart has six colors. A pie with more slices repeats them.
- "The same bytes" holds for the same version of AI Hub and Node. Another version of zlib can pack differently.
- `DOCUMENT_LIMITS.totalChars` also counts the names of the kinds of cells, so a workbook holds about 8,000 to 10,000 formulas and not 20,000.
- Excel keeps the sheet name "History" for itself, in any case. A sheet with that name gets an underscore behind it, or more until the name is free. The reaction of Excel itself is NOT RUN.
- The sandbox was tested on Linux. On Windows it is NOT RUN.
