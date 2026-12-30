# Local server

Accounts, invites and simulated credits on one computer. See [ADR-013](../../docs/decisions/ADR-013-local-server.md). It accepts only synthetic accounts, runs only simulated models and uses no real money. Do not host it.

## Page

Build the page before you start the server, and start the server again after every build:

```sh
pnpm --filter @ai-hub/web-demo build:server
```

The server delivers the page that was built into `apps/api/dist/page`, at its own address such as http://127.0.0.1:8787. It reads the folder when it starts, so restart it after a build. Without the folder, there is only the API. The page may connect only to this server, must not contain a service worker, and is the only page that may use the API. The dev server of the web demo cannot. [ADR-014](../../docs/decisions/ADR-014-server-page.md) explains where its data lives and how two people stay apart.

Open the address that the server shows and redeem an invite. The address of the account must end in `.test`. Conversations stay in the browser after signing out and are not encrypted, so give each person a browser profile of their own.

## Start

You need PostgreSQL 16 on the same computer and an empty database in it. Put these settings into the `.env` file in the root of the repository, which Git ignores. Use long random passwords made of letters and digits.

| Variable                    | Meaning                                                                            |
| --------------------------- | ---------------------------------------------------------------------------------- |
| `AI_HUB_OWNER_DATABASE_URL` | Address with the rights to create roles and tables. Only `setup:database` uses it. |
| `AI_HUB_APP_DATABASE_URL`   | Address with the role `aihub_app`                                                  |
| `AI_HUB_AUTH_DATABASE_URL`  | Address with the role `aihub_auth`                                                 |
| `AI_HUB_SESSION_SECRET`     | Signs the session cookie. At least 32 random characters.                           |
| `AI_HUB_API_PORT`           | Optional, normally 8787                                                            |

An address looks like `postgres://role:password@127.0.0.1:5432/database`.

```sh
pnpm --filter @ai-hub/api setup:database   # creates tables and roles, and shows an invite for the administrator
pnpm --filter @ai-hub/api start
```

`setup:database` can be repeated. It applies new migrations and, while there is no administrator, replaces the invite. Remove `AI_HUB_OWNER_DATABASE_URL` from `.env` afterwards, because the server does not need it.

After an update that brings a new file in `db/migrations`, run `setup:database` again. The server does not start before that.

## Real calls

They are off, and **no real call is approved**. [ADR-027](../../docs/decisions/ADR-027-bounded-real-calls.md) has the rules. The server only gets ready for them if the command that starts it has both settings:

| Variable               | Meaning                                                                                   |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| `AI_HUB_LIVE_ENABLED`  | Exactly `true`. Refused in `.env`                                                         |
| `AI_HUB_LIVE_KEY_FILE` | Whole path of a file outside the repository that holds only the key. Never the key itself |

Only you may be able to read the file (`chmod 600`), and it may not be a link. Under Windows, keep it in the home folder of WSL and not below `/mnt/c`. Until P7-05 is connected, these settings change nothing except the checks at the start.

## Projects, notes and files

The server stores them in the database, only for the person who added them. Notes and uploads need the memory consent and are deleted when it is withdrawn. Uploads are text files (`txt`, `md`, `csv`) of up to 1 MiB. [ADR-015](../../docs/decisions/ADR-015-files-projects-memory.md) has the rules and routes, and [ADR-017](../../docs/decisions/ADR-017-library-storage.md) the limits and the search.

A "create" task makes a real Word, Excel, PowerPoint or PDF file, always with the same prepared sample content. The file is stored after the answer, counts for the space of the person together with its preview, and costs nothing if it could not be made. [ADR-018](../../docs/decisions/ADR-018-created-files.md) has the rules. Until step C of P3-03, the page cannot download these files.

## Instructions and temporary runs

Custom instructions follow the rules of notes. The text of a temporary run is deleted when the page asks for it, 10 minutes after its end at the latest, and when the server starts. What it cost stays. [ADR-020](../../docs/decisions/ADR-020-suggestions-and-reviews.md) has the rules.

## Limits, access and administration

The setup command sets the limit of the period. Nothing else can raise it. The server compares all amounts with the entries of the ledger when it starts and once a day, and pauses new tasks if anything differs. An invite gives a tester 30 days. After that the person can still sign in, read, export and delete. 30 days later the server deletes the content by itself.

An administrator uses these routes, with the session cookie of the page. There is no screen for them yet.

| Route                                        | Purpose                                                             |
| -------------------------------------------- | ------------------------------------------------------------------- |
| `GET /api/v1/admin/beta/budget`              | Limit, used, reserved and held credits, warnings, reason of a pause |
| `POST /api/v1/admin/beta/pause`              | Starts or ends a pause: `{ "isPaused": true }`                      |
| `POST /api/v1/admin/beta/stop`               | Pauses, and stops every unfinished task                             |
| `GET /api/v1/admin/beta/held`                | Credits whose use nobody knows                                      |
| `POST /api/v1/admin/beta/held/:id/settle`    | Books what was used: `{ "usedCredits": 0 }`                         |
| `GET`, `POST /api/v1/admin/beta/invites`     | Lists invites, or creates one                                       |
| `POST /api/v1/admin/beta/invites/:id/revoke` | Makes an invite useless, or ends the access of who used it          |
| `GET /api/v1/admin/beta/statistics`          | Totals of people who agreed, only for groups of 3 or more           |
| `GET /api/v1/admin/beta/feedback`            | Feedback with its day, without the person                           |

If a pause has the reason `ledger_mismatch`, no route corrects the amounts. See [ADR-026](../../docs/decisions/ADR-026-limits-access-privacy-live-adapters.md). If the last administrator has deleted the account, `setup:database` shows a new invite.

## Real money

No real call is approved, and `start` cannot make one. [ADR-027](../../docs/decisions/ADR-027-bounded-real-calls.md) has the rules. These commands need `AI_HUB_OWNER_DATABASE_URL`, like `setup:database`. `prices` and `approve` ask once and store nothing without the shown word.

```bash
pnpm --filter @ai-hub/api real status                               # approval, use, held calls
pnpm --filter @ai-hub/api real prices --provider NAME --file FILE   # tax, fee and exchange rate
pnpm --filter @ai-hub/api real approve --provider NAME --model ID --account ID --amount RUPIAH --calls N --first-day YYYY-MM-DD --last-day YYYY-MM-DD
```

## Tests

`pnpm test` starts temporary databases with the PostgreSQL 16 programs on this computer and deletes them afterwards. Without PostgreSQL, the database tests are reported as skipped, and on GitHub they fail.
