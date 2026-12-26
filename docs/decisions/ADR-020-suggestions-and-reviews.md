# ADR-020 — Suggested models, reviews, instructions and temporary runs

Date: 2026-12-25
Status: Rayyan accepted the parts about suggestions and reviews on 2026-12-25, with the merge of step A of P4-01 (PR 41). Rayyan accepted the parts about instructions and temporary chats on 2026-12-26, with the merge of step B (PR 44). Rayyan accepted the part "Agreeing to a new consent text" on the same day, with the merge of step B of P4-04 (PR 49).
Owner: Engine and server (P4-01), reviewed by QA

## Problem

[ADR-019](ADR-019-models-workflows-extension.md) decides what a suggestion and a review are. Building them raises a few questions that it leaves open: where the price of a model comes from, when the server checks a suggestion, how one model gets the answer of another, and how the text of a temporary run goes away without losing what it cost. This record adds no package from outside, no change of the contract and no cost.

## Decision

### One price list, with a price for each model

Until now every simulated answer cost 5 credits, and that was one constant. Now each model has its own price:

| Model | Tier | Credits for one answer |
| --- | --- | --- |
| Mock Model A | Balanced | 5 |
| Mock Model B | Balanced | 5 |
| Mock Model C | Economy | 2 |
| Mock Model D | Frontier | 12 |

- The names, tiers and prices are invented. All four models have the same abilities.
- The price that the page shows (`answerCharge`), the one that is reserved and the one that is charged come from the same list. The registry writes `answerCharge` itself, whatever the source of a model says about its price.
- A model that the list does not name is switched off as `missing_price`. It never gets the price of another one.

### The start checks the suggestion before anything is reserved

- The estimate and the start make the suggestion again with the list of that moment. If it names another model or none, they refuse with `INVALID_INPUT` and `details.reason = "suggestion_changed"`.
- A repeated start of a task that exists returns that task, even if the list has changed since. Otherwise a lost connection could make a running task look refused.
- The suggestion looks at the cost and never at the balance or the limit of the person. If the suggested model is too expensive, the task is refused with `QUOTA_EXCEEDED`, like for a model that the person chose. No cheaper one takes its place.

### An earlier answer reaches the next model as data

- `ModelCall.earlier` is a list of its own, with `role: "data"`, the stage and the text. The reviewer, the critique and the synthesis get it. The question stays as the person wrote it, and nothing of an answer becomes part of it.
- Only complete answers are handed on. If the critique fails, the synthesis gets the draft alone.
- No model learns which other models take part or why it was chosen.
- The adapter for Ollama refuses a call with a stage or an earlier answer, because it has no safe way to mark one yet. So reviews exist only in mock mode, like councils.
- This protects the structure. It does not guarantee that a real model ignores an instruction inside an answer.

### Charge and stored state of a review

A review follows the rules that exist for several answers. The demo and the server differ as before (ADR-013):

| What happens | Stored | Demo | Server |
| --- | --- | --- | --- |
| Both are complete | Both | Both charged | Both charged |
| The answer fails | The failed answer, no review | Nothing | Nothing |
| The review fails | The answer, and the review as failed | The answer | The answer |
| Stopped during the answer | The text so far, as stopped | Nothing | Nothing |
| Stopped during the review | The answer, and the review as stopped | Nothing | The answer |
| The server does not know the usage of a call | What is complete | Does not occur | Stays reserved, `UNKNOWN_USAGE` |

- `run.completed` names the first answer and not the review.
- An answer among several is stored from its `answer.started` event on. So a stop before the first word leaves an empty answer that is marked as stopped, and one that never began leaves nothing.
- The review has its own time limit. The limit of the whole task is the sum of both.

### Instructions follow the rules of notes

- They are stored under the `project_memory` consent, on the server in a table with row security. A withdrawal and the deletion of the account delete them. An ID that was deleted never comes back. The export has them.
- A person has 20 at most, and one default at most. A new default ends the old one in the same transaction. A database index guarantees this as well.
- The default is only a proposal for the page. A task gets instructions only if its request names them, and only its own person can name them.
- They are given as a whole, before attached files and notes, and count for the same 12,000 characters. `context.used` names them first. An adapter gets the text in `ModelCall.instruction`, apart from the question. The adapter for Ollama refuses it, because it cannot hand it over yet. Every call of a comparison, a council and a review gets it.
- If they are deleted while a task uses them, the task stops, as for a note. What it wrote so far stays as a stopped answer.
- The demo keeps them in the state of the browser and stops a task in the same way, without a charge.

### Agreeing to a new consent text

The consent of before does not cover instructions, so the page asks again with a new text. A person who agreed earlier must not lose notes and files for that.

- Agreeing to another text ends the consent before it and stores the new one, in one transaction that locks the account. The revision rises. Nothing is deleted, and a running task goes on. Both agreements stay in the record and in the export until the account is deleted.
- What was sent with the revision of before is refused, as after any change of the consent. So the page asks for a new estimate.
- A "no" to the new text sends nothing. The old consent stays, and so does what is stored. The page does not use that data in tasks until the person agrees, and withdrawing always works.
- The demo has done the same in the browser since Phase 1.

### The server deletes the text of a temporary run, not the run

The text goes at the first of three moments. None depends on the other two:

