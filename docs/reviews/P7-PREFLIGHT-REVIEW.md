# Review before the first real call: P7-08

- **What was checked:** everything that a first question to a real provider would use, on `phase/p7` at `3793174ffcdb84a72b70f77ba80c19c66cb0271c` (P7-00, P7-05, P7-06, P7-07 and P7-09). Checked on 2026-12-31 by a thread that wrote none of this code.
- **How:** with a pretended provider on `127.0.0.1` over TLS, invented keys and invented prices. The provider, the calculation of costs and the audit of the records are written from [ADR-027](../decisions/ADR-027-bounded-real-calls.md) and share no code with the product.
- **No real call, key, purchase or server was used, and none is approved.** Cost: Rp0.
- **Recommendation:** no known fault of the software speaks against asking the founder about a first call. **This is not a proof that a real call works or what it costs**, see "What stays unproven". The conditions below belong to the first call.
- **This pull request** adds tests, records and this review. It changes no product code.

## Proven with a pretended provider

| Rule | How it was tried | Result |
| --- | --- | --- |
| Nothing is sent without a confirmed amount | Enter, Ctrl+Enter, Cancel, Escape, going back, a reload, a new tab, a price that rises while the person reads. The provider counts connections | PASS |
| One confirmation sends one question | A second Enter after 0 to 200 ms, a held Enter key, a double click, a double tap, a second tab | PASS |
| The confirmation shows what is sent | A long question with odd characters, in a window of 320 by 256, compared with what arrived. An amount for an older text is dropped | PASS |
| The highest cost is never passed | Both sides of each price step, all kinds of tokens and random reports against a separate calculation with whole numbers | PASS |
| No proof, no call | Each part of the price missing, contradicting or too old. Nothing reached the provider | PASS |
| Limits | Exactly enough and one micro-rupiah less, the last call and the next one, 30 starts at once, the end of the last day | PASS |
| Stop, pause, new approval and a killed server | At every step between the reservation and the booking, and at 40 random moments | PASS |
| Money of unknown cost stays held | A stop, silence, 401, 429, 500, a broken line, a killed and a restarted server | PASS |
| An unknown cost is never shown as nothing | Notice, conversation, reload, both exports, total, administrator. The browser does not keep the held amount | PASS |
| A known cost stays with an incomplete answer | An answer that failed, and one without any text: conversation, reload, both exports (contract 2.13.0) | PASS |
| Booking | Twice, by two administrators at once, above the reservation, for an earlier approval. A bill is printed so that the page reads the same amount in both languages. "1,250" is refused, because it could mean two amounts | PASS |
| The key | Missing, empty, readable for others, a link, inside the repository, deleted or exchanged at each step. It is in no log, database, page, export or browser storage | PASS |
| The log | Has the status number of the answer, and no other word of it, of the question or of the key | PASS |
| Other people | Nobody but the named person and the administrators learns of an approval. An administrator does not see whose question it was | PASS |
| The demo page, the Windows app and the extension have no way to a real question | Their built files hold no address of these routes. The Windows app shows the files of the demo page | PASS |
| Simulated credits | Not changed by a real call. Compared row by row | PASS |
| Whole way by keyboard, with one account that asks and administrates | Question, confirmation, answer, cost, history, both exports, end of the approval, in both languages | PASS |
| Layout and accessibility | Each state of money in both languages and themes, in 1280 by 800, 320 by 640 and 320 by 256 (400% zoom), with axe | PASS |
| A bad day | With an example approval of Rp40,000: after one fault and one stop, a further question fits. After a third unknown cost nothing more starts, and the amount is not passed | PASS |
| The commands and the written steps | Followed once from a clean copy to the end of the approval, with the pretended provider in place of the start command | PASS after corrections of the steps |

In part 1, six faults were put into the product on purpose, one after the other. The tests noticed each of them. The tests of the second Enter failed before PR 77 was corrected.

## What stays unproven without a real call

