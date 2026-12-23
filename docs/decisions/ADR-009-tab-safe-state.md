# ADR-009 — Safe shared state for several tabs

Date: 2026-12-23
Status: proposed. It needs Rayyan's acceptance before P1-R2 is merged.
Owner: Coordinator

## Problem

QA-02 has three causes in the accepted code:

- The interface writes the whole message list from its own memory (`use-workspace.ts`), so the last tab to save replaces the work of the others.
- The reset counter (`generation` in `mock-client.ts`) exists only in the memory of one tab. No other tab can know that its data is out of date.
- The charge and the answer are stored in separate writes.

## Decision

### Stored state

1. **Persistent reset marker.** The stored state gets a random `epoch`. Every reset writes a new one in the same transaction as the empty state. It is random, not a counter, so clearing the browser's site data can never bring an old value back.
2. **The service owns messages.** The interface no longer sends message lists. Each change is a small edit of the current stored state, in one transaction:
   - Start: credit check, user message, conversation, and the cleared draft (see 8).
   - Completion: the charge and the answer together. There is never a charge without an answer, or a completed answer without a charge.
   - Stop: the partial answer, without a charge, as today.

### Work stays bound to its epoch

3. **The caller names the epoch.** `estimate`, `startRun` and `saveDraft` take the epoch of the state that was on the screen when the person acted. An estimate and a run keep that epoch until they end, also for stop and completion. The service never fills in or replaces an epoch.
4. **Every transaction compares it with the stored epoch.** If they differ, nothing is written and the call fails with the new error code `STATE_RESET`. A run ends as cancelled with reason `reset`. This check is the guarantee. It also holds for a tab that was asleep during the reset.
5. **Commit order decides every race.**
   - Completion commits first: the run completes in its own epoch, and the reset then deletes the result with everything else.
   - Reset commits first: the old completion is refused. No charge and no answer reach the new state.
   - Stop and completion use the same answer ID. The first commit wins and the second changes nothing. The reported job status follows the commit, not the button.
6. **Stable IDs make retries safe.** The interface creates `clientRequestId`. On its first use, the service creates the run ID, user message ID and answer ID, and keeps them for every retry. Duplicate calls share one pending start. A start whose user message is already stored, or a completion whose answer is already stored, succeeds without a second write or charge. Runs do not outlive their tab, so these IDs need no storage of their own.
7. **Async interface code checks before it shows anything.** Each callback keeps the epoch it started with and drops its result if the screen has moved to another one.
8. **A run never clears a newer draft.** Each draft edit has an `editId`, and a start names the edit it submits. The stored draft and the draft on the screen are cleared only if they still have that ID. Completion and stop never touch the draft. A refused start keeps the draft.

### Keeping tabs in step

9. **One queue per tab.** All reads and writes of a tab run one after another. The interface takes state only from `subscribeState`, which delivers snapshots in queue order. A slow, older read can therefore not overwrite a newer state, also within one epoch.
10. **Other tabs are told.** After each commit, the tab posts a signal without content on a `BroadcastChannel`. Other tabs then read the state again. They also do so on `visibilitychange` and `pageshow`. The signal only updates the screen and stops stale runs early. Correctness never depends on it.
11. **A new epoch replaces the whole screen in one step.** Messages, streaming text, draft, balance, run status and older notices of the previous epoch disappear together, and the new epoch is adopted in the same step. If the read fails, the tab shows the storage error and starts nothing.

### Language and theme after a reset

A reset returns the language to Bahasa Indonesia and the theme to dark, as the reset dialog already says. The choices stay in `localStorage`, separate from the task data.

