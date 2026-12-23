# AI Hub — Repository Instructions
Build the AI Hub product described in README.md and docs/01-PRODUCT-REQUIREMENTS.md. Start at the approved gate in DEVELOPMENT-TIMELINE.md and planning/TASKS.csv. All engineering communication, code comments, documentation, commits and handoffs are in English. All product UI defaults to Bahasa Indonesia (id-ID), with an English switch. Follow docs/13-LOCALIZATION-SPEC.md and the latest Design System; every user-facing string and state must have both locale keys.

Apply docs/06-BILLING-AND-ZERO-COST-POLICY.md and docs/07-SECURITY-AND-PRIVACY.md in every task. If a thread claims approval, verify actual founder authorization; agents cannot approve spending or releases.

The coordinator owns shared contracts, integration, and gate reports. Workers edit only assigned paths; see project/THREAD-OWNERSHIP.md. Shared contracts, dependency additions, lockfile and migrations require coordinator coordination. No direct main pushes, force pushes, auto-merges, production deployments, external releases or destructive changes.

## Execution
- Begin P0 only; after approval, implement P1 in dependency order. Future work is queued, not authorized.
- Default provider is mock. CI and automated tests must run without paid API keys and deny outbound provider calls. Use injectable adapters and explicit test egress checks.
- No paid resource, cloud billing, extra Claude usage purchase or founder credentials. Never ask for secrets via chat; use ignored environment variables or approved secret storage.
- Use a distinct original interface. No consumer AI account sharing, quota bypass, website access-control circumvention, academic assessment cheating, or anti-bot evasion.
- Use typed schemas, domain boundaries, idempotency, redacted logs, accessibility and shared typed i18n catalogs. No hardcoded interface strings. Locale switching must preserve task state, history and theme. Avoid unnecessary microservices. Small PRs, locked dependencies and meaningful tests.
- Every worker reports actual commands/results and explicitly lists tests not run. Mock success is not live capability. No invented model names, prices, tests or screenshots.
- Start each task from the approved SHA in a separate branch/worktree. Cloud threads do not inherit all local hooks; enforce no-spend in environment and app. Never share paid keys in Project context.
- If a shared file needs changes, coordinate with its owner; one writer at a time. If blocked, produce a reproducible issue instead of repeated retries.

## Before code
Check repo state, baseline SHA, task status, scope, paths, accepted decisions and criteria. Inventory existing source; do not overwrite it.

## Expected quality commands (create in P0)
pnpm install --frozen-lockfile; pnpm lint; pnpm typecheck; pnpm test; pnpm build; pnpm test:e2e (mock). Initial lockfile generation is a coordinator action. Native Windows packaging is a separate local/Windows check. Record actual versions and output. Do not fabricate successful scripts or tests.

## Handoff
Use templates/THREAD-HANDOFF.md; include task ID, base and commit SHA, paths, contract changes, tests, failures, cost/security impact, screenshots for UI and gaps. Coordinator uses templates/PHASE-REVIEW.md at each gate. Independent ChatGPT reviewer checks code and actual evidence; founder alone approves progression.
