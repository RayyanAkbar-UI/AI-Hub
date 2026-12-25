# ADR-014 — Page for the local server

Date: 2026-12-24
Status: accepted by Rayyan on 2026-12-24, with the merge of P2-03, step C (PR 26). The changed deletion and its limit for older browser profiles: accepted on 2026-12-24 (UTC), with the merge of PR 28.
Owner: UX (P2-03, step C), reviewed by the Coordinator and QA

[ADR-015](ADR-015-files-projects-memory.md), proposed, moves projects, notes and the memory consent of this page from the browser to the local server. Until P3-02 and P3-03 are merged, this record describes the behavior.

## Problem

The local server (ADR-013) had no page of its own. A person needs one to redeem an invite, sign in, run a simulated task and see their credits. The web demo and the Windows app must stay as they are: offline, without an account and without any connection. Two people may use the page in the same browser, one after the other, and neither may see what the other wrote.

## Decision

### One server delivers page and API

- The page is a second build of `apps/web-demo`, stored in `apps/api/dist/page`. The local server delivers it from 127.0.0.1, so page and API have one origin.
- The policy of the page is `connect-src 'self'`. It is in the file and in the headers of the server. No setting can point the page at another address.
- There is no service worker, so an old page cannot stay in front of a new server.
- Both builds use the same interface, which knows only the `AiHubClient` contract. The new package `packages/server-client` implements it over HTTP. Only the entry file of the new build may import that package. Lint enforces it, and a test follows every import of the demo. It needs no new package from npm.

### Where data lives

| Place | Data |
| --- | --- |
| Server | Account, consent, runs, events with the simulated answers, estimates, credits |
| Browser, in IndexedDB | Conversations with questions and answers, projects, notes, and the list of runs that are not finished |
| Browser, in `localStorage` | Language, theme, whether the introduction was seen, and one note for each deletion that is not finished. The name of each setting holds the epoch of its account. A note holds the epoch of the account, the time and whether the server confirmed the deletion. |
| `HttpOnly` cookie | The session. No script can read it. |

- The server does not store questions, as ADR-013 says.
- Passwords, invites and the session never go into browser storage, the address or a log. A browser test searches for them.
- Credits come from the server only. The balance field in the stored state is not shown, counted or exported.

### Which epoch a request carries

There are two epochs, and they answer different questions.

| Epoch | Belongs to | Checked by | Protects against |
| --- | --- | --- | --- |
| Browser | One stored state in one browser. A reset gives a new one. | Every write, in the same transaction (ADR-009) | A tab that brings deleted conversations back |
| Account | One account on the server | The server, for every estimate and start | A page of one person that starts a task for the next one |

The interface knows only the epoch of the browser. The client compares it, sends the epoch of the account to the server, and translates the answer back. A reset in the browser therefore does not touch the account. It ends the runs of the old state and asks the server to stop them.

### How two people stay apart

- Each account has a database and a tab signal of its own in the browser, named after the epoch of the account. No code path reads one and shows it under another account.
- The page asks the server who is signed in, and does not remember it. A lock in the browser makes tabs take turns: signing in, signing out, redeeming and deleting wait until no other tab is between the question who is signed in and the use of its answer.
- When the session ends or changes, the workspace leaves the screen first. Then its client closes, and from then on it stores nothing. Other tabs follow through a signal.
- The language and the theme on the screen carry over to the entrance. Nothing else does.

### Starting and following a run

- The page stores the intended run before it sends the start. A start without an answer is repeated with the same `clientRequestId`, so the server charges it once.
- The question is stored after the server has accepted the run. If that fails, the page asks the server to stop the run and says that credits may have been used.
- One tab follows a run. It asks for the events after the last one it has, for as long as it takes. If the tab closes, the next one that opens continues.
- After a reload, a start whose answer is unknown is looked up. The page repeats it with an estimate ID that does not exist. The server looks for the request ID first, so it returns the run if there is one and otherwise refuses. This never starts a task late. If there is no run, the page says that the task did not reach the server.
- If the conversation was deleted in the meantime, the page stops the run.

