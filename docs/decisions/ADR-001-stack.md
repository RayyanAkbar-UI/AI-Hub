# ADR-001 — Technology stack

Date: 2026-12-23
Status: accepted by Rayyan at G0 on 2026-12-23, including the limits documented here
Owner: Coordinator (P0-01)

## Context

Phase 0 needs a reproducible, zero-cost base for a browser demo and a later Windows app. `docs/03-ARCHITECTURE.md` proposes the stack and asks for compatibility and license checks.

## Decision

| Area | Choice | License | Checked |
| --- | --- | --- | --- |
| Runtime | Node 26.15.1 (LTS line) | MIT | installed, checksum verified |
| Workspaces | pnpm 12.30.1 | MIT | installed |
| Language | TypeScript 6.0.3 | Apache-2.0 | installed |
| Interface | React 19.3.1, Vite 8.4.4 | MIT | built and tested |
| Validation | Zod 4.6.7 | MIT | tested |
| Tests | Vitest 5.1.2, Playwright 1.63.0, axe-core | MIT, Apache-2.0, MPL-2.0 | run |
| Offline data | IndexedDB, without a wrapper library | none | tested |
| Desktop shell | Tauri 2 | Apache-2.0 or MIT | license only, not built |
| API server (P2) | Hono on Node | MIT | license only, not installed |
| Database (P2) | PostgreSQL in local Docker | PostgreSQL | not checked beyond the kit |
| Sign-in (P2) | Better Auth, as a candidate | MIT | license only, decided in P2-02 |

Plain CSS with the Design System tokens replaces Tailwind for now. The kit allows either, and one screen does not justify the dependency.

Versions are exact, the lockfile is committed, packages must be at least seven days old, and dependency install scripts are blocked.

## Compatibility limits

- TypeScript 7 exists, but typescript-eslint 8.76.0 supports versions below 6.1. Stay on 6.0.3 until that changes.
- Playwright is pinned to 1.63.0 because the cloud environment ships that browser build. CI installs the same version.
- Node 26 no longer includes Corepack, so CI installs pnpm with npm.
- `axe-core` is MPL-2.0 and is used only for tests. It is not shipped.

## Windows packaging

Tauri on Windows needs Rust, the Microsoft C++ build tools with a Windows SDK, and WebView2. Microsoft's [Rust setup guide](https://learn.microsoft.com/windows/dev-environment/rust/setup) says the C++ Build Tools need a valid Visual Studio license, and that the Community edition is free for students, open-source contributors and individuals. Rayyan should confirm eligibility against Microsoft's current terms before P1-04, and again if AI Hub becomes a company. No Windows build or installer has been tested.

## Rejected

- Electron: bundles a full browser, while Tauri uses the installed WebView2.
- Several repositories or microservices: shared contracts would be harder to keep in step.
- A hosted backend now: Phase 0 needs none, and it could create cost.

## Rollback

No user data or deployment exists. Any choice can be replaced by a later ADR.
