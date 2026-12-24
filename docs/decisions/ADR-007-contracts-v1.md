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

| Version | Change |
| --- | --- |
| 1.0.0 | First draft, commit `3116948`. Never merged. |
| 1.0.1 | QA correction. Every breakdown charge must match the kind of `worstCaseCharge`, and `toolCharge` must match the kind of `totalCharge`. No field changed. The frozen file now also lists cross-field rules in words. |
| 2.0.0 | Safe state for several tabs, frozen in `contracts.v2.json`. [ADR-009](ADR-009-tab-safe-state.md) lists the changes. `contracts.v1.json` stays as it was accepted. |
| 2.1.0 | Additions for the demo journeys. [ADR-010](ADR-010-demo-journeys.md) lists them. |
| 2.2.0 | Two error codes for P2-01, see below. No field changed. |

### Error codes of 2.2.0

| Code | Meaning | Before |
| --- | --- | --- |
| `PROVIDER_FAILED` | The provider reported or caused a failure that no other code describes | `CAPABILITY_UNAVAILABLE`, shown as "not available yet" |
| `PROVIDER_INVALID_RESPONSE` | The provider sent something that breaks the contract, or a charge above the accepted estimate. The answer is not accepted, and nothing is charged. | `VALIDATION_FAILED`, shown as unreadable demo data with the advice to delete it |

`CAPABILITY_UNAVAILABLE` now always means that a model or function does not exist or is switched off, and `VALIDATION_FAILED` that stored data cannot be read. `retryable` is true for both new codes. It only allows the interface to offer another try. Nothing repeats a call on its own.

Events and jobs carry error codes, but they are not stored in the browser. The stored data and the database version therefore stay as they are, and an older tab can read them.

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
