# API and Data Contracts (v1 proposal)
COORD owns packages/contracts and versioned API schema. Validate via runtime schema library selected in P0. Use UUIDs, ISO-8601 UTC timestamps, request IDs, integer monetary units (IDR micro-units or integer IDR ceiling; choose one consistent documented unit), never client-controlled cost.

## Core types
- RunMode = mock | local | live.
- Capability = text | reasoning | image_input | file_input | tools | image_output | video_output | audio_in | audio_out | search | computer | code.
- ModelDescriptor: id, provider, displayName, mode, capabilities[], contextLimit, maxOutputTokens, priceVersion|null, enabled, unavailableReason|null. Mock entries may display synthetic names only. Model ids from real provider metadata only.
- Message: id, conversationId, role(user/assistant/tool/system), contentParts[] (typed text, attachmentRef, citationRef, toolCallResult), createdAt, parentId|null, modelId|null, mode, ending? (stopped/failed), charge? (absent means not known here, never zero; together with ending only in live mode, see ADR-027).
- TaskRequest: clientRequestId, projectId?, conversationId?, modelId, mode, taskType, prompt, attachmentIds[], memoryScope, maxCostIdr, maxOutputTokens, toolPolicy. Server validates bounded sizes.
- Estimate: estimateId, priceVersion, currency IDR, worstCaseCostIdr, expiresAt, limits, featureFlags, breakdown[], warnings[].
- Usage: providerRequestId, reportedAt, input/output/reasoning/cached counters where available, tool charge, normalizedCostIdr, priceVersion, status(estimated/confirmed/unresolved). Do not double-count provider-reported reasoning already included in output.
- Job: id, ownerId, type, status, progress?, timestamps, estimateId, reservationId?, resultRefs[], error?, cancelRequested.
- Artifact: id, ownerId, jobId, mime, extension, hash, sizeBytes, storageKey, sourceMode, createdAt. Never trust original filename as path.
- Citation: id, sourceUrl, title, retrievedAt, excerptBoundary/hash, linked claim. Only actual retrieved or demo fixture references labeled mock.
- Error: code, humanMessage, requestId, retryable, safe details. Error codes: INVALID_INPUT, FORBIDDEN, MODE_DISABLED, CAPABILITY_UNAVAILABLE, QUOTA_EXCEEDED, ESTIMATE_EXPIRED, RATE_LIMITED, PROVIDER_TIMEOUT, JOB_CANCELLED, VALIDATION_FAILED, UNKNOWN_USAGE. Codes added since are in ADR-007 and ADR-009.

## Provider adapter
listModels() -> descriptor[]
estimate(request, pricingSnapshot) -> Estimate
stream(request, AbortSignal) -> AsyncIterable<Event>
startJob(request) -> provider job/result
pollJob(providerId) -> normalized status
cancelJob(providerId) -> cancellation confirmation or unsupported
getUsage(providerId) -> Usage | unresolved
All adapters implement declared supported subset; unsupported returns typed error. Mock adapters must cover deterministic success, timeout, quota, malformed event, cancellation, rate limit, partial results. Local adapter may report token count when available, zero vendor billing, separate estimated compute resource use.

