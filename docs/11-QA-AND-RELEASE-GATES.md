# Independent QA and Release Gates
Claude builds; founder decides; ChatGPT reviews supplied code/test evidence independently. Pass means evidenced at the exact integrated commit, not a thread assertion. Always record test environment and failures. No paid QA calls in P0–P6 without explicit authorization.

| Gate | Minimum evidence | Hard-stop examples |
|---|---|---|
| G0 | repo tree; locked dependencies; root scripts; mock-only boot; typed contracts v1; bilingual catalog scaffold and parity check; CI/secret policy; tests; accepted architecture ADR; research draft | scripts fake/pass no-op; shared paths unclear; live flags enabled |
| G1 | installed clean Windows where supported or clearly conditional web-only gate; screenshot/demo script; real fixture files open; offline mode; no provider keys/network; keyboard/cancel/error; Indonesian default + English switch; persisted language and bilingual error/consent; installer hash/support note | simulated output mislabeled; invalid downloads; installer blocked on target; security bypass instructions |
| G2 | mock provider contract suite, optional local runtime evidence, persist/export/delete, local auth/tenant tests, transaction simulation/DB races, model selector and stream/cancel | duplicate reserve/charge; cross-user leakage; unintended outbound calls |
| G3 | DOCX/XLSX/PPTX/PDF parsed/opened, rendered examples and visual check; formulas/text safe; scoped file/memory retrieval; restricted execution proof | corrupt file, formula/path injection, sandbox host leakage, sensitive logs |
| G4 | Arena/Council independent outputs, router policies, cost limit and partial failure; workflow DAG; dev-mode extension permissions and consent | uncontrolled parallel cost, silent downgrade, implicit page capture |
| G5 | fixture browser isolated, approval and cancel; step/time caps, research citations matched to fixtures, media job controls, local voice optional; no unsupported feature marked live | external actions without approval; fake sources; unbounded jobs; media labeled live incorrectly |
| G6 | preflight plan and current official provider/terms/prices; DB concurrency, global pause, reconciliation, invite/role tests; privacy/consent; installer/web fallback; actual deployment plan/security review; founder authorization needed for live | paid secrets exposed, unknown commercial rights/cost or unresolved high risk; no stop mechanism |
| G7 | separate paid preflight after approval, 30-day measured results, invoice reconciliation, incident and retention report, budget cap/no unauthorized spend, real user evidence, feature quality | hidden spend, no provider proof, inability to bound exposure, unsafe agent access |
| G8 | legal/privacy/provider compliance review, real payment/signature/ledger, backup/restore, incident/support docs, signing and deployment tests, measured economic case and approved budget | false marketing claims, privacy/security/financial control gaps |

## Test categories
- Unit: provider normalizer, router, schema validation, currency integer arithmetic, price versioning, idempotency, job state machine.
- Integration: API auth/access, Postgres migration, simultaneous reservations, stale estimate, artifact storage lineage, cross-user denial, cancellation, redaction, job recovery.
- E2E mock: onboarding, navigate all modules, save/restart, chat edit/regenerate, file sample download, Arena/Council, mock media job, agent approval, delete/privacy.
- Security: secrets scan, dependency vulnerabilities/license inventory, prompt injection, SSRF/redirects, path and formula injection, file size/type, tenant isolation, host sandbox escape attempts, sensitive approval.
- Native: actual Windows installation/uninstallation, network-disabled mock, checksum; unsigned block handled with fallback. Test hardware and OS explicitly.
- Artifact: parse and open with appropriate editor/viewer or compatible render engine. Verify content, formulas, chart labels, pages, no clipping/missing text.
- Live: only after explicit approval, one bounded smoke per allowed adapter, measured costs and failures. Mock tests cannot substitute for live provider proof.
- Market: consent, correct mode disclosure, test tasks, feedback and actual denominators.

## Review procedure
Worker submits handoff + exact SHA; coordinator integrates authorized dependencies on integration branch; QA runs full suite at that SHA, captures output/logs/screenshots and redacted data. Defects severity: critical (secrets, paid bypass, tenant leak, unsafe actions) blocks all affected release; high (major flow failure/cost ambiguity) blocks affected gate; medium/low documented and accepted only by founder. Conditional gates must list exactly unavailable functions and user-facing impact; native distribution cannot proceed if packaging unverified.
Independent reviewer receives source/archive/diff, affected docs, logs, artifact fixtures, issue list, cost changes. Do not share API keys or user private data. Founder authorizes acceptance and next wave after reviewer findings. A failure returns task to owning thread with reproduction steps, no unrelated edits.

## Localization regression (mandatory from G0/G1)
- G0: locale key parity, typed keys, deterministic id default, no paid translation service. G1: first install id-ID, visible Bahasa Indonesia/English selector, full bilingual flows and switch without reload or loss of history, theme or task. Restart, offline, invalid/reset preference and locale-formatted credits/time; prices unchanged.
- Test both languages for all new features at each gate; keyboard/ARIA lang, 200% zoom and 1440/1280/1024/768/390 layouts, longer Indonesian text, no clipped labels, raw message key, untranslated critical UI or sensitive raw error. Locale switch must not change generated files, user messages or consent/credit state.
- Return screenshots and results for both locales. Missing or misleading safety/consent/billing translations block release. Use docs/13-LOCALIZATION-SPEC.md as authoritative coverage checklist.
