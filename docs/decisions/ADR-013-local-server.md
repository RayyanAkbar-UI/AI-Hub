# ADR-013 — Local server, sign-in, database and simulated ledger

Date: 2026-12-24
Status: accepted by Rayyan on 2026-12-24, before the P2-02 merge.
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

- It listens on 127.0.0.1 only. A setting for any other address stops the start.
- It reads the mode through `parseRuntimeConfig`, so a live flag, an unknown mode and local mode all stop the start. It also refuses a database on another computer.
- Every request must name a loopback host. Every change must come from the page that this server delivers. No other origin is allowed, not even the web demo. This stops other websites from using the server through the browser.
- The session is an `HttpOnly`, `SameSite=Strict` cookie.
- The secret of the cookie and the database passwords come from environment variables or the ignored `.env` file. The server does not start if the secret is missing or shorter than 32 characters. Tests create random ones.
- Only one server can use a database at a time.
- Logs have fixed fields without any text from a request, an answer or an error message.
- A run is carried out by a component that is passed in. The start command passes the engine of `packages/orchestrator` with the simulated provider only (P2-03, step A). It has no provider address, and local and live mode are refused.
- The server delivers a built page from one fixed folder, `apps/api/dist/page`, with the content policy of the web demo and `connect-src 'self'`. It reads the folder once at the start, without links, so no request reaches the file system. A page with a service worker is refused. Without the folder, there is only the API.

### Sign-in and invites

- Nobody can register without an invite. Better Auth's own registration and its other routes are not reachable.
- Only the SHA-256 hash of an invite is stored. The invite itself is random, 256 bits long and shown once.
- Redeeming locks the invite and then creates the account, the allowance and the credit grant in one transaction. Better Auth supplies the password hash and checks it at sign-in.
- Only addresses under the reserved ending `.test` are accepted, so no real address can be stored. Sign-in refuses any other address before it stores anything about it. No email is sent.
- Better Auth's telemetry is switched off in the code. That alone is not enough, because its environment variables win over the code, and one of them could also replace the cookie secret. The server therefore refuses to start if any variable beginning with `BETTER_AUTH_` is set.
- A session lasts 24 hours. Attempts to redeem an invite or to sign in are counted in the database, so a restart does not reset them.

### Database

Three roles keep faults apart. None of the server's two roles owns a table or can bypass row security.

| Role | Used for | Can reach |
| --- | --- | --- |
| Owner | migrations | everything |
| `aihub_auth` | sign-in and redeeming invites | accounts, sessions, invites, and adding a first grant |
| `aihub_app` | everything else | runs, credits, consent; no password, session or invite hash. It cannot raise a limit, a grant or a role. |

Two small database functions run with the rights of the owner. One lists the IDs of unfinished runs after a restart, and the other deletes the sign-in of the person who asks for it.

Row security compares each row with the signed-in person, whom the server sets for one transaction only. Without a person, no row is visible. The server also filters by owner in every query, so one mistake alone does not show another person's data.

### Ledger

- Amounts are whole simulated credits in `BIGINT`. Each entry carries the unit `simulated_credit`, and the database refuses any other. Real money would need a new migration.
- Entries cannot be changed or deleted. The server's roles lack the right, and a trigger refuses it for the owner as well.
- Grant, reserve, release and settle each have a unique key. The same key with other content is refused.
- Every change of a balance locks the period, then the person, then compares and writes. A reservation is committed before any work starts.
- The charge of a run is the sum of the answers that were delivered, also if the run was stopped or failed later. A simulated call that did not complete costs nothing. If a call ends without its usage or sends something invalid, the usage of the whole run is unknown. [ADR-018](ADR-018-created-files.md) changes this for a task that creates a file: without the stored file it costs nothing.
- A failed run whose credits stay reserved always ends with `UNKNOWN_USAGE`, also after a timeout, a crash or an invalid event, so that the error and the balance tell the same. The log keeps the original code. A run that a person stopped stays cancelled, even if its credits stay reserved.
- If the usage is unknown, the reservation stays. After a crash, a run that never started is released, and a run that may have started keeps its reservation until an administrator settles it.
- After a fault of the server, the client sends the same request again. It gets the run that was stored, also if the estimate has expired by then, and the work of a run begins only once.
- A charge above the reservation is not booked. The reservation stays and new runs are paused, as `docs/06` asks.

