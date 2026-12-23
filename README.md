# AI Hub — Development Kit
Revision 1.1 | Planning date: 2026-12-23 | Status: specification with a mock-only Phase 0 demo

## Mission
Build an original AI workspace that combines commercially available frontier capabilities from multiple providers with AI Hub-owned tools, shared context, and cross-model workflows. It is not an account rental service, a clone of a proprietary interface, or a claim of affiliation with any provider.

Target Indonesia first, with international expansion later. English is mandatory for engineering communication, code, docs and handoffs. Product-facing UI defaults to Bahasa Indonesia (id-ID) on first launch; English is a persistent selectable alternative. Both locales are required from P1.

## Run the demo
The demo is one simulated screen in Bahasa Indonesia and English. It needs no account, API key or `.env` file.

1. Install [Node.js](https://nodejs.org/) 26.15.1 or a later 26 release, and Git.
2. Install the pinned package manager: `npm install --global pnpm@12.30.1`
3. Download the code and its packages, then start the demo:

```sh
git clone https://github.com/RayyanAkbar-UI/AI-Hub.git
cd AI-Hub
pnpm install --frozen-lockfile
pnpm dev
```

4. Open the address shown in the terminal, normally http://127.0.0.1:5173. Press Ctrl+C to stop.

Until the Phase 0 pull request is merged, run `git switch p0-01-scaffold` after `cd AI-Hub`. See [apps/web-demo/README.md](apps/web-demo/README.md) for configuration, offline use and tests. These steps were tested on Linux only.

## Start here
1. Read DEVELOPMENT-TIMELINE.md for the roadmap and financial gates.
2. Work from the approved baseline commit. This repository is public: never commit secrets, tester data, research responses, budgets, financial projections or sensitive reports. Security findings, cost reports and device details are delivered privately; docs/reviews holds only non-sensitive summaries.
3. Read CLAUDE.md, project/THREAD-OWNERSHIP.md and the documents relevant to the assigned task.
4. Coordination prompts, market research and beta operations documents are maintained privately and are intentionally absent here.
5. Only P0, then approved P1, may begin. Use planning/TASKS.csv for the task queue. Do not treat the whole backlog as an implementation request.
6. Review each PR and phase packet. Give the independent ChatGPT QA reviewer the exact commit, source archive or PR diff and test evidence. Founder authorizes merges, releases, provider access, and spend.

## Contents
- DEVELOPMENT-TIMELINE.md: phased roadmap and decision gates.
- CLAUDE.md: repository-wide standing rules.
- project/THREAD-OWNERSHIP.md: roles and write boundaries.
- project/PHASE-0-1-IMPLEMENTATION.md: concrete scaffold and demo build tasks, definitions of done.
- docs/01-PRODUCT-REQUIREMENTS.md: user stories and scope.
- docs/02-FEATURE-CAPABILITY-MATRIX.md: feature targets, delivery modes, phase and gaps.
- docs/03-ARCHITECTURE.md: system design and technology choices.
- docs/04-API-AND-DATA-CONTRACTS.md: interface and data contracts.
- docs/05-MODELS-TOOLS-AND-ARTIFACTS.md: provider/tool implementation designs.
- docs/06-BILLING-AND-ZERO-COST-POLICY.md: credits, budget enforcement and no-spend rules.
- docs/07-SECURITY-AND-PRIVACY.md: threat model and release hard stops.
- docs/08-DESKTOP-AND-UX.md: downloadable Windows-first demo and original UX.
- docs/design-system/: Design System v1.1, tokens, original logo and interactive preview.
- docs/11-QA-AND-RELEASE-GATES.md: tests, gate criteria, independent review.
- docs/12-VERIFICATION-REGISTER.md: official resources and pending validation.
- docs/13-LOCALIZATION-SPEC.md: Indonesian-first product UI, bilingual copy, locale contracts and QA.
- planning/TASKS.csv: dependency-aware task queue.
- templates/: engineering handoffs, gate review and architecture decisions.

## Non-negotiables
- No incremental spending before explicit founder approval. Existing subscriptions, hardware, internet and contributor time are not free in an economic sense. Never purchase additional Claude usage to compensate for concurrency.
- Mock is default. Label simulated, local, and live modes accurately everywhere in the selected UI language. All customer-facing experiences must default to Bahasa Indonesia and support English; docs and source remain English.
- No provider keys in desktop, extension, repo or logs. No shared consumer accounts or scraping consumer AI interfaces.
- No claim of full native parity: unavailable or gated provider functionality is deferred or built through independent implementations.
- Do not delete existing code or change architecture without an ADR and approval.
- No customer distribution, external publishing, real API calls, real payment or paid resources without founder approval.

## Assumptions
Windows is the first supported installer. Founder has laptop and Claude access; no new hardware assumed. No spending is authorized by this repository.

## License
No license has been granted. All rights are reserved, including the AI Hub name and logo.