## HTTP /api/v1 (live/local server)
| Method path | Purpose / controls |
|---|---|
| GET /models | authorized registry; disabled capabilities/reasons |
| POST /auth/sign-in; POST /auth/sign-out | rate limited; session cookie |
| POST /auth/invite/redeem | single-use hashed invite, rate limited, expiry |
| GET /me | account status, consent, mode, credits |
| GET /library | projects, notes, file list and memory consent of the person, without file content |
| POST /projects; DELETE /projects/:id | owner scope, IDs chosen by the page |
| PUT/DELETE /projects/:id/notes/:noteId | owner scope, needs the memory consent |
| PUT/DELETE /instructions/:id | custom instructions, owner scope, needs the memory consent, 20 at most (ADR-020) |
| PUT /consents/project-memory | grant or withdraw; withdrawing deletes notes, instructions and uploads |
| GET/POST /conversations; GET/DELETE /conversations/:id | pagination, owner checks |
| POST /estimates | capability + budget evaluation; version/expiry |
| POST /runs | validates estimate and idempotency key, atomically reserves before queued |
| GET /runs/:id | metadata, owner scope |
| GET /runs/:id/events | SSE authenticated, event sequence and reconnect last ID, redacted in logs |
| POST /runs/:id/cancel | idempotent, may not refund provider charge |
| POST /runs/:id/pause; POST /runs/:id/resume | a research or browser task, owner only; it ends if nobody resumes it in time (ADR-024) |
| POST /runs/:id/decision | approve or deny one action of a run, owner only, before it expires |
| DELETE /runs/:id/content | deletes the text of a temporary run that has ended, owner only; its state and cost stay (ADR-020) |
| POST /projects/:id/files | bounded upload as JSON with Base64 (ADR-015); the server decides type, size and hash |
| GET /files/:id/download; GET /artifacts/:id/download | owner only, always sent as a download |
| DELETE /files/:id; DELETE /artifacts/:id | deletes the entry and its bytes together |
| GET /credits | ledger balances, reservations, transaction history |
| POST /requests | reserves a request ID with its kind before the browser stores the question: 204, or 409 `request_changed` if the ID belongs to the other kind (ADR-026) |
| GET /feedback | what the person has sent and not deleted, the newest first; also after the end of the access (ADR-026) |
| POST /feedback; DELETE /feedback/:id | voluntary rating/text, owner only; nothing is added to it. The first answer is 201 with the feedback, the same request again gets 200, and the same ID with another rating or text is refused with 409. Deleting answers 204 (ADR-026) |
| PUT /consents/usage-statistics | opt-in; withdrawing deletes what was counted; answers like GET /me (ADR-026) |
| GET/DELETE /me/data | data export / deletion workflow with verified user. `GET /me/data?include=feedback-explanation` adds `consentVersion` and `displayedLocale` to each piece of feedback. Real runs are left out, because older pages do not know their fields. `include=real-runs` adds them, and a page has to ask for it. Both values may be given. Any other value, or the same one twice, is refused with 400. |
| POST /admin/beta/pause | admin only, audited; answers like GET /admin/beta/budget. A pause ends only if the ledger adds up (ADR-026) |
| POST /admin/beta/invites | admin only, cap, hashed unique invite, expiry |
| POST /admin/beta/invites/:id/revoke | admin only; ends the access, its sessions and its unfinished tasks, or makes an unused invite useless; answers like GET /admin/beta/invites (ADR-026) |
| GET /admin/beta/budget; GET /admin/beta/held; POST /admin/beta/held/:id/settle | admin only, totals without a person; settling is idempotent and answers with the list that is left (ADR-026) |
| POST /admin/beta/stop | admin only; pauses new tasks and stops the unfinished ones; answers like GET /admin/beta/budget (ADR-026) |
| GET /admin/beta/invites | admin only, without names, addresses or content of tasks (ADR-026) |
| GET /admin/beta/statistics | admin only; totals of the days that are over, in UTC. `people` is the number of testers who agreed, not of those who did something. A row with fewer than 3 people is left out without a hint. A task whose credits are held counts with 0 credits, also after they are settled (ADR-026) |
| GET /admin/beta/feedback | admin only; without the person, with the day only (ADR-026) |
| GET /real | the account that the approval names, and an administrator; state and amounts of the approval in micro-rupiah (ADR-027) |
| POST /real/estimates; POST /real/runs | only the account that the approval names; one question to the approved model. The routes for simulated tasks go on refusing live mode (ADR-027) |
| POST /real/stop | admin only, audited; ends the approval for good and stops its call; answers like GET /real. No route starts or raises an approval (ADR-027) |
| GET /real/held; POST /real/held/:id/settle | admin only, without a person or content; books what the provider really billed (ADR-027). The reasons of all routes below `/real` are the words of `LiveOffReason` and `LiveRequestRefusal` in the contract |
| POST /admin/beta/adjust | explicit founder authorization, idempotent limited grants/audit |
| POST /payments/sandbox/webhook | P8 or approved sandbox; authenticated signature and event dedup |

The bodies are in `packages/contracts/src/server.ts` since contract 2.3.0, see [ADR-007](decisions/ADR-007-contracts-v1.md).

### Reasons

Some refusals of a request and some failures of a run say more in `details.reason`. The words are fixed, and a page may choose its text by them. `apps/api/src/errors.ts` holds the same list, and a test compares the two.

