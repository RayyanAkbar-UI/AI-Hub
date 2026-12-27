# ADR-024 — How the controlled browser works, what it refuses, and how a task is paused

Date: 2026-12-26
Status: accepted by Rayyan on 2026-12-26, with the merge of step B of P5-01 (PR 55). The use of `playwright-core` 1.63.0 in the local server was approved by Rayyan on the same day, before the merge.
Owner: AGENT (P5-01), reviewed by QA

## Problem

ADR-023 fixes the actions, the limits and the approval of a browser task. It leaves open how the browser is kept apart, how the server recognizes what it must refuse, what a person sees before something is sent, and how a pause is stored.

## Decision

### The parts

- `packages/orchestrator` reads the plan, asks for the approval and writes the report. It knows a browser only as an interface. `workers/agent` has the real one and is part of the local server only. So nothing of it is in the demo, the Windows app, the extension or the page of the server. `scripts/licenses.ts` fails if that changes.
- `playwright-core` 1.63.0 (Apache-2.0) controls the browser. It was in the lockfile before, for the tests. Its license and notice texts, also of the code inside it, are in `apps/api/THIRD-PARTY-NOTICES.txt`.
- **AI Hub downloads and installs no browser.** It uses Chrome, Edge or Chromium if one is installed in a usual place. Without one, the task is refused before anything is reserved (`browser_not_installed`).

### Kept apart

- Each task starts its own browser, without a window and with a new empty profile, and with the sandbox of the browser. The profile is deleted at the end. A stop, an error and the end of the server end the browser as well.
- The browser gets none of the settings of the server, such as its database addresses.
- **First lock:** the browser is told to open one address at a time. Only that one request is answered, from the practice site in memory. Every other request is refused, whatever it is.
- **Second lock:** all connections go to a proxy whose name leads nowhere, no name can be looked up, and connections that avoid a proxy are switched off. A test opens the first lock, switches scripts on and sees that nothing leaves. A control test sees that a real request would have been noticed.
- A link is never pressed. Its address is read as the page writes it, checked by the same rule as in research, and opened. The same is true for a form and for each redirect, up to 3.

### The plan

- The model proposes actions as JSON. A plan that cannot be read, or that has more than 12 steps, 4 screenshots or one form, is refused as a whole: half a plan is something that nobody has planned. The task fails as `PROVIDER_FAILED` and costs nothing.
- What needs an approval is decided by the engine, never by the model.
- The plan ends at the first action that was not done, also after a denial. The others are `skipped`, because they were planned for a page that is not there.
- Text of a page changes no step. It reaches the model only for the report, as marked data. The report is fixed text and claims with a passage that was read, as in research.

### What is sent, and what is refused

- The approval shows the destination, the button and **every** value, also those that the page hides, with the real name of each field. A form that is too large to be shown is refused.
- After the approval, the page, the form and its values have to be the same as before. What the browser then sends is compared once more with what was approved. If anything differs, nothing arrives.
- Signing in, passwords, codes, uploads, payments, purchases, transfers and deletions are refused, also with an approval. The rules read the real element, its whole form, the headings and the address, in Indonesian and English, and not the plan. **In doubt they refuse**, so a harmless form can be refused as well.
- **The name of a link, a field or a button is checked as the browser found it.** It can come from a picture or a style of the page. A button that shows no text, or another one than this name, is not asked about, because the approval could not say what it does. The value of a button counts as shown only for an `input` of the types submit, button and reset. Text that is transparent, too small or outside the button does not count. Words such as `hapus` and `pay` also count with their usual beginnings and ends, and a value that the page hides counts too (findings QA-G5-01, corrected on 2026-12-26).
- If the site does not answer in time, the form may have arrived all the same. The report says so (QA-G5-02).
- The 120 seconds count only while the browser works, and one action has 10 seconds.

### Screenshots

- A screenshot is stored at once as a created file (ADR-018), with its rules for room, export and deletion. If there is no room, the task fails before the browser starts.
- **A task that is stopped is cancelled, although its finished screenshots stay.** They belong to the person, who can delete them. This differs from a task whose purpose is a file.

### Pause

- `POST /runs/:id/pause` answers when the task stands still, before its next action or, in research, before its next stage. It is refused with `INVALID_INPUT` if the task waits for an approval, writes its report, or has ended. `POST /runs/:id/resume` lets it go on. Both can be repeated.
- The status `paused` and the events `run.paused` and `run.resumed` are stored in one transaction each. The database decides whether the person or the end of the 10 minutes came first. In the server, beginning a pause, going on and the end of the time take turns for each task. So going on is never lost while the pause is still being stored, and the end of an earlier pause does not touch a later one.
- The time of the whole task stands still during a pause. After 10 minutes the task is `cancelled` with the reason `timeout`, and costs only what was delivered.
- If the server is shut down during a pause, the task fails and costs nothing. After a crash its credits stay held, as for every open task (ADR-013).
- Migration `0005_paused_runs.sql` allows the status `paused`, for research and browser tasks only. It also adds the column `pause_expired`, which keeps why a task was stopped, also if the connection to the database was lost at that moment. If the person stops the task at the same time, the reason that is shown is the one that was stored first. Stored tasks get the value `false`.

## Rejected

| Alternative | Reason |
| --- | --- |
| Bring a browser along | A large download that needs updates of its own, and Rayyan has not approved it |
| Press links and follow the browser | The page would choose what is opened |
| Skip a failed step and go on | The next steps would act on a page that nobody has planned |
| Let the model say what is sensitive | Text of a page could change its mind |
| Undo screenshots after a stop | The person may have opened them already |

## Limits

- The rules for sensitive forms read words and properties of a page. They cannot understand every page, for example text inside a picture, a sentence next to the form that only describes a payment, a word that is not in the list, the description of a picture inside the form, a description for screen readers, the chosen entry of a list, a style that shows a text which is not part of a name, or a text on a button in the color of its background. The approval still shows every value. They are enough for the practice site and **not for real websites**, which need an independent security review and a stronger separation first (ADR-023).
- The browser runs as the same user as the server. An error in the browser itself is not contained by AI Hub.
- Rules that a company sets for its browsers on a computer apply here as well.
- If the server is ended by force, the profile of that moment can stay in the folder for temporary files. It holds only practice pages.
- Only the texts of a page are read. There are no scripts, so a page that needs them stays empty.
- Tested on Linux with Chrome. **Not tested on Windows or macOS.**
- While one tab carries a task, another open tab does not show its plan, pause or question. It shows them after the first tab is closed, and the stored log is the same everywhere (step C of P5-03).
- The page names every invisible character, such as `[U+202E]`, in what a page, a form or a model wrote: values, addresses, passages, claims and the text of a research or browser report, live and stored. Lines stay lines. The exported file names them in the text of a report, and replaces them by a space in its lists.

## Rollback

Revert the pull request. Before that, end every paused task. The migration can stay, because the older code never uses the new status.
