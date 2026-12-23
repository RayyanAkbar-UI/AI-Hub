# ADR-006 — Mock-only safety controls

Date: 2026-12-23
Status: accepted by Rayyan at G0 on 2026-12-23, including the limits documented here
Owner: Coordinator, reviewed by QA and Security

## Decision

| Control | Behavior |
| --- | --- |
| Configuration | Unset means mock. Any other mode, a live flag of `true`, or an unknown or empty value stops the build and the app. No variable can enable live mode. |
| Configuration sources | Process variables and one file, `.env` in the repository root. Each is checked separately, so an allowed value never hides a prohibited one. Any other `.env` file in the root or the app folder is refused. `pnpm check:config` proves this with the real commands. |
| Client environment | The build reads two named variables. No other variable reaches the browser. |
| Browser | The built page has a Content-Security-Policy with `connect-src 'none'`. A second guard wraps fetch, XHR, WebSocket, EventSource and sendBeacon. |
| Unit tests | Every test process rejects non-loopback TCP connections before DNS, and all UDP. A test calls real provider hostnames and expects rejection. |
| Browser tests | Every test fails if the page contacts another host. |
| Credentials | `pnpm check:env` reports credential variable names, never values, and fails if it finds one. |
| Secrets | `pnpm scan:secrets` checks repository files and the build. CI also runs gitleaks over the full history. |
| Supply chain | Locked exact versions, a seven-day minimum age, blocked install scripts, a license allowlist and `pnpm audit`. Actions are pinned by commit. |

## Correction after QA, 2026-12-23

The first version kept `.env.example` in the root but read `.env` from `apps/web-demo`. A live setting in the root file was therefore ignored instead of refused. The app stayed in mock mode, but the refusal was missing.

## Limits

- The Node guard does not cover child processes or native modules.
- The browser guard is not a sandbox. It backs up the Content-Security-Policy.
- The policy is a `<meta>` tag, so it cannot set `frame-ancestors`. A real host should send it as a header.
- The Vite development server runs without the policy, because it needs a socket and inline styles.
- Demo data is stored unencrypted in the browser, and the About panel says so.
- Pattern-based scanners can miss unusual secrets.
