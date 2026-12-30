# ADR-026 — Spending limits, access, privacy and connections that stay off

Date: 2026-12-27
Status: accepted by Rayyan on 2026-12-27, with the merge of P6-00 (PR 64)
Owner: Coordinator (P6-00), reviewed by QA

## Problem

Phase 6 prepares AI Hub for a later test with invited people and real providers (R16, R17). Before anybody decides about such a test, the limits, the way to stop everything, the end of an account and the rules for personal data have to work and be proven with simulated credits.

This record fixes the shared contract 2.10.0 and the rules. Rayyan approved simulated AI only, at Rp0. **No provider is called, no key exists, nothing is hosted, and nobody is invited.** Each of these needs its own decision by Rayyan after gate G6.

## Decision

### Spending limits

- The amounts stay simulated credits. The database still refuses any other unit, so real money needs a new migration and a new decision.
- **The limit of a period comes only from the setup command on the computer of the server.** No route and no role of the server can raise it, also not for an administrator.
- An administrator sees the limit, what is used, reserved and held, and a warning at 50, 75 and 90 percent. The warning counts reserved credits as used. Reaching one is recorded once for each period and level.
- A task whose highest cost does not fit into what is left is refused before it starts, so the limit cannot be passed. A person has at most 3 unfinished tasks at the same time.
- **A pause for everyone has a reason:** an administrator, a charge above its reservation, or amounts that do not fit together. The server may pause on its own. Only an administrator ends a pause.
- Stopping goes further than pausing: an administrator can also stop all unfinished tasks. Each ends like a task that its person stopped, and what is not known stays held.

### Held credits

- If the usage of a task is unknown, its credits stay held, as ADR-013 says. An administrator now sees these reservations, without the person and the content, and books what was really used. The rest returns to the person.
- An amount above the reservation is refused. The same amount again changes nothing, and another one is refused.
- Nothing is released because time has passed. A guess could charge or give back the wrong amount.

### Reconciliation

- At its start and once a day, the server compares every counter with the entries of the ledger, which are never changed: periods, allowances and reservations.
- If anything differs, new tasks are paused and the numbers of the differences are shown. The server repairs nothing by itself.
- **Wrong amounts are shown as they are stored.** `BudgetStatus.integrity` is `inconsistent` if the last check found a difference or if the amounts themselves cannot be right. Only then may they break the rules of ordinary amounts, and only together with a pause. It is separate from the reason of the pause, because the first reason stays. The page says it clearly and does not hide, cap or correct a number.
- The amounts and the result of the check are read in one snapshot, so that a task in the same moment does not look like a difference.
- **Ending a pause checks again first.** The new check and the end of the pause are one transaction that keeps new reservations out. If anything still differs, the pause stays, whatever its reason is, and the request is refused with `RUNS_PAUSED` and `details.reason = "ledger_mismatch"`. After a check without differences the state is `consistent`, but tasks start only once an administrator has ended the pause.
- No route corrects a counter. That is done on the computer of the server, from the entries of the ledger, and needs Rayyan's decision for each case. The entries themselves are never changed.

### Access

- The access of a tester ends 30 days after the invite was redeemed, or when an administrator ends it. The server decides this at each request, not the page.
- **After the end, a person can still sign in, read, export and delete what is theirs.** They cannot start tasks, add content or renew the access. 30 days later the server deletes the content as if the person had asked for it.
- Ending the access also ends the sessions and stops the unfinished tasks. An unused invite is revoked in the same way and then cannot be used.
- An administrator sees invites with their state and credits, but no name, address, question, answer or file.
- An administrator has no end of access, and nobody can end the access of the last one.

### Request IDs

- Before the browser stores a question, the server reserves its request ID together with its kind, normal or temporary. The first kind stays, also if two browsers ask in the same moment. This closes the accepted gap of [ADR-020](ADR-020-suggestions-and-reviews.md). `GET /requests/:id` goes away with it.
- An ID that no task used is forgotten after one day.

### Usage statistics

