# ADR-025 — Voice, schedules and media in detail

Date: 2026-12-26
Status: proposed. Accepted only if Rayyan says so, with the merge of each step of P5-02
Owner: MEDIA (P5-02), reviewed by COORD and QA

## Problem

ADR-023 fixes the rules for voice, schedules and media. This record says how step A of P5-02 follows them, and what ADR-023 leaves open. The part about media comes with step B. No screen uses any of this before P5-03.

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

| `details.reason` | Meaning |
| --- | --- |
| `superseded` | A later time of the schedule has come, so this one is missed |
| `already_decided` | The time is not open any more |
| `schedule_changed` | The time or the run does not fit what is stored now, or the schedule is off |
| `unknown_schedule`, `unknown_workflow` | Deleted in the meantime |
| `too_many` | A limit is reached |

### The watcher

`watchSchedules` looks at the clock every 15 seconds while a page is open. It reports open times and records missed ones. **It has no way to start a run.**

- A time can be answered if AI Hub was open when it came and no later time of the same schedule has come. Everything else is missed.
- Of several open tabs, one records what was missed. A tab that opens late does not take the question away from the tab that asks it.
- **Of the times that are missed in one write, for example since the last visit, the last 10 of each schedule are listed.** Older ones are not in the list, and they do not open again either. Otherwise one schedule could push all others out of the history.
- After a reload, a question that was on the screen counts as missed, unless the page keeps since when it is open and passes it on (`openSince`). P5-03 decides that.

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
- The caller passes the consent. Without it, not even the question about the language is asked. Until P5-03 decides otherwise, the page asks again each time it is opened and stores nothing about it.
- The microphone closes when the person lets go, after 60 seconds, and when the page is hidden or left. If the browser does not end by itself within 5 seconds, it is ended.
- If the person lets go before the microphone is open, it stays closed.
- The words are only the result of the call. A function adds them to the draft. Nothing is sent.

### Language packages

**AI Hub never downloads one.** This has a consequence that ADR-023 did not name. To protect privacy, a browser reports `downloadable` for a package that is already there, until the page itself has called `install()` for it ([source](https://developer.mozilla.org/docs/Web/API/SpeechRecognition/available_static)). So with today's rules, speech input can stay unavailable even on a computer that could do it.

The Chromium 159 of the tests answered `downloadable` for Bahasa Indonesia and for English on 2026-12-26. ADR-023 expected that Bahasa Indonesia is probably not available. Whether the package really loads and works was not tested, because that would be a download.

Whether the page may offer this download, after a clear question to the person, is a decision of its own for Rayyan. Until then, the page can only say that it is not available and why.

## Rejected

| Alternative | Reason |
| --- | --- |
| A package for time zones | The browser has all data already |
| Marking a time as missed after a fixed number of minutes | ADR-023 names only two reasons: AI Hub was closed, or nobody decided |
| Recording every missed time since the last visit | A daily schedule would fill the history of all others after a long break |
| Every tab records for itself | A new tab would end the question of an older one |
| The recognition with the prefix `webkit` if the new one is missing | It cannot promise that the sound stays on the computer |

## Limits

- One case of a used run ID stays unknown: a run that was made after the planned time, in another way than by this schedule, and then deleted. The runner makes a new random ID for every run, so only a faulty page could send it. The planned time still leads to one run at most.
- A clock that was set far into the future moves `openAfter` there if a time is decided or a schedule is saved meanwhile. The schedule then stays silent until that date. ADR-023 wants this, because `openAfter` never goes back. Deleting the schedule and creating a new one helps.
- The module trusts what the browser says about its voices and its recognition. It cannot check where the browser really works.
- Reading aloud and speech input were tested with a stand-in for the browser. No real voice and no real microphone was used, and nothing was tested on Windows.
- `available()` ends the page in the headless shell of Playwright, but not in full Chromium. Browser tests of P5-03 need the full one or a stand-in.

## Rollback

Revert the pull request. No screen uses the new parts before P5-03. Stored schedules stay readable, because their fields belong to contract 2.9.0.
