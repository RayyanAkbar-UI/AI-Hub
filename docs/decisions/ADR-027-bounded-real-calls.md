# ADR-027 — Real AI answers under an approval with an amount and a last day

Date: 2026-12-30
Status: accepted by Rayyan on 2026-12-30, with the merge of P7-00 (PR 74)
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

- A call can start only if **all** of these hold. The section "The order of start, stop and settlement" says when they are checked:
  1. The server was started with live mode and a usable key. The default is off.
  2. There is an approval, its time includes the longest duration of the call, and nobody has ended it.
  3. The account and the model are the ones that it names.
  4. Fewer calls than allowed were made, and no other one is going on.
  5. The highest cost of this call fits into what is left.
  6. The price, the tax and the exchange rate are complete and current (ADR-026), and the highest cost of a call is proven.
  7. Nothing is paused for everyone.
- An approval is written only by a command on the computer of the server. Its numbers are never changed. More money or more time needs a new one, and the old one ends with it.
- **No route starts, raises or prolongs an approval.** An administrator can only end it, at once and for good.
- The end needs no working clock job: it is part of the check of every call.
- The pause for everyone (ADR-026) stops real calls too.
- **Whether real calls are on is one question, and whether this request fits is another.** `LiveStatus` answers the first with nothing or with one reason. `liveOffReasonOf` in the contract is the only place that decides it, and its order is fixed: `not_configured`, `not_approved`, `stopped`, `ledger_mismatch`, `paused`, `outside_period`, `calls_used`, `amount_used`, `price_incomplete`, `cost_not_bounded`, `busy`. Then a request can still be refused, in this order: `other_model`, `above_accepted`, `above_remaining`. An account that the approval does not name gets `other_account` before anything else and learns nothing more.
- The demo page, the Windows app and the browser extension stay without any way to real calls. The server started without live mode behaves exactly as in Phase 6.

### The highest cost must be proven

- The reservation is the most that the provider can bill for the call **according to its own documentation**. It is not an estimate from the length of the question.
- The bound of the input is the longest input that the provider documents for the model, because nothing that it adds can go beyond that. The bound of the output is the limit in the request, which the provider documents to include reasoning. Every token of the input counts at the highest rate of any length and any kind, also of a write to the cache. Fees, tax and the buffer of the exchange rate come on top, and the sum is rounded up once.
- A smaller bound is allowed only if an official page of the provider states it for this kind of request. The page and the day of reading are in the price record. **A count of bytes, an assumption or the observation of real calls never lowers the bound.**
- If one of these parts is missing, contradicting or older than 30 days, the reason is `cost_not_bounded` or `price_incomplete`, and nothing is sent. The approval cannot override it.
- This reserves far more than a short question costs, and what was not used is free again after each answer. A held call therefore blocks a large part of a small approval. That is intended. The command that writes an approval shows how much one call reserves, and refuses an amount that is too small for a single one.
- The count of bytes stays as a second check: a report above it contradicts the request, so the call is held and the reason is shown.

### The order of start, stop and settlement

There is one server process, which holds its place in the database (ADR-013). Every step below is one transaction and takes its locks in the same order: the row of the pause, the row of the newest approval, the reservation.

1. **Reserve.** All conditions are checked and the highest cost is reserved. Commit.
2. **Mark.** The state is read again under the locks, with the time, the key and the price, and without counting the reservation of this call against itself. If real calls are off, the reservation is given back and nothing is sent. Otherwise the call is marked as sent and counted. Commit.
3. **Send.** The signal to stop is checked and the request handed to the transport in the same step of the program, with no waiting in between. If the signal has come, nothing is sent, and the money is held all the same, because the mark is there.
4. **Settle.** The result is booked once. A second result for the same call changes nothing.

