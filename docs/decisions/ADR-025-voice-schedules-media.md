# ADR-025 — Voice, schedules and media in detail

Date: 2026-12-26
Status: the parts about voice and schedules were accepted by Rayyan on 2026-12-26, with the merge of step A of P5-02 (PR 53), including two limits: only the last 10 missed times of a schedule are listed, and one case of a reused run ID stays unknown. The part about media was accepted by Rayyan on the same day, with the merge of step B (PR 56). The part “A question over a reload” was accepted by Rayyan on the same day, with the merge of step A of P5-03 (PR 57). The parts “Language packages” and “On the page” were accepted by Rayyan on the same day, with the merge of step B of P5-03 (PR 60)
Owner: MEDIA (P5-02), reviewed by COORD and QA

## Problem

ADR-023 fixes the rules for voice, schedules and media. This record says how P5-02 follows them, and what ADR-023 leaves open. The screens come with P5-03.

## Decision: schedules

### Which moment a planned time is

`packages/workflow` calculates it with the time zones of the browser, without a package. A planned time is **the first moment at which the clocks of the zone show the wanted time or a later one**. This one sentence covers every case of ADR-023:

| Case | Result |
| --- | --- |
| The clocks go forward over the time | The first moment after the gap |
| The time exists twice | The first one |
| A whole day is left out, as in Samoa on 30 December 2011 | Its time is the first moment of the next day |
| Two planned days have the same moment for this reason | One time, not two |

If a country changes its rules, the browser learns them with an update. Times that are not decided yet then move. A decided time stays decided.

### Who decides what

- The store (`packages/mock-client`, also used by the server page) checks everything in the transaction that writes, with its own clock: the time belongs to the schedule, it has come, it is open, the run is new and fits the stored workflow, input and cost. It ignores the `openAfter` and `decidedAt` that the page sends.
- **Only the last time that has come can be started or skipped**, by the clock of the transaction. An earlier one is refused, also if a tab still shows it and nobody has recorded it as missed yet.
- **Every write that moves `openAfter` also records what it passes over.** A decision stores the undecided times before it as missed, and so does saving a changed schedule for all times that have come. So no order of the tabs loses them.
- A run ID counts as used if a run with it is stored or a decided time names it. In addition, the run has to be made between the planned time and the present. A run of an earlier time of the same schedule is always older, so it cannot come back, even if it was deleted and its time has left the history.
- `create` of the workflow runner takes the planned time and stores the run with its decision in one write. `carryOn` then runs it like any other.
- If the store has no room for another run, the time stays open.
- **No tab undoes what another one has just done** (step A of P5-03). `setActive` switches the schedule that is stored in that moment and changes nothing else of it. It records missed times and moves `openAfter` like every save. If the schedule was deleted, it is refused, and if it already is on or off, nothing changes. The editor saves with `replaces`, the version that the person has seen. If another one is stored, nothing is saved, and the page shows that there is a newer version. Only then can the person replace it. The store makes `updatedAt` later with every change, also within one tick of the clock or after the clock was set back, so it names one version. A schedule that was deleted and then saved again begins anew, because nothing about a deleted one is kept.

| `details.reason` | Meaning |
| --- | --- |
| `superseded` | A later time of the schedule has come, so this one is missed |
| `already_decided` | The time is not open any more |
| `schedule_changed` | The time or the run does not fit what is stored now, or the schedule is off. When saving: another version is stored than the person has seen |
| `unknown_schedule`, `unknown_workflow` | Deleted in the meantime |
| `too_many` | A limit is reached |

### The watcher

`watchSchedules` looks at the clock every 15 seconds while a page is open. It reports open times and records missed ones. **It has no way to start a run.**

- A time can be answered if AI Hub was open when it came and no later time of the same schedule has come. Everything else is missed.
- Of several open tabs, one records what was missed. A tab that opens late does not take the question away from the tab that asks it.
- **Of the times that are missed in one write, for example since the last visit, the last 10 of each schedule are listed.** Older ones are not in the list, and they do not open again either. Otherwise one schedule could push all others out of the history.
- After a reload, a question that was on the screen counts as missed, unless the page keeps since when it is open and passes it on (`openSince`). The next part says how it does.

### A question over a reload