| Reason | With | Meaning |
|---|---|---|
| `access_ended` | 403 FORBIDDEN | the access has expired or was ended; nothing can be started or added, but reading, exporting, stopping and deleting work |
| `browser_not_installed` | 422 CAPABILITY_UNAVAILABLE | the computer of the server has no browser for a browser task |
| `content_deleted` | 409 INVALID_INPUT | the text of a temporary run is deleted |
| `feedback_full` | 409 QUOTA_EXCEEDED | the person has sent 50 pieces of feedback, and has to delete one first |
| `last_administrator` | 409 INVALID_INPUT | the access of the last administrator cannot be ended |
| `ledger_mismatch` | 503 RUNS_PAUSED | the pause stays, because the amounts of the ledger do not fit together |
| `open_runs` | 402 QUOTA_EXCEEDED | the person has 3 unfinished tasks already |
| `request_changed` | 409 INVALID_INPUT | the request ID belongs to another request or to the other kind of chat |
| `store_full` | 409 QUOTA_EXCEEDED | the space of the person is full |
| `suggestion_changed` | 400 INVALID_INPUT | another model is suggested now, so the page has to ask again |

P1 does not need live endpoints; its frontend uses same request/response concepts via in-process mock client. Do not introduce endpoint drift without ADR. Authenticate requests via maintained session/token mechanism. Require TLS for live, CSRF protection where cookie-based, reject wrong audiences and expired credentials. Rate limit by account and global budget.

## Streaming / async jobs
Event envelope: runId, seq (monotonic), timestamp, kind, payload. Kinds: run.started, text.delta, tool.requested, tool.approval_required, tool.progress, artifact.ready, usage.reported, run.completed, run.failed, run.cancelled. Do not expose hidden chain-of-thought; only provider-supported concise status. Terminal events idempotent, reconstruct via persisted job status.
States queued -> running -> waiting_approval -> running -> completed/failed/cancelled. Abort signal + server timeout. No background retry of sensitive or unbounded tasks. If remote provider cannot cancel immediately, hold spend reservation until reconciled.

## Server schema (logical)
Every tenant-owned row carries owner_id or workspace_id; authorization filters enforced on every access, DB constraints and RLS where applicable.
| Table | Keys/constraints |
|---|---|
| users | id PK; auth_subject unique; role; status; expires_at |
| invites | id; token_hash unique; used_by FK; expiry; quota tier; one-time atomically consumed |
| consent | user FK, version, granted_at, revoked_at; append-only history |
| projects | id; owner FK; title; timestamps |
| conversations | id; project nullable; owner FK; mode; deleted_at |
| messages | id; conversation FK; parent FK; role; parts JSON validated; sequence unique per branch |
| files | id; owner/project; storage key unique; mime; size; sha256; state |
| memories | id; owner/project; source reference; retention; vector optional after ADR |
| models/pricing_versions | registry key, enabled, capability schema, token/tool rates, effective timestamp, source URL |
| jobs | id; owner; status; request_id; idempotency uniqueness per owner; estimate version; cancel flag |
| job_events | job/seq unique; kind; redacted payload; retention |
| reservations | id; job unique; owner; amount; status; price_version |
| ledger_entries | id; immutable entry type/grant/reserve/release/settle/adjust; owner; amount; job/reservation; unique idempotency key |
| budget_periods | period id; currency; global limit; reserved/settled counters; start/end |
| usage_events | provider + external event unique; job; counters; actual cost; reconciliation status |
| feedback | pseudonymous owner/consent, rating; optional text; separate retention |
| audit_events | actor, action, resource, result, time; no raw chat/file content |

Use DB transactions and locked budget rows consistently to avoid concurrent race conditions. Cascade content deletion deliberately; retain minimal financial/audit records with documented retention and pseudonymization. P0 generates a schema version, P2 migrations; QA tests fresh migrations and owner isolation. Do not create real accounts or billing yet.

## Localization contract (v1.1)
- Locale = id | en, maps to id-ID or en-US formatting; default id. Define a typed LanguagePreference with uiLocale and optional separate responseLanguage (auto by default; explicit user request overrides); persisted locally for mock/local, optional scoped account preference in live. Existing users without preference default to id.
- Jobs/events/errors use stable codes and safe parameters; UI maps codes to both catalogs. humanMessage is safe diagnostic/fallback only, not an untrusted raw customer-facing string. UI locale does not alter factual values, provider identifiers, idempotency payload semantics, currency or account balances.
- For consent records, preserve consent version and displayed uiLocale where relevant; switch does not change consent status. Do not rewrite existing messages or files when switching locale.
- Use docs/13-LOCALIZATION-SPEC.md for fallback/default, interpolation, formatting and bilingual acceptance.
