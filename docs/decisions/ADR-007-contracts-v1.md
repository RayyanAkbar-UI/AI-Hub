# ADR-007 — Contracts v1

Date: 2026-12-23
Status: accepted by Rayyan at G0 on 2026-12-23, including the limits documented here
Owner: Coordinator

## Decision

`packages/contracts` defines contract version 1.0.1 with Zod. `schema/contracts.v1.json` is the frozen copy, and a test fails if the code drifts from it.

`AiHubClient` in `service.ts` is the only surface the interface may use. A lint rule stops any file except `main.tsx` from importing the mock client.

## Versioning policy

After an approved change, raise `CONTRACT_VERSION`, run `pnpm contracts:write` and add a line below.

- Patch: a correction that only rejects data the contract already meant to forbid.
- Minor: a compatible addition, such as an optional field.
- Major: a removed, renamed or reinterpreted field, or a newly required one. It gets a new schema file.
- A page checks an answer strictly and refuses fields that it does not know. So a new field in such an answer, also an optional one, needs a request of the caller, or a new major version.

| Version | Change |
| --- | --- |
| 1.0.0 | First draft, commit `3116948`. Never merged. |
| 1.0.1 | QA correction. Every breakdown charge must match the kind of `worstCaseCharge`, and `toolCharge` must match the kind of `totalCharge`. No field changed. The frozen file now also lists cross-field rules in words. |
| 2.0.0 | Safe state for several tabs, frozen in `contracts.v2.json`. [ADR-009](ADR-009-tab-safe-state.md) lists the changes. `contracts.v1.json` stays as it was accepted. |
| 2.1.0 | Additions for the demo journeys. [ADR-010](ADR-010-demo-journeys.md) lists them. |
| 2.2.0 | Two error codes for P2-01, see below. No field changed. |
| 2.3.0 | Bodies of the local server's `/api/v1` and three error codes for P2-02, see below. No existing field changed. |
| 2.4.0 | The place of a new question and the decision about an action, for P2-03, see below. One optional field, no stored field changed. |
| 2.5.0 | Plans of documents, stored files, the library of projects and notes on the local server, and the event `context.used`, for Phase 3. [ADR-015](ADR-015-files-projects-memory.md) lists them. |
| 2.6.0 | `ArtifactPreview`, `GET /artifacts/:id/preview` and `FileStore.previewArtifact`, for P3-03, see below. No existing field changed. |
| 2.7.0 | Suggested models, the review of an answer, instructions, temporary chats, workflows and the handover from the browser extension, for Phase 4. [ADR-019](ADR-019-models-workflows-extension.md) lists them. |
| 2.8.0 | `cleanSelection`: the text and the title of a `SelectionHandoff` have no hidden or direction characters and no space at their ends, for P4-02. `SELECTION_STATE_ATTRIBUTE`: the page of AI Hub says whether it takes a selection. [ADR-021](ADR-021-browser-extension.md) has the reasons. |
| 2.9.0 | The cost of an answer in a stored message, research sources, the plan and the log of a browser task, a pause, options for media, and schedules, for Phase 5. [ADR-023](ADR-023-research-browser-media-schedules.md) lists them. With step A of P5-03, before any release, the store of schedules got `setActive` and the optional `replaces` of `save`, and with step C the store of workflows got the same `replaces` ([ADR-025](ADR-025-voice-schedules-media.md)). No stored data and no message changed, so the number stays. |
| 2.10.0 | Access that ends, the state of the budget, held credits, reserved request IDs, opt-in statistics and feedback on the local server, for Phase 6. [ADR-026](ADR-026-limits-access-privacy-live-adapters.md) lists them. No stored data of a browser changed. |
| 2.11.0 | `GET /feedback` with `OwnFeedbackList`, so that a person sees their feedback without the whole export. With `include=feedback-explanation`, the export also has the version and the language of the explanation of each piece of feedback. Without it, the export is as in 2.10.0. [ADR-026](ADR-026-limits-access-privacy-live-adapters.md) |
| 2.12.0 | Answers of a real provider under an approval, for Phase 7: requests of live mode on routes of their own, the state of an approval in micro-rupiah, held calls, and the optional `cutOff` of `run.completed` and of a stored message. Requests for simulated tasks stay limited to mock mode. No stored data changed yet, and nothing sends the new values before the parts are built. [ADR-027](ADR-027-bounded-real-calls.md) lists them. |
| 2.13.0 | Proposed with PR 77 (P7-07), in force only if the founder merges it. A stored answer of a real model that was stopped or failed keeps its `charge` if the cost is known. `cutOff`, simulated answers and answers of an unknown cost stay as they are. An older page refuses such a stored answer. [ADR-027](ADR-027-bounded-real-calls.md), section "Amendment of P7-07", has the reasons. |

