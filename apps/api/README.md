# Local server

Accounts, invites and simulated credits on one computer. See [ADR-013](../../docs/decisions/ADR-013-local-server.md). It accepts only synthetic accounts, runs only simulated models and never uses real money. Do not host it.

## Page

The server delivers the page that was built into `apps/api/dist/page`, at its own address such as http://127.0.0.1:8787. It reads the folder when it starts, so restart it after a build. Without the folder, there is only the API. The page may connect only to this server, must not contain a service worker, and is the only page that may use the API. The dev server of the web demo cannot.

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

## Tests

`pnpm test` starts temporary databases with the PostgreSQL 16 programs on this computer and deletes them afterwards. Without PostgreSQL, the database tests are reported as skipped, and on GitHub they fail.