### Deleting an account

`DELETE /me/data` works once no run of the person is unfinished. It and every request that adds data lock the account, so one waits for the other. Data stored before the deletion is deleted with the rest, and a request that comes after it is refused.

| Deleted | Kept |
| --- | --- |
| Name, address, password and sessions | Ledger entries and reservations, because the totals must stay correct |
| Runs with all their events and answers | The version, language and times of the consent, marked as withdrawn |
| Estimates | Audit records: which kind of action happened and when |
| | The used invite: its hash, role, credits and times, and the random ID of the account |
| | The counter of sign-in attempts: a hash of the `.test` address, removed at the first attempt after one day |

What is kept in the first four rows carries only the random ID of the account. Nothing links that ID to a person any more. The hash of an invite only shows that somebody who still has the invite once used it.

## Tests

The tests start a temporary PostgreSQL on 127.0.0.1 with the programs already on the computer, and delete it afterwards. If PostgreSQL is missing, these tests fail on GitHub and are reported as skipped elsewhere. Nothing is downloaded and no hosted database is used. PostgreSQL refuses to run as root, so in a container whose user is root the tests start it as the system user `postgres`.

## Rejected

| Alternative | Reason |
| --- | --- |
| `postgres` as the driver | Its license, Unlicense, is not on the reviewed list, and `pg` is what Better Auth supports directly |
| PGlite, a PostgreSQL inside Node | It has one connection, so it cannot prove that simultaneous reservations are safe |
| PostgreSQL in Docker (ADR-001) | The cloud workspace has no Docker service, and GitHub's machine already has the same PostgreSQL version. Docker remains possible for local use. |
| `node-pg-migrate`, Drizzle, Prisma | More packages for a few SQL files, and row security and triggers would be handwritten SQL anyway |
| Sign-in written by ourselves | `docs/03` asks for a maintained library |

## Limits

- The server stops a whole run after a total time that it stores with the estimate. It covers four times the longest silence for each answer, its cleanup, the pauses and the 2 minutes for an approval, so at most about 6 minutes for a council. `limits.timeoutSeconds` in the estimate stays the longest silence of one answer (30 seconds).
- That a simulated call costs nothing unless it completes is true only because it has no provider outside. A real provider has to confirm what a stopped or failed call used, as `docs/06` asks. This has to change before any other mode is switched on.
- The demo charges nothing for a stopped run. The server charges the answers that were complete by then, because it has already reported their charge.
- A run that ends early closes the engine and waits for its cleanup for at most 5 seconds. The engine itself allows one model call one second, so its own cleanup fits into that.
- A decision about an action is confirmed, and the action continues, only after its `tool.decided` event is stored. One transaction locks the run, checks owner, stop, end and expiry, and stores the event. If that fails, nothing is confirmed and the person can repeat it. The first stored decision counts, also after a crash. A stop that is stored first wins over a later approval.
- A run does not survive a crash. If the server stops after an approval, the approval stays known, but the run ends as failed and the action is not repeated.
- Credits of a run with unknown usage stay reserved. The function that settles them exists and is tested, but no route offers it yet.
- All callers on one computer share the limit for sign-in attempts. Hosting would need a limit for each address.
- This is a local development server. It has no HTTPS, so the session cookie is not marked `Secure`. Hosting needs its own decision and review.
- Better Auth stores session identifiers unhashed. A copy of the database alone is not enough to sign in, because the cookie is also signed with a secret that is not in the database.
- Better Auth brings adapters for other databases that stay unused.
- Row security guards against mistakes in queries. It does not protect against someone who controls the server process.