| When | How |
| --- | --- |
| The page has stored the last event in its memory | It sends `DELETE /runs/:id/content` |
| 9 minutes after the end of the run | The server looks every 20 seconds, so the limit of 10 minutes holds |
| The server starts | Before it takes requests, for every temporary run that has ended or was interrupted |

- **What stays is a list of what may stay** (`KEPT_EVENTS`): that the run and its answers began and ended, and what they used. Every other event is deleted, also a kind that a later version adds. A test goes through every kind.
- **A hash of the question is text too**, because whoever guesses the question could confirm it. The hash of the run is replaced by one of its own ID. Estimates of the same question are deleted with it. The hash of an estimate that was never started is replaced once it has expired, for normal tasks as well. The row itself stays until the next estimate, so that a late start still gets `ESTIMATE_EXPIRED`.
- The deletion, the new hash and `runs.content_deleted_at` are one transaction that locks the run. Reading events is one statement. So a page that reads meanwhile gets everything or `content_deleted`, and never a shortened answer that looks complete.
- Before the deletion, a lost connection continues after its last event as always. After it, events are refused with 409, `INVALID_INPUT` and `details.reason = "content_deleted"`.
- A repeated start is recognized by the person and the request ID. Before the deletion, another content is refused as always. After it nobody can compare, so the finished run is returned. In no case does it run or cost anything again.
- `DELETE /runs/:id/content` is refused for a run that has not ended and for one that is not temporary. Repeating it changes nothing.
- The export and the list of runs never contain the text of a temporary run, also before the deletion. The numbers of its events then have gaps, and only there. They still rise.
- Two functions of the database run with the rights of the owner, because the clean-up is for everybody. One returns only IDs, and the other returns nothing.

### A temporary chat is a variable of the page

- `packages/mock-client/src/temporary-chat.ts` holds it for both clients. It has the shape of a stored state, so questions, answers and versions follow the same rules, but the module knows no storage and no other tab. The interface gets it only through `AiHubClient.temporaryChat`.
- The first task begins it, and the next ones name its conversation. Anything else is refused.
- Ending it forgets it at once. Its tasks are stopped, and late answers get `JOB_CANCELLED` and cannot bring it back. The page of the server then has the server delete the text. If the server does not answer, ending still works, and the time limit does the rest.
- A reload, signing out, and a reset of the browser data, also in another tab, end it too. After a reload nobody can find a running task again. The server finishes it, charges it as usual and deletes its text.
- The demo stores nothing but the new balance. Because no stored answer can show whether that write worked, it is tried once, and a failure is reported as `UNKNOWN_USAGE`.

### With the request IDs of ADR-022

- A request ID names one task for ever, also between a stored question and a temporary one. Using it for the other kind is refused with `details.reason = "request_changed"`. A page of the demo that is opened later cannot know the IDs of an earlier temporary chat, because nothing of them is stored.
- A task of the demo that is found again after a reload names the instructions it was given, also if they are deleted now. If only its question was stored and the instructions are gone, it does not begin.
- On the server, a temporary task that is sent again after a reload is the same run. It costs nothing more and has no text.
- The server keeps for every run whether it was temporary, also after its text and the hash of its request are deleted. So a normal question never gets the run of a temporary one, or the other way round, on any page and at any time. What it can no longer tell after the deletion is whether a temporary request with the same ID has another question. It then returns the finished run, and nothing runs or costs anything.
- The page of the local server stores a normal question before it sends it ([ADR-014](ADR-014-server-page.md)). A refusal by the start would come too late: the text of a temporary question would have been in the storage for a moment, or for longer if the page closes. So the page asks `GET /requests/:id` first, while it holds the lock of this ID in the browser. It writes nothing until the server has allowed the ID. If the server cannot be reached, nothing is stored and nothing is sent.

## Rejected

| Alternative | Reason |
| --- | --- |
| The page works out the price from the tier | It could show another price than the one that is charged |
| Check the suggestion only for the estimate | The list can change between the estimate and the start |
| Write the earlier answer into the prompt | An instruction in an answer would look like the words of the person |
| Delete the whole temporary run | Its reservation and charge would refer to nothing, and a repeated start would run again |
| Send events of a temporary run without storing them | A lost connection would lose the answer that was paid for |
| A list of the events to delete | A new kind of event would stay by mistake |
| Mark a temporary chat in `LocalState` and leave it out when storing | One forgotten place would store or export it |

## Limits

- All answers stay prepared samples. The simulated reviewer reads nothing and says so in its text.
- With the four models of the list, a suggestion is always the same three models. Only the tests switch models off.
- No simulated model follows an instruction. The answer says so.
- Two browsers of the same person could use the same request ID at the same moment, once for each kind. The server then refuses one of them, but the normal question may have been stored for a moment. The page makes a new random ID for every question, so this needs a page that is changed on purpose.
- Backups and the log files of PostgreSQL itself are outside this record. Today there is no hosted database.
- Since P4-04 the page offers preferences, reviews, instructions and temporary chats. The text of the consent names instructions, with a new version.

## Rollback

Revert the pull request of the step. For step A, no stored data needs a change: a stored task with a review stays readable, because the stage `review` is part of contract 2.7.0. Migration 0004 of step B only adds to the database. The older server does not start with it, as with every newer migration, so a test database is created again.
