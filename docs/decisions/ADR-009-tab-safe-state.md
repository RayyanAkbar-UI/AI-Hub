# ADR-009 — Safe shared state for several tabs

Date: 2026-12-23
Status: accepted by Rayyan on 2026-12-23, before the P1-R2 merge. Independent verification is P1-R3.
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

3. **The caller names the epoch.** `estimate`, `startRun` and `saveDraft` take the epoch of the state that was on the screen when the person acted. An estimate and a run keep that epoch until they end, also for stop and completion. The service never fills in or replaces an epoch. A start is refused if its estimate has another epoch, and a repeated start of an existing run reads the stored epoch first. Neither depends on this tab having noticed the reset.
4. **Every transaction compares it with the stored epoch.** If they differ, nothing is written and the call fails with the new error code `STATE_RESET`. A run ends as cancelled with reason `reset`. This check is the guarantee. It also holds for a tab that was asleep during the reset.
5. **Commit order decides every race.**
   - Completion commits first: the run completes in its own epoch, and the reset then deletes the result with everything else.
   - Reset commits first: the old completion is refused. No charge and no answer reach the new state.
   - Stop and completion use the same answer ID. The first commit wins and the second changes nothing. The reported job status follows the commit, not the button.
6. **Stable IDs make retries safe.** The interface creates `clientRequestId`. On its first use, the service creates the run ID, user message ID and answer ID, and keeps them for every retry. Duplicate calls share one pending start. A `clientRequestId` that is reused with a different payload is refused, as in version 1. A start whose user message is already stored, or a completion whose answer is already stored, succeeds without a second write or charge. The service itself repeats a failed completion once, because the first write may have been stored even though it reported a failure. Runs do not outlive their tab, so these IDs need no storage of their own.
7. **Async interface code checks before it shows anything.** Each callback keeps the epoch and the run it started with. It drops its result if the screen has moved to another epoch or run. This includes cleanup: an old run that ends late never clears the busy state, streaming text or notice of a newer run.
8. **A run never clears a newer draft.** Each draft edit has an `editId`, and a start names the edit it submits. The stored draft and the draft on the screen are cleared only if they still have that ID. Completion and stop never touch the draft. A refused start keeps the draft.

### Keeping tabs in step

9. **One queue per tab.** All reads and writes of a tab run one after another. The interface takes state only from `subscribeState`, which delivers snapshots in queue order. A slow, older read can therefore not overwrite a newer state, also within one epoch.
10. **Other tabs are told.** After each commit, the tab posts a signal without content on a `BroadcastChannel`. Other tabs then read the state again. They also do so on `visibilitychange` and `pageshow`. The signal only updates the screen and stops stale runs early. Correctness never depends on it.
11. **A new epoch replaces the whole screen in one step.** Messages, streaming text, draft, balance, run status, older notices, language and theme of the previous epoch are replaced together, and the new epoch is adopted in the same step. If the read fails, the tab shows the storage error and starts nothing.

### Language and theme after a reset

A reset returns the language to Bahasa Indonesia and the theme to dark, as the reset dialog already says. The choices stay in `localStorage`, but each one belongs to an epoch.

- **One key per epoch.** A choice is saved under a key that contains the epoch shown on the screen when the person chose, such as `ai-hub.locale.<epoch>`. A tab reads only the keys of the epoch it has adopted. No key means the default.
- **The reset is one commit.** The new epoch alone makes every older choice invalid. No second step has to succeed, so closing the tab right after the commit cannot bring an old choice back.
- **A choice made after the reset is safe.** It has its own key. A tab that is still in the old epoch writes only to the old key, and nothing deletes the key of a newer epoch.
- **Cleanup is optional.** When a tab moves to a new epoch, it removes the keys of the one epoch it has just left. If that does not happen, an unused language and theme name stay behind without effect.
- **Start.** The first screen waits for the epoch, at most one second, so that no old language flashes. If the state cannot be read, the tab uses the default language and theme, and a choice then lasts until the page closes.
- **Choices from version 1** have no epoch in their key. They count only in an epoch marked `origin: 'upgraded'`. The upgrade itself copies them into the keys of the new epoch, or writes the default if there is no valid choice. It does so inside the exclusive upgrade transaction, when no tab can know the new epoch yet, so the copy can never replace a newer choice. No tab writes such a copy later, and nothing else reads the version 1 keys. If the browser refuses the copy, for example because its storage is full, the default applies. Version 1 code that is still open can therefore not change them later. A reset creates an epoch without that mark, so they never return after a reset.
- **Blocked `localStorage`.** A choice then lives in the memory of the tab, together with its epoch.
- **A choice made before the state has loaded** has no epoch, so it is not saved. If the state still arrives, the choices of its epoch replace it.
- An ordinary language or theme switch does not change other open tabs, as today.

