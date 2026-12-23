# ADR-010 — Contract additions for the demo journeys

Date: 2026-12-23
Status: proposed. It needs Rayyan's acceptance before the P1-00 pull request is merged.
Owner: Coordinator

## Problem

P1-01 (simulated engine) and P1-02 (interface) are built at the same time and meet only at `packages/contracts`. Version 2.0.0 covers a single question with a single answer. It has no way to approve an agent action, answer a question again, compare models, choose a file format, or store projects, notes and consent. The journeys in `docs/08-DESKTOP-AND-UX.md` need all of these.

## Decision

Contract version 2.1.0 adds what the P1 journeys need. Nothing existing is removed or renamed, and every new field is optional or has a default. It is a minor version under ADR-007, so `contracts.v2.json` is updated and `contracts.v1.json` stays unchanged.

### Journeys and contract

| Journey in docs/08 | Contract | Built in |
| --- | --- | --- |
| 1. Chat: answer again, switch model | `TaskRequest.questionId`, `Message.runId`, `Message.ending` | P1-00 |
| 2. Documents | Task type `create` with `outputFormat`, `tool.progress`, `artifact.ready`, content part `artifact_ref`, `Artifact.previewArtifactId` | P1-01 |
| 3. Arena and Council | Task types `compare` and `council`, `additionalModelIds`, events `answer.started`, `answer.completed` and `answer.failed`, `stage`, model and stage in the estimate breakdown | P1-01 |
| 4. Research | Event `citation.added`, `LocalState.citations`, existing `citation_ref` | P1-01 |
| 5. Studio | Task type `studio` with `outputFormat` `image` or `video` | P1-01 |
| 6. Agent, voice, automation | `decideApproval`, event `tool.decided`, `actionCode`, progress codes | P1-01 |
| 7. Projects and memory | `createProject`, `deleteProject`, `saveNote`, `deleteNote`, `setConsent`, `deleteConversation` | P1-00 |
| 8. Feedback | Consent purpose `feedback`. The answers are not stored or sent in P1. | P1-00, P1-02 |
| All: prepared tasks and a sample problem message | `demoSample` | P1-01 |
| 9. Language | No change. Whether onboarding was finished is an interface preference with one key per epoch, like the theme (ADR-009), so a reset shows it again. Progress and approval use codes, so a switch translates them. | P1-02 |

"Built in P1-00" means that the mock client already does it, with tests. For the rest, the mock client still refuses the task with `CAPABILITY_UNAVAILABLE`.

The frozen file now has two parts. `schemas` describes values after parsing, with every default filled in. `acceptedInput` describes what parsing accepts, where that differs. Data stored by 2.0.0 matches `acceptedInput.LocalState`, but not `schemas.LocalState`.

### Rules

1. **All writes follow ADR-009.** Each new call names the epoch of the screen, is one transaction, and fails with `STATE_RESET` after a reset. The interface chooses the ID of a new project or note, so repeating a call changes nothing.
2. **Answering again keeps the earlier answers.** The new answer has the same `parentId`, which is the question. The prompt must be the text of the stored question. It costs as much as any other run, and the draft is not touched. Answers of one comparison share a `runId`. That separates them from repeated answers.
3. **An incomplete answer says so.** `ending` is `stopped` or `failed`. Without it, the answer is complete.
4. **Several answers, one charge.** A run with several answers is still one estimate, one charge and one transaction. If one answer fails, the others stay and the failed one is stored with `ending: 'failed'`. `answer.completed` gives the share of each answer. A failed answer costs nothing. The run fails only if no useful result is left.
5. **No approval, no action.** A task that waits has the status `waiting_approval`. Denying, or letting the time run out, means that the action does not happen, and the run continues to an answer that says so. Repeating the same decision changes nothing. A different or late one is refused.
6. **Notes need consent.** A note is stored only with an active `project_memory` consent. Withdrawing it deletes every note in the same write, so the interface says this first. A task that uses notes (`memoryScope: 'project'`) needs a project and that consent. Both are checked for the estimate and again at the start. A run that has already started is not stopped. Every decision is kept with its version, language and time until a reset.
7. **Deleting ends the work.** Deleting a conversation or its project ends its unfinished runs with reason `deleted`, without an answer or a charge, also in other tabs. A question asked afterwards from a tab that still shows the old conversation starts a new conversation with a new ID, so a late or repeated deletion of the old one cannot touch it. `Job.conversationId` tells the interface which conversation was used. Deleted messages never return.

   A write can be stored although its report is lost. If the question is then gone when the same request is repeated, the service refuses with `JOB_CANCELLED`, because it cannot tell a lost write from a deletion. Nothing is stored or charged by that call, and the person can start again, which uses a new request ID. If this happens to the answer, the charge may already be stored, so the run ends with `UNKNOWN_USAGE` and not with "no charge".
