# ADR-013 — Local server, sign-in, database and simulated ledger

Date: 2026-12-24
Status: proposed. Rayyan decides before the P2-02 merge.
Owner: Data (P2-02), reviewed by the Coordinator and QA

## Problem

Phase 2 needs accounts and credits that hold up when several requests arrive at once. A browser cannot guarantee that. The server must run on one computer, cost nothing, use synthetic accounts and simulated credits only, and leave no way to switch on a real provider.

## Decision

| Area | Choice | Version | License | Published |
| --- | --- | --- | --- | --- |
| HTTP server | Hono with its Node adapter | `hono` 4.13.27, `@hono/node-server` 2.1.13 | MIT | 2026-12-14, 2026-12-15 |
| Database | PostgreSQL 16, installed on the computer | 16.16 in the cloud workspace and on GitHub's machine | PostgreSQL | not an npm package |
| Database driver | `pg`, with `@types/pg` for development | 8.23.1, 8.23.1 | MIT | 2026-09-30, 2026-08-17 |
| Sign-in | Better Auth, email and password only | `better-auth` 1.7.30 | MIT | 2026-12-07 |
| Migrations | Numbered SQL files and a small runner of our own | none | none | none |

These are 5 direct and 32 indirect packages that the project does not have yet. All 37 are MIT or ISC, at least seven days old and without an install script. The npm advisory database listed no known vulnerability for them on 2026-12-24. Newer versions of Hono (5.0.5) and Better Auth (1.7.32) exist but are younger than seven days.

### Server

- It listens on 127.0.0.1 only. The address is not a setting.
- It reads the mode through `parseRuntimeConfig`, so a live flag, an unknown mode and local mode all stop the start. It also refuses a database on another computer.
- Every request must name a loopback host. Every change must come from an allowed origin. This stops other websites from using the server through the browser.
- The session is an `HttpOnly`, `SameSite=Strict` cookie.
- A run is carried out by a component that is passed in. This server contains no provider and no provider address.

### Sign-in and invites

- Nobody can register without an invite. Better Auth's own registration and its other routes are not reachable.
- Only the SHA-256 hash of an invite is stored. The invite itself is random, 256 bits long and shown once.
- Redeeming locks the invite and then creates the account, the allowance and the credit grant in one transaction. Better Auth supplies the password hash and checks it at sign-in.
- Only addresses under the reserved ending `.test` are accepted, so no real address can be stored. No email is sent.
- Better Auth's optional telemetry is switched off in the code.

### Database

Three roles keep faults apart. None of the server's two roles owns a table or can bypass row security.

| Role | Used for | Can reach |
| --- | --- | --- |
| Owner | migrations | everything |
| `aihub_auth` | sign-in and redeeming invites | accounts, sessions, invites, and adding a first grant |
| `aihub_app` | everything else | runs, credits, consent; no password, session or invite hash |

Row security compares each row with the signed-in person, whom the server sets for one transaction only. Without a person, no row is visible. The server also filters by owner in every query, so one mistake alone does not show another person's data.

### Ledger

- Amounts are whole simulated credits in `BIGINT`. Each entry carries the unit `simulated_credit`, and the database refuses any other. Real money would need a new migration.
- Entries cannot be changed or deleted. The server's roles lack the right, and a trigger refuses it for the owner as well.
- Grant, reserve, release and settle each have a unique key. The same key with other content is refused.
- Every change of a balance locks the period, then the person, then compares and writes. A reservation is committed before any work starts.
- If the usage is unknown, the reservation stays. After a crash, a run that never started is released, and a run that may have started keeps its reservation until an administrator settles it.
- A charge above the reservation is not booked. The reservation stays and new runs are paused, as `docs/06` asks.

## Tests

The tests start a temporary PostgreSQL on 127.0.0.1 with the programs already on the computer, and delete it afterwards. If PostgreSQL is missing, these tests fail on GitHub and are reported as skipped elsewhere. Nothing is downloaded and no hosted database is used.

## Rejected

| Alternative | Reason |
| --- | --- |
| `postgres` as the driver | Its license, Unlicense, is not on the reviewed list, and `pg` is what Better Auth supports directly |
| PGlite, a PostgreSQL inside Node | It has one connection, so it cannot prove that simultaneous reservations are safe |
| PostgreSQL in Docker (ADR-001) | The cloud workspace has no Docker service, and GitHub's machine already has the same PostgreSQL version. Docker remains possible for local use. |
| `node-pg-migrate`, Drizzle, Prisma | More packages for a few SQL files, and row security and triggers would be handwritten SQL anyway |
| Sign-in written by ourselves | `docs/03` asks for a maintained library |

## Limits

- This is a local development server. It has no HTTPS, so the session cookie is not marked `Secure`. Hosting needs its own decision and review.
- Better Auth stores session identifiers unhashed. A copy of the database alone is not enough to sign in, because the cookie is also signed with a secret that is not in the database.
- Better Auth brings adapters for other databases that stay unused.
- Row security guards against mistakes in queries. It does not protect against someone who controls the server process.
