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

1. **Persistent reset marker.** The stored state gets a random `epoch`. Every reset writes a new one in the same transaction as the empty state. It is random, not a counter, so clearing the browser's site data can never bring an old value back.
2. **Every write checks the marker inside its transaction.** A write that began under another epoch changes nothing and fails with the new error code `STATE_RESET`. This check is the guarantee. It also holds for a tab that was asleep during the reset.
3. **The service owns messages.** The interface no longer sends message lists. Each change is a small edit of the current stored state.
   - Start: the credit check, user message, conversation and cleared draft are stored in one transaction.
   - Completion: the charge and the answer are stored in one transaction, once per answer ID. There is never a charge without an answer, or a completed answer without a charge.
   - Stop: the partial answer is stored without a charge, as today.
4. **Other tabs are told.** After each commit, the tab posts a signal without content on a `BroadcastChannel`. Other tabs then read the stored state again. They also do so when they become visible. The signal only updates the screen and stops stale runs early. Correctness never depends on it.
5. **The marker and the screen change together.** A tab adopts a new epoch only in the same step in which it shows the new state. An edit of old text can therefore not be saved under the new marker.

## Contract changes, version 2.0.0

| Change | Reason |
| --- | --- |
| `LocalState.epoch` added, `LOCAL_STATE_VERSION` 2 | Persistent reset marker |
| `saveState(patch)` replaced by `saveDraft(draft)` | Only the draft still belongs to the interface |
| `startRun` stores the user message, and the run stores its answer | One owner for messages |
| `subscribeState(listener)` added | The screen follows other tabs |
| `run.cancelled` reason `reset` and error code `STATE_RESET` added | The person sees the real reason, in both languages |

This is a major version under ADR-007, with a new frozen file `contracts.v2.json`. `contracts.v1.json` stays unchanged.

Version 1 data is upgraded in a write transaction at the first load. Messages, draft and balance are kept. A tab that still runs the old code cannot read version 2 and therefore refuses to save. Its reset writes version 1 data, which is upgraded with a new epoch, so older runs stay rejected.

## Behavior to accept

- The draft is shared, and the last edit wins. An open tab keeps the text on its screen until a reset.
- Reservations stay separate per tab. If two tabs compete for the last credits, one run can fail at the end. It is not charged and its answer is not stored. The balance never goes below zero.
- An answer is listed directly after its own question, even if another tab added messages in between.
- A reset returns every open tab to Bahasa Indonesia and the dark theme, because the reset already clears both settings.
- A tab that was closed during a run loses the unfinished answer, as today.

## Options not chosen

| Option | Why not |
| --- | --- |
| Signal between tabs only | A sleeping tab misses it, so old data could still return |
| Allow only one open tab | Blocks normal use, and a crashed tab could lock the app |
| Merge whole message lists | Cannot tell a deleted message from a new one |
| Web Locks for a whole run | Tabs would wait for each other, and a reset would still need a stored marker |

## Rollback

Revert the P1-R2 merge. Old code refuses version 2 data and offers a reset, so demo data on that device is lost. Nothing has been distributed, so no user is affected.
