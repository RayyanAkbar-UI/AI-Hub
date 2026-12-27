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
| Browser | The built page has a Content-Security-Policy with `connect-src 'none'`. A second guard wraps every way to connect that the browser has, and refuses the ones that AI Hub does not need (ADR-026, step B). |
| Unit tests | Every test process rejects non-loopback TCP connections before DNS, all UDP, DNS queries, Windows pipes on other computers and worker threads. A test calls real provider hostnames and expects rejection. |
| Browser tests | Every test fails if the page contacts another host. |
| Credentials | `pnpm check:env` reports credential variable names, never values, and fails if it finds one. It knows the names of common AI, media, search, cloud and payment services, and reports any name with `API_KEY`, `SECRET_KEY` or `SERVER_KEY`. |
| Secrets | `pnpm scan:secrets` checks repository files and the build. CI also runs gitleaks over the full history. |
| Supply chain | Locked exact versions, a seven-day minimum age, blocked install scripts, a license allowlist and `pnpm audit`. Actions are pinned by commit. |

## Correction after QA, 2026-12-23

The first version kept `.env.example` in the root but read `.env` from `apps/web-demo`. A live setting in the root file was therefore ignored instead of refused. The app stayed in mock mode, but the refusal was missing.

## Correction before P2-01, 2026-12-24

QA-04: the Node guard let a host through if an empty `path` stood next to it, and covered neither worker threads nor DNS queries. While fixing it and in an independent check, more ways were found and closed: `localhost` with a lookup function of its own, unusual spellings of a port, a host that changes between two reads, Windows pipes on another computer, and Node's own support for a proxy. A process that was started with that support refuses to run, because a proxy on this computer looks like a local connection. No project code used any of them. A worker thread is refused completely, because it would start with its own unguarded modules. Code that needs one in a test has to bring its own guard first.

QA-05: `pnpm check:env` missed names such as `AZURE_OPENAI_KEY` and `AWS_SECRET_ACCESS_KEY`. It also reported settings such as `OPENAI_MAX_TOKENS`, which hold no credential.

## Limits

- The Node guard protects against mistakes in our own tests, not against code in the same process that sets out to avoid it.
- The Node guard does not cover child processes, native modules, or code that itself speaks to a proxy on this computer.
- The rules for Windows pipes are tested as text on Linux. No test has tried to reach another Windows computer.
- The browser guard is not a sandbox. It backs up the Content-Security-Policy.
- The policy is a `<meta>` tag, so it cannot set `frame-ancestors`. A real host should send it as a header.
- The Vite development server runs without the policy, because it needs a socket and inline styles.
- Demo data is stored unencrypted in the browser, and the About panel says so.
- Pattern-based scanners can miss unusual secrets. `pnpm check:env` reads names only, so "0 found" is no proof.
- Some cloud development machines set AWS names of their own, and `pnpm check:env` reports them there. The project does not use them. Leave them out of the check with `env -u NAME`, and never add an exception to the script.