- The resetting tab commits the new state, then removes both saved choices, then posts the signal.
- For an open tab, a missing saved choice means the default. It checks this when it adopts a new epoch, when the browser reports the removal, and on resume. A choice made after the reset is kept. If the browser blocks `localStorage`, the tab adopts the default once, with the new epoch.
- An ordinary language or theme switch does not change other open tabs, as today.
- The notice in the other tab therefore appears in Bahasa Indonesia, whatever language that tab used before. It is a code, not stored text, so it changes to English if the person switches.
- The notice uses the existing `role="status"` region and says that the demo data was deleted in another tab and, if so, that the running task was stopped. The page `lang` changes first. Keyboard focus stays where it is.

## Old and new code at the same time

The database version goes from 1 to 2. The browser itself then refuses every `open` from version 1 code with a `VersionError`. That covers its reads, draft saves, charges and resets, so version 1 can neither overwrite nor downgrade shared state. There is no exception for its reset.

- **Upgrade.** The data is converted inside the browser's exclusive upgrade transaction, once, with messages, draft and balance kept and a new epoch added. A version 1 write either commits before the upgrade and is converted, or fails after it.
- **Unreadable data** is left as it is and reported. As today, only a reset confirmed by the person replaces it.
- **Waiting.** Version 1 closes its connection when asked, after its current transaction. Version 2 waits for that for a limited time, then reports a storage error and changes nothing.
- **An old tab** shows its existing storage error for every action. Reloading can load the old code again while the old offline worker is active. Closing all tabs of the app and opening it again loads version 2. Until then the old tab may still show old text, but it cannot store it.
- **Later versions.** Version 2 also closes its connection when a newer version asks, and shows a localized notice to close all tabs.

A throwaway check in Chromium on 2026-12-23 supports this. With the accepted `state-store.ts` as the old client, 20 writes racing the upgrade were all converted, and a later read, a reset and a write after a reload each failed with `VersionError`. It tested the storage layer only. R2-23 to R2-25 test the finished clients.

## Contract changes, version 2.0.0

| Change | Reason |
| --- | --- |
| `LocalState.epoch` added, `LOCAL_STATE_VERSION` 2 | Persistent reset marker |
| `epoch` required in `estimate`, `startRun` and `saveDraft`, and returned in `Estimate` and `Job` | Work stays bound to its epoch |
| `saveState(patch)` replaced by `saveDraft` | Only the draft still belongs to the interface |
| `Draft.editId` added, and named by `startRun` | A run never clears a newer draft |
| `startRun` stores the user message, and the run stores its answer | One owner for messages |
| `subscribeState(listener)` added | One ordered source for the screen |
| `run.cancelled` reason `reset` and error code `STATE_RESET` added | The person sees the real reason, in both languages |

This is a major version under ADR-007, with a new frozen file `contracts.v2.json`. `contracts.v1.json` stays unchanged.

## Demo limits to accept

Each limit is tested, and each message to the person exists in both languages.

- The stored draft is shared, and the last edit wins. An open tab keeps the text on its screen until a reset.
- Reservations stay separate per tab. If two tabs compete for the last credits, one run can be refused at the end with the existing "not enough credits" message. It is not charged and its answer is not stored. The balance never goes below zero.
- Closing a tab during a run loses the unfinished answer. The question stays, and nothing is charged. A completed answer and its charge are never lost.
- An answer is listed directly after its own question, even if another tab added messages in between.

## Options not chosen

| Option | Why not |
| --- | --- |
| Signal between tabs only | A sleeping tab misses it, so old data could still return |
| Allow only one open tab | Blocks normal use, and a crashed tab could lock the app |
| Merge whole message lists | Cannot tell a deleted message from a new one |
| Version number inside the data only | Version 1 checks it when saving but not in its reset, so an old tab could still overwrite new data |
| Web Locks for a whole run | Tabs would wait for each other, and a reset would still need a stored marker |

## Rollback

Version 1 code cannot open version 2 data, on purpose. Reverting P1-R2 alone would therefore leave the app unusable on a device that already has version 2 data. A rollback is a new build that reads database version 2 or later. Nothing has been distributed, so today this only concerns development browsers, where clearing the site data is enough.