- Off by default. A person can switch them on and off at any time, and nothing else depends on it.
- What is counted is the day, the kind of task, the mode, how it ended, its duration and its credits, under a random number that is new with each consent. There is no field for a question, an answer, a file, an address, a model or a task ID.
- Withdrawing the consent deletes everything that was counted. The rest is deleted after 60 days.
- An administrator sees totals only. **Each row needs at least 3 different people of its own**, not only 3 people overall. A row with fewer is left out, and the page says that small groups are not shown. There is no grand total from which a missing row could be calculated.
- Two totals at different times can still tell something about a person who joined or left between them. P6-01 reduces this and says in this record what stays possible.
- Temporary chats are never counted.

### Feedback

- Voluntary. A rating and an optional text, sent only when the person presses the button. The page says before who reads it and how long it stays. Nothing is added to it, also no technical data.
- The administrator sees it without the person and with the day only. The person sees it in their export and can delete it. It is deleted with the content of the account.

### Consent texts

- Every consent keeps its version, the language on the screen and its times, as before. The test, project memory, usage statistics and feedback are separate decisions, and none is a condition for another one, except that nobody can take part without the first.
- The texts of a real test need a review by a qualified person before anybody is invited. The project does not give legal advice.

### Connections to providers

- The adapters turn a task into a request of a provider and its answer into the events of AI Hub. **They contain no way to send anything.** Whoever creates one must pass in the transport, and this phase has only one: recorded and invented answers in the tests.
- No file of the product reads a key, names a variable for one, or creates a live adapter. The registry removes the mode `live` whatever it is given, and the server and the page refuse it as before. Tests prove each of these.
- **An unknown price is not zero.** A model can only be usable with a complete record: the provider, its exact name of the model, every rate it bills, the source and its date, the exchange rate and its date, taxes and fees, and the terms for commercial use, training and retention. A missing, expired or unclear part keeps it off, and the reason is shown.
- The highest cost of a call is calculated before it, from the largest rate that can apply and the largest answer that is allowed, always rounded up. If there is no upper bound, the call is refused.
- What a provider reports is billed as the provider bills it: no part twice, and a report that is missing or contradicts itself counts as unknown.
- A call is never repeated by itself, because a lost answer may have been billed.
- A question, a file or a page is passed on as data and apart from the instructions of AI Hub, as `ModelCall` asks.
- No package of a provider is added.

### What the screens show

- The administrator gets a page for the budget, held credits, invites, feedback, totals and the stop. It appears only on the server page and only for the role, and the server checks the role itself.
- Real providers are shown as not available, with the reason. **There is no switch for them**, not even a disabled one that a changed setting could enable.

### Contract 2.10.0

| Area | New |
| --- | --- |
| Access | `AccountAccess`, `Account.access`, `InviteList`, `POST /admin/beta/invites/:id/revoke` |
| Budget | `BudgetStatus` with its `integrity`, `budgetIntegrityOf`, `alertPercentOf`, `PauseReason`, `Reconciliation`, `HeldReservationList`, `SettleHeldRequest`, `POST /admin/beta/stop` |
| Request IDs | `ReserveRequest` for `POST /requests` |
| Privacy | `SetStatisticsConsentRequest`, `UsageStatistic`, `StatisticsSummary`, `Feedback`, `SendFeedbackRequest`, `FeedbackList`, three lists in `AccountExport`, `Account.statisticsConsent` |

`BETA_LIMITS` holds the numbers above. The new fields of an existing body are optional, so a new page can read an older answer. An older page refuses unknown fields and must not be used with a newer server; both are delivered together. Nothing that a browser stores changes. **Until its part is built, a new route does not exist** and answers like every unknown address. `GET /admin/beta/spend` stays until `GET /admin/beta/budget` replaces it.

What a price record looks like is not a shared contract. It stays inside `packages/providers`, because no page and no route needs it.

## As built in P6-01

### Step A: limits, held credits, reconciliation, access, request IDs

**Answers and refusals**