### Export and deletion

- The export is one file with the data of the server and that of this browser.
- A deletion is noted first, then done on the server, and only after the server confirms it, in the browser. If the server refuses, both sides stay as they are.
- Without a stored note there is no deletion. The page reads the note back before it asks the server. If the browser cannot store it, for example because its storage is full or blocked, the page deletes nothing on either side and says why. If only the confirmation cannot be stored, the page still finishes the deletion. If that is interrupted as well, the note counts as unconfirmed.
- The database is created only when a workspace opens. At that moment the server has just named the account, and the lock keeps everybody from deleting it. Every later access fails if the database is gone, and the page asks the server again who is signed in.
- Every tab holds a lock of its own for the account that it shows, until it can store nothing more. The deletion in the browser needs that lock alone. So the other tabs close the account first, and nothing can write its data back afterwards. A tab that does not answer within 5 seconds keeps the data, and the page says so.
- The settings are found by the name of the account in their keys, so a state that cannot be read or was reset does not hide any.
- If one part cannot be deleted, the other is deleted anyway. The note is forgotten only when both are gone.
- Only the server's own answer to the deletion confirms it. If that answer is lost and the person is no longer signed in, the session may just as well have expired, so the page keeps the data and says that the deletion is not confirmed. A refused sign-in proves nothing either. The person can sign in, which shows that the account still exists, or delete only the data in this browser after a separate question.
- Each account has a note of its own, so several unfinished deletions do not affect each other. A confirmed one continues at the next visit. If the browser still does not delete the data, the entrance and the account page of whoever is signed in next say so and offer to try again. An unconfirmed one is shown at the entrance only.
- The page names what the server keeps, as listed in ADR-013.

## Tests

- `packages/server-client/test` runs the client against the real server and a temporary PostgreSQL, with lost answers, lost connections, several tabs and several people.
- `apps/web-demo/e2e-server` runs the built page in Chromium against the same server, in both languages. It also checks the built files and the policy.
- The browser tests of the demo stay unchanged.

## Rejected

| Alternative | Reason |
| --- | --- |
| A page from another port or address | It needs a wider policy, permission for another origin on the server, and a cookie that is sent across sites |
| Conversations on the server | ADR-013 keeps questions out of the database, and the demo already stores them safely for several tabs |
| Deleting the conversations at every sign-out | They exist nowhere else, so the person would lose them |
| One database for all accounts, with an owner on each record | One forgotten filter would show the data of somebody else |
| One epoch for both | A reset in the browser would need a new account, or the server could not tell two people apart |

## Limits

- Conversations stay in the browser after signing out, and they are not encrypted. Somebody who uses the same profile of the browser can read them with its developer tools. The page says so. Each person should have a profile of their own.
- Conversations do not move to another browser. Deleting the account does not reach data in other browsers, and the page says so.
- If the answer to a deletion is lost, the page cannot find out by itself whether the account was deleted. The server answers a deleted account and an expired session in the same way.
- Credits of a run with unknown usage stay held. The page shows and explains them but cannot release them, because the server has no route for that yet (ADR-013).
- The list of credit entries ends after the newest 100. The totals always cover everything.
- A run may start on the server although its question could not be stored in the browser. The page then stops it, but answers that were complete by then are charged.
- If a page closes exactly while its start is on the way, a look-up that is faster than the start finds nothing. The run would then finish without a visible answer. Its credits still show in the list.
- Invites and the pause of the beta have no screen. An administrator uses the API.
- A database that cannot be created when the workspace opens stays unavailable until the page is reloaded, even if the storage works again. The page says that it cannot open its storage, takes no text and offers to reload.
- Settings that the page stored before PR 28 have other names, and a deletion does not find them. Conversations are not affected. The page was not released before that, so development and tests use a clean browser profile. If an older profile ever has to be kept, a cleanup of the old names comes first.
- The page works only while the server runs. Only simulated models exist, and it must not be hosted.