This replaces one rule of ADR-002 once P1-R2 is merged: the choice was stored under a single key and read before the first render. All other rules of ADR-002 stay.

The notice in the other tab appears in Bahasa Indonesia, whatever language that tab used before. It is a code, not stored text, so it changes to English if the person switches. It uses the existing `role="status"` region and says that the demo data was deleted in another tab and, if so, that the running task was stopped. The page `lang` changes first. Keyboard focus stays where it is.

## Old and new code at the same time

The database version goes from 1 to 2. The browser itself then refuses every `open` from version 1 code with a `VersionError`. That covers its reads, draft saves, charges and resets, so version 1 can neither overwrite nor downgrade shared state. There is no exception for its reset.

- **Upgrade.** The data is converted inside the browser's exclusive upgrade transaction, once, with messages, draft and balance kept and a new epoch added. A version 1 write either commits before the upgrade and is converted, or fails after it.
- **Unreadable data** is left as it is and reported. As today, only a reset confirmed by the person replaces it.
- **Waiting.** Version 1 closes its connection when asked, after its current transaction. Version 2 waits for five seconds, then reports a storage error and marks the request as abandoned. IndexedDB cannot cancel such a request, and it can still start when the old connection closes. An abandoned request therefore aborts its upgrade transaction as its first step, or closes the connection if no upgrade was needed. The data stays at version 1, unchanged. Signals and resume do not try again. Only the person does, by reloading. An upgrade that has already begun before the limit is not abandoned.
- **An old tab** can no longer store anything. It shows its existing storage error, or its general error when a task is started. Reloading can load the old code again while the old offline worker is active. Closing all tabs of the app and opening it again loads version 2. Until then the old tab may still show old text, but it cannot store it.
- **Later versions.** Version 2 also closes its connection when a newer version asks. Its next read or write then fails with the error code `APP_OUTDATED`, and the tab shows a localized notice to close all tabs. A signal or a resume causes such a read.

A throwaway check in Chromium on 2026-12-23 supports this. With the accepted `state-store.ts` as the old client, 20 writes racing the upgrade were all converted, and a later read, a reset and a write after a reload each failed with `VersionError`. A second check confirmed the abandoned upgrade: after the blocking connection closed, the late upgrade was aborted, the data was still version 1, and a new request then upgraded it. Both checks covered the storage layer only. R2-23 to R2-25 and R2-32 test the finished clients.

### A tab that sleeps while saving (finding P1-R3-A), examined 2026-12-24

An old tab that the browser freezes in the middle of a write holds up the upgrade in a newer tab. This was repeated with two full builds, database version 2 frozen by force and version 3 opened next to it.

| Case | Result |
| --- | --- |
| New tab while the old one is frozen | Blocked in 12 of 12 tries. After five seconds the app says that its storage is in use, and asks the person to close other AI Hub tabs and reload. |
| Old tab woken up, new tab reloaded | Still blocked in 6 of 6 tries, and the old tab stored nothing more in the 7 runs where that was measured |
| Old tab closed, new tab reloaded | Upgraded in 12 of 12 tries, with every message and the balance |
| Old tab frozen and woken up without a newer version | Went on saving in 4 of 4 tries |

Closing the connection differently in the old tab made no difference (4 of 4 still blocked), so the app cannot prevent it. The state is held by the browser until the old tab is closed. Chrome itself [does not freeze a page](https://developer.chrome.com/blog/freezing-on-energy-saver) whose IndexedDB connection blocks another one, so this needs a page that was frozen by force or by another program. Other browsers were not tested.

**Result:** no change to the product. Everything that was stored before stays, and the message names the step that helps. Only the one write that was unfinished when the tab was frozen is lost once that tab is closed. `tests/e2e/upgrade.spec.ts` checks the message and the recovery in both languages with a page that is really frozen. A later version may raise the database version.

## Contract changes, version 2.0.0

| Change | Reason |
| --- | --- |
| `LocalState.epoch` added, `LOCAL_STATE_VERSION` 2 | Persistent reset marker |
| `LocalState.origin` added, `new` or `upgraded` | Version 1 language and theme count only until the first reset |
| `epoch` required in `estimate`, `startRun` and `saveDraft`, and returned in `Estimate` and `Job` | Work stays bound to its epoch |
| `saveState(patch)` replaced by `saveDraft` | Only the draft still belongs to the interface |
| `Draft.editId` added, and named by `startRun` | A run never clears a newer draft |
| `startRun` stores the user message, and the run stores its answer | One owner for messages |
| `subscribeState(listener)` added | One ordered source for the screen |
| `run.cancelled` reason `reset` and error code `STATE_RESET` added | The person sees the real reason, in both languages |
| Error code `APP_OUTDATED` added | A tab with older code can ask to be closed. It was missing from the first draft of this table. |
| `cancel` resolves after the partial answer is stored, and fails if it cannot be stored | The returned job follows the commit |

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