- The end of an approval and the pause take the same locks, commit, set the signal of every call that is going on, and only then answer. So there are exactly two cases. A stop that commits before step 2 means that nothing was sent and nothing is held. A stop that commits after step 2 means that the money stays held until the cost is known. **After the answer to a stop, no request leaves.**
- If the server ends after step 1, its next start gives the reservation back, because there is no mark. After step 2 the money is held.
- A new approval is refused while a call of the old one is going on. Writing it ends the old one in the same transaction.
- **Held money belongs to its own approval for ever.** It is booked there, also after a newer approval has begun, and never uses or frees money of the newer one. The command shows what is still held from earlier ones before it asks for a new amount.
- A bill above its reservation ends the approval that is current at that moment, whichever one the call belongs to, because the proof of the highest cost was wrong. The reason is then `ledger_mismatch`, and only a new approval after an examination can start calls again.

### Real money is kept apart

- Real amounts are whole micro-rupiah (ADR-003), in **tables of their own**. The tables of simulated credits and their rule that they hold nothing else stay as they are. No query adds both.
- The entries are never changed or deleted, like those of simulated credits.
- The highest cost is reserved and committed before anything is sent.
- Three results are possible for a call that was sent:

| What is known | Money |
| --- | --- |
| The provider reported its usage, and it fits the request | The exact cost is booked, the rest is free again. Also if the answer was refused, empty or cut off |
| Anything else, also a stop, silence, an error status or a lost connection | The whole reservation stays held |
| The provider billed more than was reserved | The real amount is booked, and the approval ends |

- Only a call without the mark of step 2 gives its reservation back. With the mark, only a known cost frees money.
- An administrator books a held call from the records of the provider. Unlike simulated credits, an amount above the reservation is accepted, because the money is gone. It ends the approval.
- Nothing is released because time has passed. The comparison of counters and entries includes the new tables, and a difference stops real calls.
- The person sees real costs in rupiah and never as credits.

### What a call says about its end

- `run.completed` and the stored message can have `cutOff: "output_limit"`. The answer is shown with its cost and a sentence that it is not complete. **Such a message always has a `charge`.**
- If the usage of an answer is not known, the task fails with `UNKNOWN_USAGE`, whether the answer was cut off or not. What has arrived stays visible with `ending: "failed"`, without `cutOff` and without `charge`. The page says that the cost is not known yet and how much is held. It never shows zero.
- A failed call can report its usage before `run.failed`. Then its exact cost is known although there is no answer. The adapters do this instead of holding such a call.
- After a stop, the engine waits a short time for what the adapter reports, and takes it as unknown if nothing comes. It never treats a stopped real call as free.
- The engine passes the result on for each call and not only for the whole task.
- An open page from before 2.12.0 refuses fields that it does not know. So the new page has to ask for live mode with its requests, also for the export, and otherwise gets nothing with the new fields. The part that stores `cutOff` in the browser follows ADR-009 for older tabs.

### Sending

- The only code that can send lives in the server, not in the package of the adapters, which still cannot send anything. It knows one HTTPS address, fixed in the code for each provider. No setting, request or answer can change it. Tests pass in another way to connect.
- It sends once. It follows no redirect, repeats nothing, uses no cookie and no proxy from the environment, and keeps the normal check of certificates.
- Logs contain the ID of the run, the kind of the result, the duration and the status number of the provider's answer, if there was one (P7-09). They never contain the question, the answer, a header, an error text or an error code of the provider, or the key.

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
| `LiveApproval`, `LiveStatus`, `liveOffReasonOf` | The numbers of the approval, what is used, and the reason why it is off |
| `LiveRequestRefusal`, `LIVE_REFUSAL_CODES` | Why a certain request is refused, and the error code of every reason |
| `LiveHeldList`, `SettleLiveHeldRequest` | Calls whose cost nobody knows yet |
| `cutOff` | Answers that end at the limit |

A refused start has its reason in `details.reason` and the code that `LIVE_REFUSAL_CODES` gives for it. Only `busy` may be tried again. The routes begin with `/real`, so that the test that no part of the product uses the folder `live` of the adapters stays as strict as it is. They do not exist until they are built.

## Order of the work

| Task | Builds | After |
| --- | --- | --- |
| P7-05 | Migration, ledger, approval, results of each call in the engine | P7-00 |
| P7-06 | The proof of the highest cost, transport, key file, start in live mode, all against a pretended provider | P7-00 |
| P7-07 | Screens in both languages | P7-05, P7-06 |
| P7-08 | Independent check | P7-07 |
| P7-01 | The first real call | P7-08 **and Rayyan's own approval of the provider, the amount and the last day** |

