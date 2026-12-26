# ADR-023 — Research, a controlled browser, media, voice and schedules

Date: 2026-12-26
Status: accepted by Rayyan on 2026-12-26, with the merge of P5-00 (PR 52). The part "How research is built" was accepted on the same day, with the merge of step A of P5-01 (PR 54).
Owner: Coordinator (P5-00), reviewed by QA

## Problem

Phase 5 adds what R12 to R15 need: a research report with sources, a browser that AI Hub controls, media and voice tasks, and planned workflows. These are the first tools that could act outside AI Hub, so their limits have to be fixed before anybody builds them.

This record fixes the shared contract 2.9.0 and the rules. Several threads build on it. Rayyan approved simulated AI only, on one computer, at Rp0. **No real website, no provider, no spending, no hosting and no installation is part of it.**

## Decision

### Rules for every tool

- A model only proposes typed data. Fixed code outside the model decides what is allowed, and no text of a model, a page or a question can change these rules.
- Text from a page is data. It never becomes an instruction, an address to open, or an approval.
- Every tool has a limit for its steps, its size and its time. Reaching a limit ends the work in a way that the person can see.
- What the page shows about a tool comes from what the tool did, not from what the model says about it.

### Research

- The engine searches a small library of prepared practice pages. Their addresses end in `.example`, a name that never leads to a real website. Some pages contain attacks on purpose. **There is no code that opens a connection for research.**
- Limits: 3 searches, 8 sources, 3 redirects, 256 KiB for each source, 60 seconds, 12 claims.
- An address is checked before it is opened and again after every redirect: only `http` and `https`, no name or password in it, no private, local or special address in any notation, and only a host of the library.
- **A claim must quote a passage that was really read, character by character.** Otherwise it is dropped, and the report says how many were dropped. A citation keeps the passage and its hash.
- Every source that was looked at is listed with its outcome: used, not used, blocked or failed, with the reason. If nothing fits, the report says so and claims nothing.
- The checks prove that a passage was in the source. They do not prove that the source is right.

### How research is built (P5-01, step A)

- Research is a module of `packages/orchestrator` and not `workers/agent`: the demo runs it inside the browser, where there is no worker, and it only reads pages from memory. `workers/agent` is for the browser of step B.
- **The model proposes twice, both times as JSON:** first searches, then claims with an address and a passage. It gets the pages as `sources` with the role `data`, apart from the question. The engine never reads a page for anything but its text, title, type and redirect.
- **The report is written by fixed code.** It holds fixed sentences and the claims that were checked, and no free text of the model. So nothing without a source can get in between. A prepared conclusion, which the demo showed before, is gone for that reason.
- Only a plain address passes: `http` or `https`, then exactly a host of the library in ASCII letters, then the path. The rule does not list what is forbidden, so a new notation for a private address is not a gap. An address with a port, even the usual one, is refused. The same holds for a redirect: whatever names a host is checked as it is written, before a parser can change it. Only a path without a host is completed with the host of its page.
- A passage has at least 20 and at most 1,000 characters. Shorter ones are in almost every text. The address, the title and the hash of a citation come from what was read. Its address is the one behind all redirects, while `source.checked` names the address that the search gave.
- Sources above the limit, and those that were not opened when the 60 seconds were over, are `blocked` as `limit_reached`. The page that was open at that moment is `failed` as `timeout`. The 60 seconds are for reading all sources. For the two calls of the model, its own limit of silence counts.
- **Searches and claims above their limits have no address**, so they cannot be a `source.checked`. The report says how many there were. A search can name at most 10 addresses. Further ones are not looked at and not listed.
- If nobody can read a proposal, the task fails as `PROVIDER_FAILED` and costs nothing. If the model fails after reading, the sources are still listed, as not used. After a stop, only what was told before it is stored.

### Controlled browser

