# ADR-027 — Real AI answers under an approval with an amount and a last day

Date: 2026-12-30
Status: proposed. It is accepted only by Rayyan
Owner: Coordinator (P7-00), reviewed by QA

## Problem

Rayyan started Phase 7 on 2026-12-30, at Rp0, and chose OpenAI with prepaid credit as the source of the first real answers. A first test with invited people in simulated mode, planned after gate G6, was closed by Rayyan on the same day **without results**. Nothing in this repository may refer to it as a passed test.

Before a first real question, AI Hub needs a ledger in real money, a way to send one request, a safe place for the key, honest results for calls that were stopped or cut off, and a switch that nobody can forget to turn off. [LIVE-ADAPTERS.md](../../packages/providers/docs/LIVE-ADAPTERS.md) lists these gaps.

**This record approves no call, key, purchase, server or test with people.** Everything is built and tested with a pretended provider on the same computer. The first real call needs Rayyan's own approval of the provider, the amount and the last day.

## Decision

### Scope of the first step

- One account, one provider, one model, one call at a time, on one computer. Only questions of the kind `ask`.
- **Only the question itself is sent**, with the fixed rules of the adapter. No file, note, page, instruction or earlier message. The screen says so before the first question.
- At most 2,000 characters in the question and 1,500 tokens in the answer. An approval has at most 100 calls and 31 days. These are upper bounds in the contract. The approval names its own numbers.
- Comparisons, councils, reviews, research, files, tools, workflows and schedules stay simulated.

### The approval is the switch

- A call can start only if **all** of these hold, and each is checked again in the transaction that reserves its money or directly before it is sent:
  1. The server was started with live mode and a usable key. The default is off.
  2. There is an approval, its time includes the longest duration of the call, and nobody has ended it.
  3. The account and the model are the ones that it names.
  4. Fewer calls than allowed were made, and no other one is going on.
  5. The highest cost of this call fits into what is left.
  6. The price, the tax and the exchange rate are complete and current (ADR-026).
- An approval is written only by a command on the computer of the server. Its numbers are never changed. More money or more time needs a new one, and the old one ends with it.
- **No route starts, raises or prolongs an approval.** An administrator can only end it, at once and for good.
- The end needs no working clock job: it is part of the check of every call.
- The pause for everyone (ADR-026) stops real calls too.
- The demo page, the Windows app and the browser extension stay without any way to real calls. The server started without live mode behaves exactly as in Phase 6.

### Real money is kept apart

- Real amounts are whole micro-rupiah (ADR-003), in **tables of their own**. The tables of simulated credits and their rule that they hold nothing else stay as they are. No query adds both.
- The entries are never changed or deleted, like those of simulated credits.
- The highest cost is reserved and committed before anything is sent. A call counts as used from then on, also if it fails.
- Three results are possible for a call that was sent:

| What is known | Money |
| --- | --- |
| The provider reported its usage, and it fits the request | The exact cost is booked, the rest is free again. Also if the answer was refused, empty or cut off |
| Anything else, also a stop, silence, an error status or a lost connection | The whole reservation stays held |
| The provider billed more than was reserved | The real amount is booked, and the approval ends |

- Only a call that provably never left the server gives its reservation back. If the server ends between the reservation and the result, the money stays held.
- An administrator books a held call from the records of the provider. Unlike simulated credits, an amount above the reservation is accepted, because the money is gone. It ends the approval.
- Nothing is released because time has passed. The comparison of counters and entries includes the new tables, and a difference stops real calls.
- The person sees real costs in rupiah and never as credits.

### What a call says about its end

- `run.completed` and the stored message can have `cutOff: "output_limit"`. The answer is shown and paid, with a sentence that it is not complete.
- A failed call can report its usage before `run.failed`. Then its exact cost is known although there is no answer. The adapters do this instead of holding such a call.
- After a stop, the engine waits a short time for what the adapter reports, and takes it as unknown if nothing comes. It never treats a stopped real call as free.
- The engine passes the result on for each call and not only for the whole task.
- An open page from before 2.12.0 refuses fields that it does not know. So the new page has to ask for live mode with its requests, also for the export, and otherwise gets nothing with the new fields. The part that stores `cutOff` in the browser follows ADR-009 for older tabs.

### Sending

- The only code that can send lives in the server, not in the package of the adapters, which still cannot send anything. It knows one HTTPS address, fixed in the code for each provider. No setting, request or answer can change it. Tests pass in another way to connect.
- It sends once. It follows no redirect, repeats nothing, uses no cookie and no proxy from the environment, and keeps the normal check of certificates.
- Logs contain the ID of the run, the kind of the result and the duration. They never contain the question, the answer, a header, an error text of the provider or the key.

### The key

- The key is in a file on the computer of the server, outside the repository. A setting names the path. The setting never holds the key itself.
- The server refuses to start in live mode if the file is missing, empty, inside the repository, a link, or readable by other users.
- The file is read for each call, so that deleting it stops new calls at once. The key is only ever in the header of the request.
- The key never gets into the database, an export, a page, a child process, GitHub or a chat. Rayyan creates it and puts it into the file. Nobody else needs to see it.
- **Withdrawing the key at the provider is the only stop that does not depend on AI Hub.** It stands in the instructions for the first call.

### Contract 2.12.0

| New | For |
| --- | --- |
| `CreateLiveEstimateRequest`, `CreateLiveRunRequest` | Routes of their own. The routes for simulated tasks go on refusing live mode |
| `LiveApproval`, `LiveStatus` | The numbers of the approval, what is used, and the reason why it is off |
| `LiveHeldList`, `SettleLiveHeldRequest` | Calls whose cost nobody knows yet |
| `cutOff` | Answers that end at the limit |

A refused start has the code `MODE_DISABLED` and the reason of `LiveStatus` in `details.reason`. The routes begin with `/real`, so that the test that no part of the product uses the folder `live` of the adapters stays as strict as it is. They do not exist until they are built.

## Order of the work

| Task | Builds | After |
| --- | --- | --- |
| P7-05 | Migration, ledger, approval, results of each call in the engine | P7-00 |
| P7-06 | Transport, key file, start in live mode, all against a pretended provider | P7-00 |
| P7-07 | Screens in both languages | P7-05, P7-06 |
| P7-08 | Independent check | P7-07 |
| P7-01 | The first real call | P7-08 **and Rayyan's own approval of the provider, the amount and the last day** |

Never more than two at once. Tests with invited people (P7-02) stay blocked. They need hosting, HTTPS, backups and decisions of their own.

## Rejected

| Alternative | Reason |
| --- | --- |
| Real money in the tables of simulated credits, with another unit | One wrong sum would mix both, and the rule that protects the simulated ledger would have to go |
| An amount and a last day as settings | A setting has no history, and a restart could forget what was used |
| A button that switches real calls on | A stolen session could spend money |
| Releasing a held call after some time | The provider may bill it later |
| The key in an environment variable | Child processes and error reports can contain it |
| The package of the provider | It repeats calls, reads keys by itself and has its own network access (ADR-026) |

## Limits

- The highest cost relies on the assumption that a token has at least one byte and that the provider adds at most 1,000 tokens. Only a real call can confirm it.
- Somebody who controls the computer can read the key and change the database.
- Stopping a call may not stop its cost at the provider.
- The tax for a customer in Indonesia and the smallest purchase of credit are not confirmed by OpenAI's own pages. While the tax is missing, no price is complete and AI Hub refuses every real call.