Never more than two at once. Tests with invited people (P7-02) stay blocked. They need hosting, HTTPS, backups and decisions of their own.

## What has to be tested without a real call

All with a pretended provider on the same computer and a real PostgreSQL. P7-05 and P7-06 write these tests, and P7-08 writes its own ones from this record, not from the code.

| Rule | Test |
| --- | --- |
| Highest cost | At the longest input and output, on both sides of each price step, and for every kind of token: the calculated cost never passes the reservation. Random reports against a separate calculation with fractions |
| No proof, no call | Each part of the proof missing, contradicting or too old: nothing arrives at the pretended provider |
| Limits | An amount exactly large enough, and one micro-rupiah less. The last call allowed and the next one. 30 starts at once |
| Bill above the reservation | It is booked in full, the approval ends, and the next start is refused |
| Order | The program is held at every point between steps 1 and 4, and a stop, a pause, a new approval and the end of the server happen there. The pretended provider counts what arrives |
| Settlement | Twice, by two administrators at once, and for an earlier approval while a newer one is used |
| Unknown cost | No page, export or total shows it as zero |

## Rejected

| Alternative | Reason |
| --- | --- |
| Real money in the tables of simulated credits, with another unit | One wrong sum would mix both, and the rule that protects the simulated ledger would have to go |
| An amount and a last day as settings | A setting has no history, and a restart could forget what was used |
| A button that switches real calls on | A stolen session could spend money |
| Releasing a held call after some time | The provider may bill it later |
| A reservation from the length of the question | It rests on an assumption about how the provider counts, and no number of real calls proves a highest value |
| The key in an environment variable | Child processes and error reports can contain it |
| The package of the provider | It repeats calls, reads keys by itself and has its own network access (ADR-026) |

## As built in P7-06

Built and tested only against a pretended provider on the same computer. No request has left it.

- **Highest cost.** `highestCostOf` of the adapter returns it for a model and an output limit, or says that the price is incomplete or not bounded. It uses the longest input of the price record at the highest rate. For `gpt-6-luna`, 1,500 tokens out, 11% tax and Rp21,500 for a dollar with its buffer, that is about Rp11,000. No smaller bound is built, because no page of OpenAI states one.
- **Order.** The engine passes `mark` to the adapter, which calls it once after its own checks. Between the look at the signal and the transport, the program does not wait. A stop after the mark holds the money, also if nothing was sent.
- **Only the question.** The adapters can also pass on notes, files, pages and earlier answers. The server gets them only through `onlyQuestions`, which checks the task with `LiveTaskRequest` and lets the engine add nothing but the language of the page and `mark`. Everything else is refused as a whole, before the start is stored.
- **Known cost.** The usage is reported before the end, also of a refused, failed or empty answer. If the provider has ended the answer and only the connection is open, a stop, the end of the time or a broken line does not make the cost unknown. More data that makes no sense does.
- **Sending.** `apps/api/src/live-transport.ts`. Each call has an own connection. A test can name a port on this computer and an issuer for its certificate, and has to show a certificate for the real name. No setting leads there.
- **Key.** `apps/api/src/key-file.ts`. Besides the cases above, it refuses a file of another user, a hard link, a file that is exchanged or changed while it is read, and any content that is not exactly one key. All checks are about the opened file, and no error names the path or the content. The key that is in the file when the request leaves is used. On Windows without WSL the server refuses real calls, because it cannot check who may read the file.
- **Start.** `AI_HUB_LIVE_ENABLED=true` and `AI_HUB_LIVE_KEY_FILE` have to come with the command. In `.env` the first one is refused, so that it cannot be forgotten there. `AI_HUB_MODE` stays `mock`, because all other tasks stay simulated. `NODE_DEBUG`, `NODE_DEBUG_NATIVE` and `NODE_TLS_REJECT_UNAUTHORIZED` are refused with it.

## Limits