- `workers/agent` starts a separate Chromium on the local server, headless, with a new empty profile for each task. It does not touch the browser of the person, their sign-ins, files, screen, mouse or keyboard.
- **The network is closed twice.** Every request is answered from the practice pages in memory, and everything else is refused. In addition, the browser gets a proxy address that leads nowhere, so that a request that escapes the first rule fails as well. Scripts of pages, service workers, downloads, popups and permissions are off.
- Without a browser on the computer, the task is refused with `CAPABILITY_UNAVAILABLE` and `details.reason = "browser_not_installed"`. AI Hub downloads and installs nothing.
- The only actions are those of `BrowserAction`: open, read, follow a link, fill a field, take a screenshot, submit. A target is a visible name and has to fit exactly one element. There are no selectors and no scripts.
- The plan is sent before the first action, with at most 12 steps. It cannot grow while it runs. The person can pause or stop at any time.
- **Submitting always waits for an approval** that shows the action, the destination and every value that would be sent. If the page or a value differs when the approval arrives, nothing is sent. No answer in time counts as no.
- Signing in, passwords, uploads, payments, purchases, transfers and deletions are refused, **also with an approval**. The rules decide this from the real element on the page, not from the plan.
- Limits: 4 screenshots, 120 seconds without pauses and approvals. Screenshots are created files of the person, counted in their storage and deleted like any other.
- The browser worker uses `playwright-core`. It is already in the lockfile for the tests (Apache-2.0). To use it in the server makes it a part of the product, so P5-01 had to ask Rayyan separately. Rayyan approved it on 2026-12-26. ADR-024 describes how the browser works.
- The demo and the Windows app have no server and keep their prepared simulation, with its label.

### Pause

- Research and browser tasks can be paused before their next action. The status is `paused`, and nothing happens until the person goes on. After 10 minutes the task ends as `timeout`.
- The reservation of the credits stays during the pause. A task that waits for an approval cannot be paused, because it stands still already.
- If the server ends during a pause, the task ends as every other open task does (ADR-013).

### Media

- A person chooses image, video or audio, the number of images (up to 4) and their shape, or the length (up to 30 seconds). The cost follows from these choices and is shown before the start.
- `workers/media` creates files with code, without a model: simple pictures and tones that say in the file itself that they are simulated. A video is the prepared sample.
- Progress counts finished parts. It is never a guess. Stopping a task ends it, and an unfinished file is not kept.
- Finished files are created files, as in ADR-018. The demo shows prepared samples.
- Changing or enlarging pictures is not part of this. It needs a real model.

### Voice

- **Nothing that is said may leave the computer, and nothing is recorded or stored.**
- Reading aloud uses only voices that the browser marks as local (`localService`). If there is none for the language, the page says so.
- Speech input is offered only if the browser confirms that it can recognize this language on the device (`processLocally`). AI Hub always sets this and never falls back to the normal recognition, which can send the sound to a company. The microphone opens only after the person has read this and agreed, and only while they hold the recording open.
- What was recognized goes into the question field. The person reads and sends it.
- **According to the sources below, Chrome recognizes speech on the device since version 139, and Edge tests it without Bahasa Indonesia.** So speech input in Bahasa Indonesia is probably not available today. The page then says that it is not available and why. It is not a promise of AI Hub.
- AI Hub does not download a language package by itself. If the browser offers one, the person decides.

### Schedules

- A schedule names a saved workflow, its input, a time of day, a time zone and once, daily or on certain weekdays. The page shows the next times before it is saved.
- **A schedule never starts anything.** While AI Hub is open and a time has come, the page asks: run or skip. To run it, the person sees the dry run and accepts its cost, as always. That is the approval that R15 asks for.
- If AI Hub was closed, the time is listed as missed. It is not caught up. There are no messages of the operating system.
- **Each planned time is decided once, for good.** A schedule keeps `openAfter`: only a time after it is open. Every decision moves it to the decided time, and saving moves it to the present. It never goes back, whatever an old tab, an edit, another time zone or a changed clock says. The list of decided times is only a history, so a time does not open again when its entry is dropped.
- The decision, the new `openAfter` and the new run are one write, made only if `isOpenDecision` accepts it: a new run of exactly the stored workflow and input, with exactly the simulated cost that the person accepted.
- A time that does not exist because the clocks go forward moves to the first moment after the gap. A time that exists twice counts once, the first time.
- Limits: 10 schedules and the last 200 decided times. Deleting a workflow deletes its schedules. They stay in the browser like the workflows, and are part of the export.

