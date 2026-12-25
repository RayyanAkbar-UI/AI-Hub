# AI Hub web demo

The bilingual demo workspace, in Bahasa Indonesia (default) and English: chat, comparison and council, research, documents, studio, code, agent, voice, automation, projects with notes, and settings. No API key, account or network connection is needed. All answers are fixed samples. A task type that the mock client does not support yet says so in its view.

The address after `#` names the view, for example `#research` or `#projects/<id>`. Every text comes from `packages/i18n/src/catalogs`, in both languages. The interface uses only the client contract, so it does not know which client answers.

A person can edit a question. The new text is stored as another version in the same place, and the old one keeps its answers and everything asked after it. `src/branches.ts` decides which branch is on the screen. The app remembers it until the page is reloaded, and then shows the newest one.

## Run it

Requires Node 26.15.1 or later in the 26 line, and pnpm 12.30.1 (`npm install --global pnpm@12.30.1`).

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Offline use needs the production build: `pnpm build`, then `pnpm --filter @ai-hub/web-demo preview`.

## Page for the local server

`pnpm --filter @ai-hub/web-demo build:server` builds the same interface a second time, for the [local server](../api/README.md), into `apps/api/dist/page`. This build adds the entrance, the credits, the account, uploads and the files that tasks create, starts in `src/server-main.tsx`, and talks to the server through `packages/server-client`. The demo contains none of it. `src/extension.ts` lists what a build can add. See [ADR-014](../../docs/decisions/ADR-014-server-page.md).

Its browser tests are in `e2e-server` and need PostgreSQL 16 on the computer. Run only them with `pnpm test:e2e --project=server`.

## Configuration

No configuration is needed. The two settings are `AI_HUB_MODE` (only `mock`) and `AI_HUB_LIVE_ENABLED` (only `false`). They can come from two places:

1. Process environment variables, which win.
2. One optional file: `.env` in the repository root. Copy `.env.example` to create it, and save it as UTF-8.

Each place is checked by itself. A prohibited value in either one stops `dev`, `build` and `preview`, even when the other says `mock`. Any other `.env` file in the repository root or in this folder, such as `.env.local`, also stops them.

## Check it

| Command, from the repository root                                 | Purpose                                                                          |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `pnpm check`                                                      | Lint, types, unit tests, refused configurations, build, secret scan and licenses |
| `pnpm --filter @ai-hub/web-demo exec playwright install chromium` | Download the test browser once                                                   |
| `pnpm test:e2e`                                                   | Browser tests against the production build                                       |
| `pnpm check:config`                                               | Run the real commands with live and unknown settings, and expect refusal         |
| `pnpm check:env`                                                  | Report provider credentials by name only                                         |

The QA folders in the repository root run with the same commands, and linting and type checks cover them:

- `pnpm test` runs `*.test.ts` and `*.spec.ts` files in `tests/integration`, with outbound network access blocked. Run only that folder with `pnpm test tests/integration`.
- `pnpm test:e2e` runs the same file names in `tests/e2e` against the production build. Run only that folder with `pnpm test:e2e --project=qa`.

Both folders may be empty or missing. A file with any other name is not run as a test.