- `POST /admin/beta/pause` and `/stop` answer with `BudgetStatus`, `/held/:id/settle` with the held reservations that are left, `/invites/:id/revoke` with all invites, and `POST /requests` with 204 and no body.
- The fixed words for `details.reason` are listed in [docs/04](../04-API-AND-DATA-CONTRACTS.md). New are `access_ended`, `open_runs`, `ledger_mismatch` and `last_administrator`.

**Limits and warnings**

- The lock on the allowance of the person lets only one start of this person count the unfinished tasks at a time. The lock on the period does the same for the limit and for the warnings. A warning is a row for its period and level, and a line in the log without a person.
- The limit is also closed to the roles of the server in the database itself: neither may change the limit or the dates of a period, an amount of a reservation, or a recorded check.

**Pause and stop**

- A stop first stores the pause, then stops every unfinished task, and answers with success only once the end of each of them is stored. The same is true for ending an access by hand. A task that was reserved before the pause and has not begun does not begin any more.
- If the end of a task cannot be stored, the answer is `SERVER_FAILED`, which may be repeated. The pause, or the end of the access, is in force all the same. What the task had used is not known then, so its credits stay held.
- **A stop and the end of a pause take turns.** Whoever wants to end a pause during a stop waits until the stop has answered, with success or with an error. So a stop never reports success while tasks may start again. The server keeps this order in its memory, because only one server works on a database. If it ends in the middle of a stop, the pause is stored, and the next start ends all tasks.
- An administrator who ends a pause waits for reservations that are being stored, and new ones wait for the end of the check.

**Reconciliation**

- It runs before the server answers its first request, and again when the last check is older than a day. If the comparison itself is not possible, the server does not start.
- Reading the budget only reads. If the stored amounts cannot be right although nothing is paused, it runs the comparison at once, which pauses, and answers after that.
- The result of a check is stored for ever, also of one that keeps a pause from ending.

**Access**

- Everything that starts or adds something decides about the access inside its own transaction, after its last lock. So a start that waited while the access ended is refused.
- **Unfinished tasks of an access that has expired are stopped within about 20 seconds**, by regular work of the server. This is the only thing with a delay. Ending an access by hand stops them before the answer. In both cases a task that has not begun does not begin, a decision or the end of a pause is refused, and no more file is stored.
- After the end a person can sign in, read, export, stop their own task, withdraw a consent and delete. A test goes through the list of all routes and tries each of them while the access is active, after it has expired and after it was ended, so a new route cannot be forgotten. Only ending an access by hand ends the sessions, and the person can sign in again.
- An account from before migration 0006 gets 30 days from the migration.
- **The last administrator can still delete the own account.** Nobody can be forced to keep one. A pause, its reason and everything else stay as they are, and `setup:database` on the computer of the server then gives an invite for a new administrator. This is the only way to end a pause without an administrator.

**Held credits**

- They are booked in the name of the person, whose balance they change, and the audit entry names the administrator. The administrator learns neither the person nor the task. Zero books them as not used. This closes the limit of [ADR-013](ADR-013-local-server.md) that no route settles them. It works also after the person has deleted the account.

**Request IDs**

- The page asks before it stores a question, for both kinds. The start of a task claims the ID again. Two different kinds at the same moment wait for each other in the database, and the second one is refused.
- A task remembers the kind of its ID for ever, also after the reserved ID is forgotten. So only an ID that no task has used becomes free after a day.

**Not covered**

- A page that reserves an ID and stays closed for more than a day before it sends the question finds the ID free again. The start still refuses the other kind if a task has used it.
- The comparison finds amounts that do not fit the entries. It cannot find an entry that was wrong when it was written, or a database that was changed so that everything fits again.

### Step B: statistics, feedback, retention

**Usage statistics**

