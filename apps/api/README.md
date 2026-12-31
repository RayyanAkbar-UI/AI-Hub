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

| Variable                    | Meaning                                                                                                   |
| --------------------------- | --------------------------------------------------------------------------------------------------------- |
| `AI_HUB_OWNER_DATABASE_URL` | Address with the rights to create roles and tables. Only `setup:database` and the `real` commands use it. |
| `AI_HUB_APP_DATABASE_URL`   | Address with the role `aihub_app`                                                                         |
| `AI_HUB_AUTH_DATABASE_URL`  | Address with the role `aihub_auth`                                                                        |
| `AI_HUB_SESSION_SECRET`     | Signs the session cookie. At least 32 random characters.                                                  |
| `AI_HUB_API_PORT`           | Optional, normally 8787                                                                                   |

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

Only you may be able to read the file (`chmod 600`), and it may not be a link. Under Windows, keep it in the home folder of WSL and not below `/mnt/c`.

With both settings the server has the routes below `/real`, and real calls are still off until an approval exists. Only these commands write one. They need `AI_HUB_OWNER_DATABASE_URL`, like `setup:database`, so put it into `.env` again and **remove it afterwards**. `prices` and `approve` ask once, at a terminal, and store nothing without the shown word.

```bash
pnpm --filter @ai-hub/api real status   # approval, use, held calls
pnpm --filter @ai-hub/api real accounts   # ID, address and role of the active accounts
pnpm --filter @ai-hub/api real prices --provider openai --file FILE   # tax, fee and exchange rate
pnpm --filter @ai-hub/api real bill --provider openai --usd 0.0123   # a dollar bill in rupiah, stores nothing
pnpm --filter @ai-hub/api real approve --provider openai --model gpt-6-luna --account ID --amount RUPIAH --calls N --first-day YYYY-MM-DD --last-day YYYY-MM-DD
```

The server can send only to `openai`. A wrong name of a provider or a model is refused with the possible ones. Real calls are possible until the end of the last day in Jakarta.

### The file for `real prices`

A path is looked up from the folder where you are. Every value is a text, a number has a point for its fraction, and each part names the page where you read it and the day. Keep the file outside the repository. **The values and pages below are invented.** Do not use them.

```json
{
  "tax": {
    "percent": "7",
    "source": {
      "url": "https://example.com/invented-tax",
      "readOn": "2026-12-31",
      "wording": "The sentence of the page that names the tax"
    }
  },
  "purchaseFee": {
    "percent": "1.5",
    "minimumUsd": "0.25",
    "source": {
      "url": "https://example.com/invented-fee",
      "readOn": "2026-12-31",
      "wording": "The sentence of the page that names the fee"
    }
  },
  "exchangeRate": {
    "idrPerUsd": "12345.67",
    "bufferPercent": "5",
    "source": {
      "url": "https://example.com/invented-rate",
      "readOn": "2026-12-31",
      "wording": "The sentence of the page that names the rate"
    }
  },
  "purchaseUsd": "5"
}
```

`minimumUsd` is the smallest fee of one purchase, `bufferPercent` is added to the exchange rate, and `purchaseUsd` is what one purchase of credit is, before tax and fee.

### After each question

Leave some minutes between two questions. Two held calls of the same minute look the same on the page and in the records of the provider.

If the cost of a call is unknown, ask nothing more. Look at the key and the credit at the provider first, then book the held call. The log line `real.call_ended` has the number with which the provider answered as `providerStatus`, if there was an answer. It has no other word of the answer.

| Number | Usual meaning in HTTP                           |
| ------ | ----------------------------------------------- |
| 401    | The key was not accepted                        |
| 429    | Too many requests, or no credit is left         |
| 500    | A fault at the provider, and so with 502 to 504 |

### Booking a held call

The records of the provider are in US dollars, and AI Hub books rupiah.

1. Find the call in the usage records of the provider, by its time. Take its cost in US dollars **without tax**. If the record already contains tax, the command would count it twice. If they only have a total for the day, and other calls are in it, do not guess: leave the call held.
2. `real bill` calculates dollars × (1 + fee) × (1 + tax) × exchange rate × (1 + buffer), exactly and rounded up to a micro-rupiah, with the values that are entered now. If a smallest fee is a larger part of one purchase, that part counts as the fee. This is how every other real cost is calculated. `real status` shows the values with their days.
3. An administrator types the amount on the page Real AI, exactly as `real bill` prints it for the language of the page, and confirms it. The route `POST /api/v1/real/held/:id/settle` takes the other printed form. It can be booked only once. An amount above the reservation is accepted, and ends the approval.

If the tax, the fee or the rate was entered again after the call, the amount differs a little from what the call would have cost on its day.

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

## Tests

`pnpm test` starts temporary databases with the PostgreSQL 16 programs on this computer and deletes them afterwards. Without PostgreSQL, the database tests are reported as skipped, and on GitHub they fail.
