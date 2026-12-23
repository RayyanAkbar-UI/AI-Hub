# ADR-002 — Indonesian-first localization

Date: 2026-12-23
Status: accepted by Rayyan at G0 on 2026-12-23, including the limits documented here
Owner: Coordinator until G0, then Frontend for catalogs

## Decision

- `packages/i18n` holds two typed catalogs. The Indonesian catalog defines the keys. A missing or extra English key fails the type check and a separate runtime test.
- Messages use ICU syntax through `intl-messageformat` 12.2.1 (BSD-3-Clause). Parameters are declared once in `params.ts`, checked at compile time for callers and at test time for both catalogs.
- The app never reads the browser or device language. A missing, invalid or unreadable preference gives Bahasa Indonesia.
- The choice is stored in localStorage and read before the first render. Since contracts 2.0.0 its key contains the epoch of the stored state, as described in [ADR-009](ADR-009-tab-safe-state.md). Before that it was the single key `ai-hub.locale`. If storage is blocked, switching still works until the page closes.
- Task data lives in IndexedDB and preferences live elsewhere, so a language switch writes no task data.
- Saved data and errors carry codes. Only the interface turns them into text.
- Numbers, dates and rupiah use `Intl`. Times are stored in UTC and shown in Asia/Jakarta with the zone name.
- The custom lint rule `ai-hub/no-hardcoded-ui-text` rejects literal text in JSX and in readable attributes such as `aria-label` and `placeholder`.

Answer language is resolved separately: explicit instruction in the prompt, saved preference, language of the prompt, then interface language. Prompt detection is a small word list meant for demo fixtures only.

## Rejected

- i18next: its keys and parameters need extra tooling to reach the same checks, and its language detection is the behavior to avoid.
- A home-made formatter: English plurals and number formats would have to be rebuilt.

## Limits

- The lint rule reads JSX. Text built in a plain function and passed in as a variable is not detected, so reviews still matter.
- The Indonesian wording has not been reviewed by a native-speaking editor. Rayyan should check it at G0.
- Some catalog keys come from the localization spec and wait for Phase 1 screens.