- Three tables: the consents with their text, language and times; one random number for each active consent, with its account; and what was counted, which has a column for each field of `UsageStatistic` and no other. No role of the server may read or change the last two. Functions of the database do that, each for one purpose: count a task that has just ended, export, delete, and sum up.
- A task is counted in the same transaction that stores its end. It belongs to the consent that was active when it was accepted. If the person withdraws and agrees again while it runs, it is not counted at all.
- A withdrawal and the end of a task wait for each other at the random number. Whichever comes first, nothing is left. Agreeing to another text ends the consent before it, which deletes what was counted, and gives a new number.
- The credits are those that were charged when the task ended. A task whose credits are held counts with 0, also if an administrator settles them later, because nothing leads from the row back to the task. The seconds begin with the work and include waiting for a decision or a pause.

**Totals**

- The database itself leaves out every row with fewer than 3 people, so no request can ask for less. A test has 20 people of whom 2 did something, and sees nothing.
- `people` is the number of testers who agreed, not of those who did something. An administrator is neither in it nor in a row, because they could subtract what they did themselves.
- The day that is not over is left out, so nobody can watch a total change with each task.
- **What stays possible.** Somebody who compares two totals and knows what happened in between can still learn something about one person:
  - When a person withdraws or deletes the account, their rows disappear at once, as promised. The difference between the totals before and after is what this person did in the groups that are shown.
  - A row that appears when a third person joins the group, or disappears when one leaves, shows that somebody did this kind of task. If only one person did anything that day, the change of the day is theirs.
  - In a group of three, one person can have done almost everything. Two people of a group who tell each other what they did know the rest.
  - An administrator who redeems invites for themselves can fill a group with their own accounts.
  - The administrator also sees the budget as it is now, the exact time of held credits and the exact end of each access. In a small group, that can show when somebody works.
  - So these totals protect against a casual look. They are not anonymous in the strict sense, and the texts of a real test have to say that.

**Feedback**

- A person can keep 50 pieces. The reason of the refusal after that is `feedback_full`. The ID of deleted feedback stays used, so a repeated request does not bring it back. As in [ADR-017](ADR-017-library-storage.md), an ID belongs to one item of the person for ever, and feedback is one of these items: an ID that a project, note, file or instruction has or had is refused, and the other way round.
- The version of the text that the person read, and its language, are stored with the feedback and go with it. The administrator does not see them.
- The administrator gets the day in UTC. Within a day, the order comes from a hash of the ID. Whoever writes a name into the text has told it.

**Retention**

| What | When it is deleted |
| --- | --- |
| Statistics | when their day is more than 60 days ago, or with a withdrawal, or with the account |
| Content, feedback, name, address and password of an account | 30 days after the end of the access, or when the person asks |
| A reserved request ID | after a day |
| The text of a temporary chat | 10 minutes after its end at the latest, as before |

- The server looks for all of it before it answers its first request, and then every 20 seconds. It does not remember when it looked last, so a crash cannot make it forget anything. Each account is deleted in one transaction: after a crash it is complete or gone, never half. If one cannot be deleted, the others still are, and it is tried again.
- The audit record of a deletion by this rule is `account.expired`, and `account.deleted` if the person asked.
- What stays, under an ID that leads to nobody, is the same as in [ADR-013](ADR-013-local-server.md): the ledger, reservations, the consent to the test, and audit records without content.
- A list in a test names every table of the database: which part of the export has it, or why it is not exported, and whether it goes with the account. The test fails if a migration adds a table that is not in the list, and it looks for each value of a person in every table after the deletion.

**Not covered**

- The browser of the person keeps its conversations after the server has deleted the account. Step A2 of P6-04 offers to delete them.
- The deletion does not reach copies of the database, such as backups. There are none today. They belong to the decision about hosting.
- If a page repeats an old request to agree after the person has withdrawn in another one, the consent begins again, with nothing counted before. The account shows it, and it can be withdrawn again.

## As built in P6-04

### Step A1: the page of the administrator and the end of an access