### Cost of each answer

- `Message.charge` is what an answer cost. For a task with one answer it includes the tool. The page shows it at each stored answer and writes it into the download of a conversation.
- Only a complete answer can have it, and its kind fits the mode of the answer. The page shows simulated credits only and never turns another kind into zero.
- It is stored only if the whole task is complete. A task that failed or was stopped shows no cost at its answers. On the server such a task can still cost something, which the notice at its end and the list of credits show.
- The server page takes it from the events of the server and calculates nothing itself. Answers from before this version have no cost, and the page does not claim one.

### Contract 2.9.0

| Area | New |
| --- | --- |
| Messages | `Message.charge`, the parts `source_check` and `browser_step`, `Citation.excerpt` |
| Research | `SourceCheck`, `RESEARCH_LIMITS`, the event `source.checked` |
| Browser | `BrowserAction`, `BrowserPlan`, `BrowserStepResult`, `BROWSER_LIMITS`, the events `browser.planned` and `browser.step`, `fields` in `tool.approval_required` |
| Pause | The status `paused`, the events `run.paused` and `run.resumed`, `AiHubClient.pause` and `resume`, `POST /runs/:id/pause` and `/resume` without a body |
| Media | `TaskRequest.media`, `MEDIA_LIMITS`, the format `audio` |
| Schedules | `Schedule`, `Occurrence`, `isOpenDecision`, `SCHEDULE_LIMITS`, `AiHubClient.schedules`, two lists in `LocalState` |

Every new field is optional or has a default, and data from before is read with empty lists. **Until its part is built, a task with `media` or `audio` is refused** with `CAPABILITY_UNAVAILABLE`, and the page does not offer it. The other parts are absent, and nothing sends the new events. No package is added.

As before, an older tab cannot read what newer code has stored (ADR-010).

## Order of the work

| Task | Builds | After |
| --- | --- | --- |
| P5-01, step A | Research | P5-00 |
| P5-01, step B | The browser and the pause | step A |
| P5-02, step A | Voice and schedules | P5-00 |
| P5-02, step B | Media | P5-01, step A |
| P5-03 | The screens for all of it | the step that each screen needs |
| P5-04 | Independent check for G5 | all |

Never more than two at once.

## Rejected

| Alternative | Reason |
| --- | --- |
| Research on real websites | Not approved, and it needs its own rules for access and copyright |
| The browser of the person | It has their sign-ins and data |
| An approval that allows signing in or paying | Too much depends on one click, and nothing here needs it |
| Speech recognition without `processLocally` | The sound could go to a company |
| A speech model that AI Hub brings along | A large package of its own, to be decided separately |
| Starting a planned workflow without a question | It would spend credits while nobody looks |
| Schedules on the local server | It would store prompts, against ADR-013 |

## Limits

- All answers stay prepared samples. A report shows how sources are handled, not what is true about its subject.
- The practice pages are invented, and so are the companies in them. A real website behaves in more ways than they do.
- A separate browser is not a complete wall. Before AI Hub may open a real website, the worker needs a user and a container of its own and an independent security review.
- A schedule works only while AI Hub is open.
- Which voices and languages exist depends on the browser and the computer. This was not tested on Windows.

## Sources

Read on 2026-12-26: [processLocally](https://developer.mozilla.org/docs/Web/API/SpeechRecognition/processLocally), [recognition on the device in Chrome](https://groups.google.com/a/chromium.org/g/chrome-ai-dev-preview-discuss/c/Rlyc2uAsFCY), [speech recognition in Edge](https://learn.microsoft.com/en-us/microsoft-edge/web-platform/speech-recognition-api), [localService](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesisVoice/localService), [network](https://playwright.dev/docs/network) and [service workers](https://playwright.dev/docs/service-workers) in Playwright.

## Rollback

Revert the pull request. Nothing uses the new parts until P5-01 to P5-03 are merged, except the cost of an answer. Answers that were stored with a cost cannot be read by the code from before.