- The highest cost is as right as the documentation of the provider. If the provider bills more than it documents, AI Hub books it and stops, but the money is gone. Prepaid credit without automatic top-up is the last limit, but not an exact one: OpenAI says that use can go on for a while after the credit has ended, and that the next purchase pays for it. Its automatic top-up is on unless somebody switches it off (read on 2026-12-30).
- Somebody who controls the computer can read the key and change the database.
- Stopping a call may not stop its cost at the provider.
- OpenAI's smallest purchase of credit is 5 US dollars ([its page](https://help.openai.com/en/articles/8264778), a copy read on 2026-12-31). The tax for a customer in Indonesia is not confirmed by its own pages. While the tax is missing, no price is complete and AI Hub refuses every real call.

## As built in P7-05

Built and tested only with a provider that is a part of the test and opens no connection.

- **Tables.** Migration 0009. The money, the approvals, their ends and the entered prices are in tables of their own. The application may read them, but it has no right to change or delete an approval, a price or an entry. The list of runs is shared, because a run holds no money: it has a `mode`, which is set when it is written and never changed. Everything that ends or releases runs looks at it.
- **Commands.** `pnpm --filter @ai-hub/api real status`, `real prices` and `real approve`. `prices` and `approve` show everything, ask once for a word and store nothing without it. `real bill` shows a dollar amount from the records of the provider in rupiah and stores nothing. Days are days in Jakarta, and the last day is included.
- **The mark** repeats every check under the locks, with the price and the tax of that moment. If the highest cost has grown above the reservation, nothing is sent. The adapter is told the reserved amount, and not the higher one that the person agreed to.
- **After a stop** the engine waits one second for the complete result, with the closing of the adapter. A late end does not begin a new wait.
- **A stopped call whose cost nobody knows ends as failed with `UNKNOWN_USAGE`**, and after a stop by the person `cancelRequested` still says so. The end of the approval and a pause set the signal of the call without such a request. The stop of all tasks does both, so there `cancelRequested` depends on what comes first. The money does not. With a known cost it ends as cancelled, and with none sent it is free.
- **A cost is known only after a complete result**: one confirmed report, then exactly one end that fits the answer, and then nothing more. If anything is missing, contradicting or interrupted (a second report, text after the report, no end, an end for another message, something after the end), the cost counts as unknown, whatever number was named before. The adapter of P7-06 decides before its report whether the provider has ended the answer, so a connection that breaks after that changes nothing. What a provider named without proof is shown to the administrator as `reportedMicroIdr` and never booked by itself.
- **Real calls are not counted in the voluntary statistics**, because their consent text speaks of simulated tasks. They do not count towards the 3 unfinished tasks of a person either.
- **Export and deletion.** An export leaves real runs out, unless it is asked with `include=real-runs`. A deletion always covers them. The amounts stay without a name, like those of simulated credits.
- **A difference in the real amounts** stops real calls only. Simulated tasks go on.
- **The connection of both parts.** Only `start.ts` can make one, with the two settings of P7-06. Without them the routes do not exist. With them, real calls are still off until an approval is written. `real approve` takes the highest cost from the price record and the entered parts, and has no way to send anything.
- **The rehearsal** (`apps/api/test/rehearsal.test.ts`) goes the whole way with the commands, the ledger, the adapter, the transport and the key file of the product, to a pretended provider on the same computer. It searches the log, the database, the export, the pages of the administrator and the output of the commands for the key and the question. It does not show that a real provider answers in the same way.

## Amendment of P7-07 (accepted, contract 2.13.0)

Proposed with PR 77 after the review of ChatGPT. The founder accepted it on 2026-12-31, together with the merge of that pull request.

- A stopped or failed answer whose cost is known keeps its `charge` where it is stored, also if it has no text. If nothing was sent, that is an amount of zero. So the notice, the history and the export name the same cost.
- An amount that is only held is never stored with an answer, because an administrator can book another one later. The history and the export say that the cost is not recorded there and point to the page Real AI.
- For this, `Message` allows `charge` together with `ending` in live mode only. Nothing changes for simulated answers, for `cutOff` and for the ledger.
