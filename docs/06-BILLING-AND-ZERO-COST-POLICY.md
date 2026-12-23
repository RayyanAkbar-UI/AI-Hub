# Zero-Cost Development, Credits and Budget Controls

## Rules effective now
- Zero incremental spend by default; no paid provider calls, cloud resources, real payments, paid plugins, domain/certificates, or additional Claude usage unless founder explicitly authorizes amount, purpose and expiry.
- No API keys in git, Project context, desktop, extension or logs. Local mode only needs local endpoints; mock mode can work offline. Network-deny tests ensure no paid endpoint calls.
- No credit card/autorecharge changes or billing activation. Free tiers must be verified and not silently upgraded. AI coding subscriptions, electricity, internet and hardware already owned are excluded from incremental cash estimates. Plan-use capacity is not unlimited.
- Live feature flag closed by default, server-side authorization required. Build estimator, reservation, quota and kill switch before spending.
- Use sandbox payment only until commercialization approval. No real checkout in beta.

## Units and accounting
Budget and provider cost use integer IDR (ceil per normalized charge or approved finer integer unit; document before coding). Customer-facing trial credits: 1 credit represents Rp10 of planned provider/tool spend, rounded credit charges conservatively; record actual monetary cost separately. Credits are use allowances, not cash or stored-value claims. Mock balances are simulated and cannot unlock live mode.
Price registry version captures source, date, currency, rate, unit, tool fees, gateway charges, FX planning rate, tax/fee treatment, effective date. Unknown rates => disabled feature, not free. Include reasoning/cached/tool treatment exactly as provider bills; no double counting. Reconcile actual invoices periodically.

## Atomic budget algorithm
For every live request:
1. Verify active invite, authenticated account, beta start/end, mode/feature flags, actual provider allowlist, rate/context/output/deadline limits, and estimate TTL.
2. Determine conservative upper bound on all calls including retries/tool steps and worst allowed output, media duration and provider fees. If unable to bound, reject. All nested calls included; no hidden costs.
3. Begin DB transaction. Lock global period row then user allowance in consistent order. Check user and global availability: limit - settled - outstanding reservations >= bound. Create idempotent run/reservation and decrement available counters; commit BEFORE dispatch. Retry only if existing idempotency key and identical payload; otherwise reject.
4. Dispatch bounded request. Enforce abort on quota/time threshold, max steps/retries. Do not start a second request without its own reservation.
5. On confirmed usage, atomically settle actual and release unused reserve. If actual > reserved, pause paid requests, audit discrepancy and reconcile; conservative bounds cannot guarantee provider billing perfectly. If unknown usage/cancel/timeout, hold reserve until provider confirmation. No blind retry or automatic refund. Duplicate completion or webhook must not double charge.
6. Provider-side caps/prepaid credits where supported, no auto-recharge, server-side hard global cap, queue limits and daily reconciliation. Alert 50/75/90% and pause before hard limit; account for in-flight jobs, delays, taxes and changing exchange rates.

## Tests
- 30 parallel attempts cannot exceed remaining user/global budget; run against real local transactional DB, not only mocks.
- Same idempotency key charges once; concurrent duplicate requests create one dispatch; mismatched payload rejects.
- Missing price/version, revoked invite, disabled capability, expired estimate, unsupported cancellation and provider timeout fail safely.
- Reconcile actual cost vs reserve, duplicate events, crash between reservation/dispatch and settlement, restart, unresolved reserve and race between stop and dispatch.
- Global pause rejects new paid requests; active requests cancel where supported; charges still reconciled.
- Mock and local never use live provider credentials even if env accidentally present; automated tests use synthetic keys.
- No client-side alteration of credit balance or direct endpoint bypass.
- All beta allocations and spending are reviewed by founder; cost planning is not a guarantee.

## Payment later
Real subscriptions and top-ups require pricing validated with measured costs, commercial/legal/privacy review, transparent quota and cancellation. Use official payment gateway sandbox first, validate signatures and idempotency, reconcile external transaction to ledger. Never trust frontend "payment success". Team credits, expiry and refund calculations documented before commercial release.

## Bilingual billing presentation
Default Indonesian labels and IDR formatting; optional English labels and locale formatting. Actual price, ledger integer IDR, credit grants, reservation limits, explanations of estimated versus actual charges, insufficiency, expiration and warnings remain identical in meaning; a language switch cannot change billing, unlock capability or trigger a paid API call. Verify both catalogs and numeric formatting before each release. No paid translation tooling.
