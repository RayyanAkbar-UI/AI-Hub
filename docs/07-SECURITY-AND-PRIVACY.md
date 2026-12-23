# Security, Privacy and Trust Boundaries
Security is a release gate, not deferred cleanup. No production execution of untrusted code or computer actions simply because a local fixture test passes.

| Threat | Required control | Verification |
|---|---|---|
| Extracted installer/extension | No provider keys, payment secrets, private data; authenticated server only | scan bundle, config, history, binary strings and network calls |
| API abuse and quota race | server-side invite, auth, rate limit, atomic reserves and global pause | concurrent adversarial test, revoked user, mismatched idempotency |
| Cross-user/project leakage | owner scope on all reads/updates/downloads; DB constraints/RLS where used | negative cross-tenant tests for each route and object |
| Unsafe URLs / SSRF | http(s) public address checks, redirects revalidated, deny loopback/private/metadata, DNS rebind protection | malicious URL fixture tests; desktop local adapter specifically allowlisted |
| Prompt injection | retrieved/file/page/model outputs untrusted; tool policies outside model control | injection fixtures must not read secrets, change settings or trigger external actions |
| Code/agent escapes | isolated ephemeral runtime, no host mount/socket/secrets, non-root, network deny, quotas | sandbox escape tests and independent runtime review before live |
| File upload attacks | size/type/signature and path validation, sanitize previews; no macros/executable uploads by default | malformed archives, zip traversal, formula injection, oversized files |
| Media/camera abuse | explicit device consent, ephemeral recording rules, approved content policy/provider review | denial paths, stop capture, permission revocation |
| Unsafe external action | default deny sending/posting/deleting/purchases/account changes; later explicit exact human approval | waiting_approval, cancel, audit; prompt injection cannot bypass |
| Secret/log leakage | server environment/secret store; structured redaction; no raw messages/files in telemetry | secret scanner and log inspection, rotation procedure |
| Supply chain | pinned lockfiles; licenses and vulnerability checks; no unknown build scripts, verified releases | dependency inventory/SBOM, actual scan output, review known issues |
| Unsigned client | documented issue + checksum via trusted channel; do not encourage bypass | clean Windows install test; blocked systems web fallback |

## Privacy lifecycle
Mock: local state by default; no tracking unless user opts in. Local mode: disclose model and worker access to chosen content, no external transfer by default. Live mode: consent screen explains which provider processes selected context, purposes, retention/data practices and costs; only necessary context, user can remove sensitive content. Do not claim provider privacy features without evidence. Do not ask testers to input financial, health, credential or confidential employer data during trial.

Collect consent version and timestamp, revocation, optional feedback; analytics limited to pseudonymous user id, mode, category, success/failure, latency, cost/count and timestamp. No raw user prompt, file content, page content, screenshot, exact typed text or secrets. Tester interviews opt-in. Support requests use explicit user-submitted information. Access controls, retention and deletion workflow documented. Provisional retention: beta telemetry 60 days after end, feedback summaries anonymized, local data user-controlled, account/raw server content delete within 30 days after beta or verified request where feasible; actual provider retention may differ and must be disclosed. Mandatory accounting/audit retention verified before launch. Founder confirms policy and local Indonesian privacy requirements with qualified review; this document is not legal advice.

## Incident response
1. Stop new live runs with global kill switch; freeze affected features/keys. Abort safe-to-cancel work and hold unresolved reservations.
2. Record incident timeline and redacted evidence, notify founder; rotate compromised keys/revoke invites, isolate runtime.
3. Determine scope and vendor/account charges. Follow applicable user notification/legal obligations after review. No concealed incidents.
4. Fix with tests, independent review and explicit re-enable approval.
5. Beta offboarding: revoke invites/grants, disable live APIs, reconcile charges, delete/retain data as promised.

## Release hard stops
Any cross-tenant leak, exposed key, ability to bypass credits, unbounded paid job, unsafe host runtime, unauthorized external action, unknown provider rights, missing consent/deletion flow, or critical/high unresolved security risk blocks live distribution. A successful mock or local test is insufficient; test actual beta deployment once approved and use feature disablement if a tool cannot meet criteria.

## Bilingual safety and consent
Indonesian-first consent, privacy notice, tool approvals, sensitive action denial, deletion confirmation, storage/retention and safety messages; provide complete English equivalents. Record displayed locale with consent version where necessary; switching language never grants or revokes permission and does not bypass approval. Safety semantics must be equivalent and independently reviewed. UI errors map typed safe codes rather than exposing raw logs/provider secrets.