- When the page is left, it writes one entry into the `sessionStorage` of its tab: since when AI Hub is open, when the page was left, and the random number of the stored data. It holds nothing that the person wrote.
- The next page of this tab reads and deletes the entry. It uses it only for the same data, and only if the page was away for at most 30 seconds. Then the question comes back.
- Otherwise AI Hub counts as opened now, and the times before are missed. So a tab that the browser opens again later does not bring an old question back, and neither does a clock that was set back.
- A reset, a sign-out and another account make the entry useless, and the page deletes it. Without the entry, for example because the browser blocks this storage, a reload counts as opening AI Hub again.
- The page of one time follows the rule of the store and not `openSince`, so its link also works in a new tab. If two tabs show the same question, the store accepts one answer.

## Decision: voice

The module is `apps/web-demo/src/voice-*.ts`. It has no screens, stores nothing and writes nothing to the console.

### Reading aloud

- Only a voice with `localService` that speaks the language. It is looked up again before each part of a text and is always named, because without a name the browser would choose for itself.
- Voices can arrive after the page. The module waits up to 2 seconds for one.
- A text is read in parts of up to 200 characters, because some browsers end a long one early.
- It stops at once on request, when another text begins, and when the page is left.

### Speech input

- Before **every** start, the browser has to answer `available` for exactly this language with `processLocally`. Every other answer, an error or an unknown word means "not available", with its reason.
- A browser that does not know `processLocally` is refused, also if it has speech recognition. Setting the property there would change nothing, and the sound could leave the computer. The module also reads the property back before it starts.
- The caller passes the consent. Without it, not even the question about the language is asked. The page asks again each time it is opened and stores nothing about it.
- The microphone closes when the person lets go, after 60 seconds, and when the page is hidden or left. If the browser does not end by itself within 5 seconds, it is ended.
- If the person lets go before the microphone is open, it stays closed.
- The words are only the result of the call. A function adds them to the draft. Nothing is sent.

### Language packages

