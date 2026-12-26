# Controlled browser

The separate browser of the local server. It opens only the practice site, which is in memory. The decisions and limits are in [ADR-024](../../docs/decisions/ADR-024-controlled-browser.md).

| File                  | Purpose                                                             |
| --------------------- | ------------------------------------------------------------------- |
| `src/find-browser.ts` | Looks for Chrome, Edge or Chromium where they are usually installed |
| `src/launch.ts`       | Starts it with an empty profile and without a network               |
| `src/session.ts`      | Carries out one action after the other                              |
| `src/inspect.ts`      | Reads an element, its form and its page, without trusting the page  |
| `src/sensitive.ts`    | Refuses to sign in, pay, upload or delete                           |

## Tests

`pnpm vitest run workers/agent` needs an installed Chrome, Edge or Chromium and fails without one, because a skipped test would say nothing. The browser of the tests in this repository is found as well: `pnpm --filter @ai-hub/web-demo exec playwright install chromium`.