| Open | Why it matters |
| --- | --- |
| **What the provider really bills**, and whether its answers look as documented | Every answer here was invented. If a field is missing, AI Hub holds the highest cost |
| **The tax for a customer in Indonesia, and a fee for buying credit** | Not confirmed by OpenAI's own pages. Both have to be read on the payment page. Without an entered value, AI Hub refuses every call |
| **Whether the provider's records show amounts with or without tax** | `real bill` expects them without |
| **Whether the records show a single question at all** | One question costs a small part of a cent. If only a rounded total is shown, a held cost cannot be booked for certain and stays held |
| **When prepaid credit really ends** | OpenAI says that use can go on for a while after it has ended |
| Prices | Read on copies of the official pages of 2026-12-28 to 31. They count as too old 30 days after they were recorded |
| The smallest purchase | 5 US dollars on OpenAI's help page, a copy read on 2026-12-31 |
| QA-P6-04B-01, the Windows failure from G6 | Still open, and still blocks giving the Windows app to anyone. It does not touch real calls |

## Findings

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| QA-P7-08-01 | Low | A key of a project with processing in a chosen region costs 10% more at OpenAI, and AI Hub does not see it | **Open**, a condition of the first call |
| QA-P7-08-02 | Low to medium | A quick second Enter or a held key stopped the question that was just sent, and its highest cost could stay held | Fixed in PR 77, checked here |
| QA-P7-08-03 | Low to medium | "1,250", copied from the English output of `real bill`, was read as Rp1.25 on the Indonesian page | Fixed in PR 77 and 79, checked here |
| QA-P7-08-04 | Low | A refused key, missing credit and a fault of the provider looked the same everywhere | Fixed in PR 79 with the status number in the log, checked here |
| QA-P7-08-05 | Low | If the state could not be read, a held cost said that it belonged to an earlier approval | Fixed in PR 77, tested there |
| QA-P7-08-06 | Very low | A sentence called the fixed rules the same for every question, although they name the language of the page | Fixed in PR 77, read here |
| QA-P7-08-07 | Low | The sign-in page says that no AI model is called and nothing is charged, also on a server that was started for real calls. Before the sign-in, the page cannot know it. The consent there does not name the provider | **Open.** No harm for the founder, who approves each call. It has to be corrected before anybody else uses such a server |

## Conditions of a first call

1. The founder's own approval of the provider, the amount and the last day, and of the purchase and the key.
2. A key from a project without a region. Automatic top-up switched off by hand.
3. Tax, fee and exchange rate read on the day, with their pages.
4. The first bill is compared before the second question. If a cost is unknown, nothing more is asked until the reason is clear.
5. Only the founder asks. For anybody else, the consent text (QA-P7-08-07) and the conditions of G6 come first.

## Commands and results

Linux, Node 26.15.1, pnpm 12.30.1, PostgreSQL 16, on `3793174` with the tests of this pull request. No retry was used.

| Command | Result |
| --- | --- |
| `vitest run`, in two parts | 6,451 of 6,452 passed. The one failure was made by the new browser test, which imported a package that only the server may use. The import was moved. That test and the new ones were then run again: 243 of 243 passed |
| `pnpm test:e2e` | 795 of 795 passed, 43 of them new |
| `pnpm lint`, `pnpm typecheck`, `pnpm check:config`, `pnpm check:licenses`, `pnpm scan:secrets` | Passed |

**NOT RUN:** any real provider, key or payment; everything at OpenAI's own site; the start command of the product with an approval, because it would send to the real address; the steps on the founder's laptop; Windows, macOS, phones, other browsers, a real screen reader. The tests of the installed Windows app run on GitHub only.

## New tests

| File | What it does |
| --- | --- |
| `tests/integration/phase7-order.test.ts` | Stops, pauses and kills at every step of a call |
| `tests/integration/phase7-costs.test.ts` | Costs calculated a second time, and missing proofs |
| `tests/integration/phase7-server.test.ts` | Limits, bookings, the key, other people, traces |
| `tests/integration/phase7-trial.test.ts` | A small approval on a bad day, the log and the commands |
| `apps/web-demo/e2e-server/phase7-real.spec.ts` | The whole way in a browser, in both languages |
| `tests/integration/phase7-support.ts` | The pretended provider, the separate calculation and the audit |

`apps/api/test/engine.test.ts` has 30 seconds for one test that does six whole tasks. It was only slow under load: alone it takes about 1.8 seconds. No check was removed.
