# AI Hub web demo

The Phase 0 screen: one simulated task flow in Bahasa Indonesia and English. No API key, account or network connection is needed. All answers are fixed samples.

## Run it

Requires Node 26.15.1 or later in the 26 line, and pnpm 12.30.1 (`npm install --global pnpm@12.30.1`).

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Offline use needs the production build: `pnpm build`, then `pnpm --filter @ai-hub/web-demo preview`.

## Check it

| Command, from the repository root                                 | Purpose                                                  |
| ----------------------------------------------------------------- | -------------------------------------------------------- |
| `pnpm check`                                                      | Lint, types, unit tests, build, secret scan and licenses |
| `pnpm --filter @ai-hub/web-demo exec playwright install chromium` | Download the test browser once                           |
| `pnpm test:e2e`                                                   | Browser tests against the production build               |
| `pnpm check:env`                                                  | Report provider credentials by name only                 |