8. **The project of a conversation is fixed.** `projectId` chooses the project of a new conversation. For a stored one it must be exactly its own project, or absent if it has none. The service refuses anything else with `INVALID_INPUT` and never fills it in. This holds for new questions and repeated answers, and is checked for the estimate and again at the start.
9. **Demo codes are shared.** `DEMO_STAGES` and `DEMO_ACTIONS` list every code that P1-01 may send. `DEMO_SAMPLES` lists the prepared tasks: P1-02 has their prompts, and P1-01 has their results. `demoSample` in the request names the one the person runs. It is left out once they change the prompt, and the answer then says only that it is a prepared sample. P1-02 has a text for every code in both languages. Adding a code needs a contract change.
10. **Attachments are sample files.** In the demo, `attachmentIds` accepts only IDs from `listSampleArtifacts`.

### Stored data

The stored lists `notes`, `citations` and `consents` are new. Data stored by 2.0.0 has none of them and is read as if they were empty. The database version stays 2 and no conversion is needed.

The reverse does not work. A tab with 2.0.0 code cannot read data that 2.1.0 has written. It reports unreadable data and writes nothing. Only a reset confirmed by the person would replace it. `packages/mock-client/test/older-client.test.ts` checks both directions with the real 2.0.0 client, built from commit `c686266`: loading, saving a draft and starting a task are refused, and the stored data stays identical. It uses a simulated IndexedDB, not a browser.

This is accepted because no build has been distributed. **From the first distribution on, every change to the stored data raises the database version**, so that an older tab shows the clear `APP_OUTDATED` message. An open finding about an old tab that is frozen while saving must be examined before that version is raised.

### Boundaries for P1-01 and P1-02

- `packages/fixtures`, `packages/providers` and `packages/orchestrator` now exist and are linked, but are empty. P1-01 fills them, connects them in `packages/mock-client`, and needs no lockfile change.
- The lint rule that keeps the interface away from the mock client now covers these packages too. Only `main.tsx` may choose a client.
- **Sample files travel as script modules.** The page policy blocks every request from a script (`connect-src 'none'`), and that stays. `packages/fixtures` therefore keeps each file as a generated module with Base64 text and loads it with a dynamic `import()` when it is needed. The offline worker already stores such modules.
- **Previews use `data:` addresses**, because the policy blocks `blob:` images. Video also needs `media-src data:`, which P1-02 adds to the policy. `data:` opens no connection.

Both rules were checked in Chromium with throwaway code: the module and the `data:` image loaded, `fetch` and a `blob:` image were blocked, and a `data:` video was refused only without `media-src data:`.

## Demo limits to accept

- Editing an earlier question and choosing between branches are not included. R04 in the product requirements sets them for G2. In P1, the person can send a changed question as a new one.
- The draft stores the text, the task type and one model. The other models, the file format, the project and attachments are not kept after a reload.
- Notes and consents cannot be exported before P3. A reset deletes them, including the record that consent was given.
- After a reload, a failed answer is shown as failed, but not why.

## Options not chosen

| Option | Why not |
| --- | --- |
| Version 3.0.0 with a new database version | Needs another data conversion and the open finding solved first, without a benefit before distribution |
| One run per model in a comparison | Several estimates and charges for one task, and no common result |
| Let P1-01 and P1-02 add what they need | Two writers for the shared contract |
| Allow requests to the app's own files | Weakens the strongest guarantee that the demo contacts nobody |

## Rollback

Revert the pull request before anything is distributed. A development browser that already has 2.1.0 data then needs its site data cleared.