### Error codes of 2.2.0

| Code | Meaning | Before |
| --- | --- | --- |
| `PROVIDER_FAILED` | The provider reported or caused a failure that no other code describes | `CAPABILITY_UNAVAILABLE`, shown as "not available yet" |
| `PROVIDER_INVALID_RESPONSE` | The provider sent something that breaks the contract, or a charge above the accepted estimate. The answer is not accepted, and nothing is charged. | `VALIDATION_FAILED`, shown as unreadable demo data with the advice to delete it |

`CAPABILITY_UNAVAILABLE` now always means that a model or function does not exist or is switched off, and `VALIDATION_FAILED` that stored data cannot be read. `retryable` is true for both new codes. It only allows the interface to offer another try. Nothing repeats a call on its own.

Events and jobs carry error codes, but they are not stored in the browser. The stored data and the database version therefore stay as they are, and an older tab can read them.

### Local server and error codes of 2.3.0

`packages/contracts/src/server.ts` has the request and response bodies. Estimates, jobs, run events and errors keep the schemas they already have. ADR-013 decides how the server works.

| Route | Request | Response |
| --- | --- | --- |
| `GET /models` | | `ModelList` |
| `POST /auth/invite/redeem` | `RedeemInviteRequest` | `Account` |
| `POST /auth/sign-in` | `SignInRequest` | `Account` |
| `GET /me` | | `Account` |
| `GET /me/data` | | `AccountExport` |
| `GET /credits` | | `CreditStatement` |
| `POST /estimates` | `CreateEstimateRequest` | `Estimate` |
| `POST /runs` | `CreateRunRequest` | `Job` |
| `POST /admin/beta/invites` | `CreateInviteRequest` | `CreatedInvite` |
| `POST /admin/beta/pause`, `GET /admin/beta/spend` | `PauseRequest` | `BetaSpend` |

- An account has an epoch, and estimates and runs carry the epoch that the client knows. Deleting the data of the account replaces it. A request with another epoch gets `STATE_RESET`, as in the browser.
- The new amounts are all in simulated credits. The shared `TaskRequest`, `Estimate` and `Job` can also describe other modes and real money, so the request bodies narrow them: `CreateEstimateRequest` and `CreateRunRequest` accept only mock mode, and with it only simulated credits. Local mode or live mode on the server would need a new contract version.
- The server refuses any other mode with `MODE_DISABLED` before it makes an estimate, a reservation or a run. P2-02 has to test this at the HTTP boundary and check that nothing was written.
- `AccountExport` has all content the server stores about a person: the account, the address, the consents, the runs with their events, which hold the answers, and the ledger. It leaves out the password hash and the sessions, because they sign the person in, and technical records without content: the used invite, the audit records, estimates that were not used, the hash of each request and the counter of sign-in attempts.
- A wrong address or password at sign-in gets `INVALID_INPUT`, because `NOT_SIGNED_IN` would ask the person to do what they just did.
- `ModelList.sources` says why a source has no models, for example because Ollama is not installed.

| Code | HTTP | Meaning | `retryable` |
| --- | --- | --- | --- |
| `NOT_SIGNED_IN` | 401 | Nobody is signed in, or the session has ended. `FORBIDDEN` now only means that a signed-in person lacks the right. | false |
| `RUNS_PAUSED` | 503 | An administrator has paused new runs for everyone. `MODE_DISABLED` still means that a mode is switched off. | true |
| `SERVER_FAILED` | 500 | The local server itself had a fault, such as a lost database connection. It does not say whether credits were charged. | true |