- **The page of the administrator exists only for that role.** Everybody else gets the same screen at `#admin` as at an unknown address, and the page sends no request for it. The server still checks the role with every request.
- Amounts are read when the page is opened, after each change and with a button. The time of the last answer stands beside them, and nothing refreshes by itself.
- **Pause and stop stay usable if nothing can be read.** Only the question before "Stop all tasks" is added.
- An invite is requested once and never repeated by itself, because a lost answer would otherwise make a second one. Its code is shown once.
- **The end of the access is said before it comes.** The account page always names the day. Every view warns during the last 7 days. After the end, what starts a task or adds something on the server is replaced by a sentence. Reading, export, deletion, withdrawing a consent and stopping an own task stay.
- The page asks for the account again as soon as a request is refused with `access_ended`, so an open page notices the end.
- Every reason in `details.reason` has a text. A test compares the list of the page with the list of the server.
- **A refusal for credits names both limits**, the own one and the one for everyone, because the server does not say which one it was.
- **A step of a workflow keeps only the code of its failure, not the reason.** For `QUOTA_EXCEEDED` it therefore names all three possible causes: the own credits, the limit for everyone and 3 unfinished tasks. For `FORBIDDEN` it names the end of the access if the access has ended. The contract stays as it is.

### Step A2: statistics, feedback, totals and the deletion

- **Nothing about statistics or feedback is sent before a click.** Statistics are a panel on the account page and nowhere else. "No" sends nothing, because nothing changes. Both answers look the same. Switching off needs no second question, so that it is as easy as switching on. A test looks at the requests.
- The texts that the person reads have the versions `statistics-1` and `feedback-1`. They say what these totals can't promise: the administrator also sees how many people agreed, and a change in the totals can give a hint about one person.
- An administrator gets neither the question nor the form, because no total ever includes them. Before the first consent the account page says so in one line.
- **Contract 2.11.0 adds `GET /feedback`** with `OwnFeedbackList`. Without it, the page would need the whole export with all files to show a person what they have sent. Only the owner gets it, also after the end of the access. **The export can name the version and the language of the explanation beside each piece of feedback** (`consentVersion`, `displayedLocale`), because the server stores them. The page asks for them with `include=feedback-explanation`. Without that, the answer is exactly the one of 2.10.0, so a page that is still open from before can export, also after the end of an access. The new page can also read the answer of an older server.
- **A broken database connection no longer ends the server.** Every connection has a listener for as long as it lives. The request that used it fails, and the next one gets another connection. A test breaks 40 of each role during parallel requests and checks the ledger afterwards. The connection that holds the place of the server is the exception, as before: the server stops without it.
- A sign-in that meets the deletion of its account gets the same refusal as for an unknown account.
- The page chooses the ID of a feedback and keeps it while the rating and the words stay the same. So the same feedback is stored once although its answer was lost, and changed words get a new ID.
- Beside the totals the page says that only finished days in UTC count, that small groups are not shown, and that tasks with held credits count as 0.
- **The text of the consent to the test is `local-server-5`.** It names statistics, feedback, the deletion 30 days after the access and what stays. Accounts that exist already are not asked again. This is acceptable only because all of them are invented: **a real test has to ask everybody again when the meaning changes.**
- **The deletion by the server does not reach the browser.** The server answers for a deleted account as for a session that is over or an unknown address, and it stays like that, because another answer would tell strangers who had an account. So the browser remembers the random number of each account that was open in it, with the day of its deletion, and nothing else. After that day the entrance offers to delete what is left. Nothing goes without the person, because the clock of the computer can be wrong and this can be the only copy. A sign-in that works, or a clock that is right again, makes the offer disappear. Both values are forgotten with the data.
- Not covered: a browser that was not opened after this version came does not know the day, and one that cannot store it does not offer anything. The data can still be deleted with the data of the browser.

### Step B: real providers, ways to connect and the installer