To protect privacy, a browser reports `downloadable` for a package that is already there, until the page itself has called `install()` for it ([source](https://developer.mozilla.org/docs/Web/API/SpeechRecognition/available_static)). Without that call, speech input can stay unavailable even on a computer that could do it. The Chromium 159 of the tests answered `downloadable` for Bahasa Indonesia and for English on 2026-12-26.

**Rayyan decided on 2026-12-26, 15:01 UTC, that AI Hub may offer the package after a clear question** (“Offer it, after a question”, on a card in the thread “Plan and coordinate Phase 5”). This is no approval to install anything on a certain computer. The page follows these rules:

- The question appears only after the person has chosen to speak, has agreed, and the browser has answered `downloadable`. It says that the browser downloads a file from its maker, that the size is not known, that no voice, text or data of AI Hub is sent, and that the maker can see the language and the internet address, as with any download.
- “Do not download” has the focus. Only a click on the other button calls `install()`, once, for the language of the page and with `processLocally`. Nothing repeats it. After a no, the question comes back only if the person chooses to speak again.
- Afterwards the page asks `available()` again. Only `available` counts as ready, whatever `install()` has said. The microphone stays closed until the person chooses to speak again.
- No test and no check calls the real `install()`. **Whether the package really loads and works was not tested.**

### On the page

- Reading aloud is at every stored answer and uses the voice of the page's language, because an answer does not say which language it has. An answer in the other language is read with the wrong voice. Choosing another answer ends the first one and reads the new one. An answer that leaves the screen only ends its own reading.
- The agreement to speak is kept in the memory of the page. It ends when the page is closed, with a sign-out and with a reset. `available()` is never called before it.
- The state of the microphone always stands below the question field and is announced. While the microphone is open, a label stays in view wherever the page is scrolled.
- The words are added to the text as it is when they arrive. A task that the person starts, another view, another conversation or project, another language, Escape and reading aloud close the microphone, and the words are forgotten, also if the browser delivers them later. What was said for one conversation never reaches another one.
- The local server sends no `Permissions-Policy`, so it does not block the microphone. The Windows app grants nothing by itself. If its browser cannot keep speech on the computer, the page says so there. This was not run on Windows.

## Decision: media

### What a task makes

| Format | Local server | Demo |
| --- | --- | --- |
| Image | 1 to 4 PNG files, drawn by `workers/media`: 1024 × 1024, 1024 × 1536 or 1536 × 1024 pixels. Without a choice, one square image | The prepared poster |
| Audio | One WAV file with tones, 16 bits, 16,000 samples a second, one channel, exactly as long as asked for | A prepared sound of 6 seconds |
| Video | A copy of the prepared video of 6 seconds | The prepared video |

- `workers/media` reads nothing that the person wrote, opens no connection and needs no package. The same request with the same time gives the same bytes.
- **Every file says that it is simulated.** An image has the label in large letters in a band of its own, and in its metadata. A sound has three short beeps at its start, every 10 seconds and at its end, and the label in its metadata. The prepared video shows its label all the time and has it in its title.
- Where a prepared file differs from what was asked for, the answer says so and says that the credits follow from the request. The page has to say it before the start as well (P5-03, step D).

### Cost and progress

| Format | Demo credits, besides the answer | Parts that the progress counts |
| --- | --- | --- |
| Image | 10 for each image | The images |
| Video | 20 for each started 10 seconds | One, because the file is prepared |
| Audio | 5 for each started 10 seconds | Each started 10 seconds |

Without a length, 10 seconds count. So a task without options costs as much as before. Nobody passes a cost: `planMedia` calculates it from the request, for the estimate, the start and the stored task. The estimate has one amount for all media, because the contract has no field for a number. The page names number and length beside it.

A part counts as finished when it is made. Before, the progress of a media task was four steps that meant nothing.

### All files or none

**A task stores all its files or none, and it costs nothing without the complete set.** If one of several images fails, if there is not enough room for all of them, or if the person stops the task before they are stored, there is no file and no charge, also not for the images that were already drawn. This follows ADR-018, which has the same rule for one file.

- The files are kept in memory until the answer is complete. Then `storeArtifacts` writes all of them with their `artifact.ready` events in one transaction, under the lock of the account. So a stop, a failure or the end of the server leaves no part of a set.
- The room is checked before the model is called, for the whole set before the answer, and again while storing.
- If the connection to the database breaks while storing, the server looks for the events of all files, as in ADR-018.
- As in ADR-018, this holds for simulated calls only. A real provider would want its money for each image, and then this rule has to be decided again.

Everything else is as for other created files: owner, export, deletion, and a preview in words that says what the file is. The names come from fixed texts and never from the prompt.

## Rejected

| Alternative | Reason |
| --- | --- |
| A package for time zones | The browser has all data already |
| Marking a time as missed after a fixed number of minutes | ADR-023 names only two reasons: AI Hub was closed, or nobody decided |
| Recording every missed time since the last visit | A daily schedule would fill the history of all others after a long break |
| Every tab records for itself | A new tab would end the question of an older one |
| The recognition with the prefix `webkit` if the new one is missing | It cannot promise that the sound stays on the computer |

## Rejected for media

| Alternative | Reason |
| --- | --- |
| Keep and charge the images that worked | The person gets less than they agreed to pay for, and has to work out what was charged. With simulated images, a new start costs nothing. |
| Store each image when it is ready | A stop would leave a part of a set, with or without a charge |
| A package for PNG or WAV | Both are small formats, and Node has the compression |
| A video of the wanted length | It needs an encoder, which would be a new package or program |
| Spoken words as the sign in a sound | They need a voice, which would be a new package or a recording |

## Limits

- One case of a used run ID stays unknown: a run that was made after the planned time, in another way than by this schedule, and then deleted. The runner makes a new random ID for every run, so only a faulty page could send it. The planned time still leads to one run at most.
- A clock that was set far into the future moves `openAfter` there if a time is decided or a schedule is saved meanwhile. The schedule then stays silent until that date. ADR-023 wants this, because `openAfter` never goes back. Deleting the schedule and creating a new one helps.
- The module trusts what the browser says about its voices and its recognition. It cannot check where the browser really works.
- Reading aloud and speech input were tested with a stand-in for the browser. No real voice and no real microphone was used, and nothing was tested on Windows.
- `available()` ends the page in the headless shell of Playwright, but not in full Chromium. Browser tests of P5-03 need the full one or a stand-in.

- The images are the same four simple pictures for every request, and every sound has the same melody. The length and the number are the only things that follow from the request.
- Four of the largest images need less than 150 KB of space. A sound of 30 seconds needs just under 1 MB of space.
- The page shows created images and sounds only as a download with a description in words, until P5-03 builds the preview.

## Rollback

Revert the pull request of the step. No screen offers the new parts before P5-03. Stored schedules stay readable, because their fields belong to contract 2.9.0. Stored images and sounds stay readable as well, because they are ordinary created files.