After `SERVER_FAILED`, the outcome can be unknown. A client repeats the request with the same `clientRequestId`, and the server answers with the run that already exists, so a repeat never makes a second reservation or a second charge. A reservation whose usage is unknown stays until it is settled. P2-02 has to test a repeat after a fault before, during and after the commit.

### Branches and decisions of 2.4.0

- `TaskRequest.parentId` is optional. It names the message that a new question follows. To edit a question, the interface sends the new text with the parent of the original question, or null if that was the first one. The original and its answers stay stored, and both questions then have the same parent. Without the field, a question follows the newest message, as before.
- The field needs a `conversationId` and excludes a `questionId`, which answers a stored question again. A message that is not in the conversation is refused with `INVALID_INPUT`. If the conversation itself is no longer stored, the question starts a new one, as before.
- Stored data keeps its form, because `Message.parentId` exists since 1.0.0. An older tab can read branches. It shows them one below the other.
- `POST /runs/:id/decision` takes a `DecideActionRequest` and returns the `Job`. It follows the rules of `decideApproval`: the same decision again changes nothing, and a different, late or unknown one gets `INVALID_INPUT`.

### Preview of 2.6.0

- `ArtifactPreview` is what a created file holds, as text to look at. It has at most 60 sections and as many characters as a plan. The renderer makes it from the same plan as the file, so nothing ever has to read the file.
- `isPartial` says that the file holds more. Large sheets are cut: a table of a preview has the 12 columns and 200 rows that every table of a document may have.
- `GET /artifacts/:id/preview` answers with it, and with `INVALID_INPUT` if the file does not exist for this person.
- It is not in `AccountExport`, because the file itself is.

## Changes to the draft in docs/04

| Change | Reason |
| --- | --- |
| Cost fields became `Charge` | Keeps simulated credits and money apart (ADR-003) |
| `TaskRequest.language` added | A task needs both language settings |
| Interface language left out of the idempotency payload | Switching language must not create a different task |
| `toolPolicy.requireApproval` can only be `true` | v1 has no way to skip approval |
| `Artifact.displayName` added | A download needs a name that is never used as a path |
| `Citation.sourceMode` added | Demo sources must be labeled |
| `Usage.providerRequestId` can be null | Mock runs have no provider |
| `LocalState` patches exclude the credit balance | Only the service may change credits |

## Reset

This section describes version 1. ADR-009 replaces it for version 2.

`resetState` clears estimates, runs, request IDs and reservations from memory before it writes the fresh state. A run that was in progress ends as cancelled, and cannot store a charge afterwards. An estimate or start that was waiting fails with `JOB_CANCELLED`. The screen blocks new runs and draft edits until the reset is stored.

## Not included

HTTP request and response bodies, database tables, consent screens, invites and admin types belong to P2 and later. The mock service covers a normal run, cancel, quota, expiry and refusals. Timeout, rate limit, malformed event, approval and media scenarios belong to P1-01.

## Limits

- JSON Schema cannot express the cross-field rules, such as "a live model needs a price". The frozen file lists them under `crossFieldRules`, and only the Zod schemas enforce them.
- `usage.reported` events do not carry the run mode, so the client must compare the charge kind with the run it started.
- Runs are held in memory. After a reload, an unfinished answer is lost but the prompt is kept.
- Several open tabs share one stored state, but each has its own memory:
  - Each charge is applied to the latest stored balance, but reservations are per tab. If two tabs compete for the last credits, one run fails when it is charged. The balance never goes below zero.
  - The last tab to save wins for messages and drafts.
  - A reset cancels runs in its own tab only. A run in another tab can still charge the new balance, and that tab can save its old messages again. Close other tabs before a reset. Fixing this needs a message between tabs and belongs to P1.
  - These three points describe version 1. Version 2 replaces them.
  - Tracked as QA-02 in the [decision list](README.md#fixed-defects). It is fixed and closed. [ADR-009](ADR-009-tab-safe-state.md) has the design.