- **The settings list OpenAI, Anthropic, Google Gemini and OpenRouter as not available, each with its main reasons** from [PRICES-AND-TERMS.md](../../packages/providers/docs/PRICES-AND-TERMS.md) and the day of the check. There is no button and no link. The texts belong to the page. Nothing of the adapters is imported. A test looks at both finished pages for adapters, addresses of providers and names or beginnings of keys.
- **QA-06: the guard of the scripts now covers every way to connect that the browser has.** WebTransport, WebSocketStream and `fetchLater` are limited to the own server and this computer, like `fetch`. Peer connections, workers, push messages, downloads in the background, payments and casting to other screens are always refused, because AI Hub needs none of them. The page's policy has no rule for peer connections in Chromium, so there the guard is the only layer. A test compares the guard with all names of the browser and fails for a new one that sounds like a connection.
- The demo, the page of the server and the Windows app use the same guard. It stays a second layer and not a sandbox (ADR-006). The main barrier is that the policy lets no foreign script run.
- **QA-G6-03: the bar of a running or paused task no longer covers the control in focus** in narrow windows where it stays on top. The page measures the bar and keeps that much room when the keyboard moves the focus. Below 420 pixels of height the bar scrolls with the page, as before.
- **A new page gets the focus in the same step in which it is shown.** Before, the focus followed a moment later, and a key pressed in between was lost. A test found this on a slow computer. It applies to all links and to moves made by code.
- **QA-G6-05: every invite has a number that people can note**, the first 8 characters of its ID as `XXXX-XXXX`. It stands beside the new code, in the list, in the name of the button and in the question before an end, so the administrator ends the right access. It is no part of the code and names nobody. AI Hub does not store whose number it is.
- **QA-G6-04: ending an access can no longer form a circle with a pause and the start of a task.** Migration 0008 lets `revoke_invite` hold the accounts less firmly, so that the pause can name its administrator in `audit_events`. Other ends and every start still wait for it.
- **The Windows app has version 0.2.0.** The workflow also builds the app of Phase 1 and tests the update over it. See ADR-011.

### Closing change: after the independent check

- **QA-G6-06: a task no longer stays open because the database was away when it ended.** The server keeps the end that it could not store, with what the task used, and the regular work stores it every 20 seconds until it succeeds. A stop by the person or the administrator uses the same end, so the credits are booked and not held. What the server knew is lost only if it ends itself in the meantime. Then its next start holds the credits, as before.
- A task that was stored but never began, because the answer of the database was lost, is ended without a charge. The regular work has to see it twice, because a task is stored a moment before its work begins. A repeated request can still start such a task. So the regular work checks and ends it in one transaction, under the lock on the task, and only one of the two gets it: either the task runs and is charged, or it ends without a charge and never begins. Until P7-00 the check and the end were two steps, and the start that was refused in between could store first that the person had stopped the task.
- **QA-G6-08: amounts no longer break inside a word in narrow windows.** Below 720 pixels, names and values stand below each other, and the button of an invite stands under its text. A test looks for broken words on the administrator page.

## Order of the work

| Task | Builds | After |
| --- | --- | --- |
| P6-01, step A | Limits, held credits, reconciliation, access, request IDs | P6-00 |
| P6-01, step B | Statistics, feedback, retention | step A |
| P6-02, step A | Current prices and terms from official sources, the price record, the calculation of costs | P6-00 |
| P6-02, step B | Adapters with recorded and invented answers | step A |
| P6-03 | Private plans and consent texts for a later test, not in this repository | P6-01, step A |
| P6-04 | The screens, and an updated installer | P6-01, P6-02 |
| P6-05 | Independent check for G6 | all |

Never more than two at once.

## Rejected

| Alternative | Reason |
| --- | --- |
| A route that raises the limit | One stolen session of an administrator could spend everything |
| Releasing held credits after some time | Nobody knows then whether they were used |
| Deleting an account as soon as its access ends | The person could not export their data any more |
| A tool of another company for statistics | It would send data away and count more than the consent says |
| The packages of the providers | Each brings its own network access, reads keys from the environment and repeats calls by itself |
| A hidden switch for real providers | A switch that exists can be found and used |

## Limits

- Everything runs on one computer. Limits for each address, HTTPS and backups belong to the decision about hosting.
- An administrator who controls the computer of the server can change the database. The limits protect against mistakes and stolen sessions, not against that person.
- Invented and recorded answers show that an adapter fits the documentation. They do not show that a real provider behaves that way.
- Prices and terms are those of the day on which they were read. They have to be checked again shortly before any real use.
