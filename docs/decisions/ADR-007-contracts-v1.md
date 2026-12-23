# ADR-007 — Contracts v1

Date: 2026-12-23
Status: proposed
Owner: Coordinator

## Decision

`packages/contracts` defines contract version 1.0.0 with Zod. `schema/contracts.v1.json` is the frozen copy, and a test fails if the code drifts from it. After an approved change, raise the version and run `pnpm contracts:write`.

`AiHubClient` in `service.ts` is the only surface the interface may use. A lint rule stops any file except `main.tsx` from importing the mock client.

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

## Not included

HTTP request and response bodies, database tables, consent screens, invites and admin types belong to P2 and later. The mock service covers a normal run, cancel, quota, expiry and refusals. Timeout, rate limit, malformed event, approval and media scenarios belong to P1-01.

## Limits

- JSON Schema cannot express the cross-field rules, such as "a live model needs a price". Those exist only in the Zod schemas.
- Runs are held in memory. After a reload, an unfinished answer is lost but the prompt is kept.
- Two open tabs share one stored state. Credits stay correct, but the last tab to save wins for messages and drafts.
