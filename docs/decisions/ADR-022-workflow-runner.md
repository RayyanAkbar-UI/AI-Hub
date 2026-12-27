# ADR-022 — How a workflow runs, goes on after a crash, and ends

Date: 2026-12-25
Status: accepted by Rayyan on 2026-12-26, with the merge of P4-03 (PR 45).
Owner: AGENT (P4-03), reviewed by QA

## Problem

ADR-019 fixes what a workflow is and what a stored run may look like. It leaves open how a page finds its task again after a reload, what the service does with a request whose workflow has ended meanwhile, and how a step ends whose cost the events do not say.

## Decision

### One round, one write

- The runner of `packages/workflow` reads the stored state, decides on one change, and stores it. Then it begins again. It keeps no plan in memory that could differ from what is stored.
- A step stores its request, then starts it, stores the ID of its task, waits for the end, and stores the result. The end of a step and everything that follows from it, such as the skipped steps, are one write.
- An error that says nothing about the task (a lost connection, a full disk, an ended session, too many requests) ends nothing. The run stays as it is stored, and the page offers to go on. Only a clear refusal or the end of the task ends a step.

### The same request finds the same task

- On the page of the local server, the stored question has the ID of its request. In the demo, the IDs of the question, the task and its answers follow from the request and the epoch. So a request that is sent again after a reload never adds a second question, a second answer or a second charge, also from two tabs without a lock.
- After a reload, the runner first sends the stored request with an estimate that does not exist. A service that has the task returns it. One that does not have it refuses, and only then does the runner ask for a new estimate and start.
- A request ID names one task for ever. In the demo, the first half of each of these IDs follows from the request ID, and the second half from everything that was asked. So the stored messages alone tell that a request has changed, without a new field. Both clients refuse a changed request with `INVALID_INPUT` and `details.reason = "request_changed"`, in every tab and also after a reload, and nothing of the stored task changes. The local server compares it as well, as before.
- In the demo, a task ends with its page. If its answers are stored, it is shown as it ended: each answer complete, failed or stopped, with its files and sources, and with the cost that was booked. A task that was stopped between two answers is not called complete. Why an answer failed is not stored, so its error is the general `PROVIDER_FAILED`. If no answer is stored, the task had cost nothing, and it is done again.
- Two tabs may work on the same task of the demo. The end that is stored first is the only one. Every write that ends a task looks in the same transaction whether its answers are stored or its step has ended. If so, it writes nothing, and its tab reports the stored end with the cost that was booked. So a late completion after a stop costs nothing, and a late stop or failure after a completion does not end the step.
- The stored answers alone tell how a task of the demo has ended. A task can be stopped in the moment after its last answer and before its completion is stored. Nothing is charged then, so its last complete answer is stored as stopped.
- The editor saves a workflow with the version that the person has seen (`replaces`, step C of P5-03). If another tab has changed or deleted it since, nothing is saved, and the page says so first. Only then can the person replace it. As with schedules, the store makes `updatedAt` later with every change, so it names one version.
- “Stop all tasks in this tab” ends only the runs whose lock this tab holds at the click, and its own task. A run of another tab goes on there, and one that waits for the person stays as it is. Its own page can still stop any run. A tab takes the lock of a new run before it stores the run (P6-00), because another tab could otherwise see it first and carry it on.
- The page of the local server leaves the open tasks of a workflow to the tab that carries the workflow on. `restore` does not touch them.

### Before every start

- The prompt is built from the messages that are stored at that moment. A result that is gone, not complete, or from another task or conversation ends the workflow. A stored request whose results have changed is not sent.
- The estimate of the step is compared with what is left of the accepted amount. A step above it ends the workflow without a request. A refusal by the service leaves its request in the run. This tells "above the accepted amount" from "too few credits", which have the same code.
- Both clients check in the write that begins a task that its step still waits for it. So a stop or a deletion that was stored first always wins.

### How a run ends

| Event | End |
| --- | --- |
| A step fails or is refused, or the beta is paused | failed, the rest is skipped |
| The person stops it, or ends it at a stop | cancelled, the rest is skipped |
| Its conversation is deleted | the run is deleted in the same write, finished or not |
| Its usage is not known (`UNKNOWN_USAGE`) | failed, with an open cost |
| Reset, or deletion of the account | the run is gone |
| Sign-out, or a closed page | it stands still, and goes on when the same person opens the page again |

- A task that failed or was stopped does not say its cost in its events. The page gives the runner a function that knows it: `costOf` of the demo, which says what was really booked, or the statement of the server. If that does not know it either, the cost stays open and counts as the most that the step could cost.
- In the demo, a task that is stopped or fails ends its step in the same write. Otherwise a page that closes right afterwards would forget a stop without any text.

### Deleting a conversation deletes its runs

- A run holds copies of the input, the questions and the results. So the write that deletes a conversation also deletes every run that belongs to it. The saved workflow stays.
- A task that still runs is stopped as in every deleted conversation, and nothing is charged after that.
- A tab that carries on such a run finds it gone and stops. The store refuses its late writes, and its client refuses its late requests, because both clients remember which requests belonged to a workflow. The page of the local server also marks such a request in its list of open tasks, so that a page that is opened later stops the task and stores nothing of it.
- One finished run can be deleted alone. Its conversation stays.

### Limits of the storage

A person has at most 30 workflows and 50 runs. A new run removes the oldest finished one. If all 50 are open, it is refused with `INVALID_INPUT` and `details.reason = "too_many"`.

## Rejected

| Alternative | Reason |
| --- | --- |
| The client itself stores the result of every step | The runner would work with these two clients only |
| Repeat a failed step a few times | Nobody has accepted a repetition, and ADR-019 rules it out |
| A lock of the browser alone against two tabs | A frozen tab can wake up. The check in the store holds without a lock |

## Limits

- If the person stops a run in a tab that does not carry it on, the cost of the running step stays open, because that tab cannot ask for it.
- An ordinary question that is stopped before its first word leaves no answer, as before. If a second tab of the demo works on the very same request at that moment, it still completes and pays for it. The page never sends one request from two tabs, and a step of a workflow is not affected.
- What a tab has already shown of a single answer is not taken back if another tab has stored the end of the task first. The stored answers and the end of the task count.
- If the task was complete just before a stop, and the page closes before that is stored, the workflow goes on after the reload.

## Rollback

Revert the pull request. No screen uses workflows until P4-04.
