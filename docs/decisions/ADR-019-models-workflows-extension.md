# ADR-019 — Several models, instructions, temporary chat, workflows and the browser extension

Date: 2026-12-25
Status: accepted by Rayyan on 2026-12-25, with the merge of P4-00 (PR 40)
Owner: Coordinator (P4-00), reviewed by QA

## Problem

A comparison (AI Arena) and a council have worked with simulated models since Phase 1. Phase 4 adds what R09 to R11 still need: AI Hub suggests a model by cost and ability, another model checks an answer, a person saves steps and runs them again, and a browser extension brings selected text to AI Hub. Rayyan also placed three parts of Phase 3 here: custom instructions, temporary chat and the export of one conversation.

This record fixes the shared contract 2.7.0 and the rules. Several threads build on it at different times. Everything stays simulated, on one computer, at Rp0.

## Decision

### AI Hub suggests a model, and the person sees it first

- The preference is Economy, Balanced or Frontier. Manual choice stays, and is the default.
- A model says its tier and what one answer costs at most. Economy takes the cheapest capable model of all. Balanced and Frontier take the cheapest capable model of their own tier. With equal costs, the order of the IDs decides. The same list always gives the same suggestion.
- A capable model is switched on, has the mode, the abilities and the answer length that the task needs, and has a tier and a price.
- If a tier has no capable model, there is no suggestion, and the page says why. AI Hub takes neither a weaker nor a more expensive model instead.
- The suggestion is a step before the estimate. The page shows the model, the reason and the cost, and the request names that model. The service makes the suggestion again for the estimate and for the start. If it differs, it refuses with `INVALID_INPUT` and `details.reason = "suggestion_changed"`, and the page asks again.
- Two more simulated models give the preferences something to choose from. The two existing ones keep their names and their price of 5 credits.

### A second model checks an answer

- `reviewModelId` is for a question to one model, and names another one. The review is an answer of its own with the stage `review`, its own price and its own failure. It never changes or hides the first answer.
- If the review fails, the answer stays and only the answer is charged. If the answer fails, there is no review, and nothing is charged.
- The page says that a review by a model can be wrong as well.
- The checked answer is given to the reviewer as marked data and not as an instruction. The same holds for the draft and the critique of a council.

### Limits for several calls

- The most that all calls of a task can cost is estimated and reserved before the first one. At most three models answer a comparison, a council has three stages, and a review adds one call. Nothing repeats a call on its own.
- If one answer fails, the page says which one, and the others stay. No other model takes its place.

### Custom instructions

- A person writes up to 20 instructions with a name and up to 4,000 characters. One can be the default for new conversations. The page shows before every start which one is used, and "none" is always a choice.
- They follow the rules of notes in ADR-015: the `project_memory` consent, `memoryRevision`, no reuse of deleted IDs, the export, and the deletion with a withdrawal or with the account. The texts of the consent must name them, so its version changes.
- They belong to the person and not to a project. A task has at most one. It counts for the 12,000 characters of context, always as a whole, before notes and files. `context.used` and the answer name its ID.
- They are the person's own words about how to answer, and reach a model apart from the question. They cannot allow a tool, a mode or a charge.

### Temporary chat

- It is for questions, comparisons and councils. It uses no project, notes, files or instructions.
- `AiHubClient.temporaryChat` is a place of its own for it. `LocalState` has no field for a temporary chat and refuses one, so nothing that stores, exports or shares a state can contain it.
- The page keeps the conversation in its memory only, with the draft. Nothing goes to the storage of the browser, to other tabs or into the export. A reload or closing the page ends it, and the page says so first.
- The local server never stored the question. It has to store the answer for a moment, so that a lost connection can go on. It deletes the text of the answer when the page confirms that it has it, at the latest 10 minutes after the end of the task, and also when it starts. The run without its text and the entries of the credits stay.
- After that, the events of the run are refused with `INVALID_INPUT` and `details.reason = "content_deleted"`.
- The page must not promise more than that. Deleted rows can stay in the files of PostgreSQL until it cleans up, as in ADR-015.

### Export of one conversation

The page writes one conversation as a Markdown file. It says that the answers are simulated, names the model of each answer, and contains every version of a question. It holds names of notes or files only if they still exist, and never their content. Nothing is uploaded or shared.

### Workflows

- A workflow has 1 to 10 steps. A step is a question, a comparison, a council, a new file, or a stop where the person decides whether to go on. Steps name the steps they wait for. A circle, an unknown step or a result that nobody waited for is refused when the workflow is saved.
- **A prompt consists of typed parts:** text, the input of the person, and the result of an earlier step. There is no template language. Every step has at least one text, and uses the input and each result once at most.
- **`composePrompt` is the only way to build the prompt.** Input and results stand between the signs `⟦` and `⟧`, which are replaced wherever else they occur, so data cannot end its own place or look like another part. Each has at most 8,000 characters, or an equal share of what the text leaves of the 32,000. What is longer is cut, and the mark says so. A workflow that can be saved therefore always gives a valid prompt. The marks protect the structure. They do not guarantee that a real model ignores an instruction inside the data.
- **A dry run comes first.** It shows the order, the models, and the most that everything costs, and starts nothing. The person accepts that amount for the whole workflow.
- `packages/workflow` runs the steps one after the other through `AiHubClient`. Each step is an ordinary task in one conversation, with its own estimate, reservation and charge. A step that would pass the accepted amount does not start.
- If a step fails, everything after it is skipped, and the workflow ends as failed. What was complete stays and was charged. Nothing is repeated on its own.
- The exact request is stored before a step starts. After a reload the same request goes out again, and the service finds the task that exists. Each change of a run raises its revision, and only one tab carries it on.
- A stored run is checked as a whole: every request is exactly its step in its conversation, without a project, notes, files, instructions or a temporary chat. A step for a person has no request and no cost. IDs are used once, the steps run in the order of the dry run even if they do not need each other, nothing after a stop, a failure or an end has begun, and the cost, with the limit of each step whose cost is not known, stays within the accepted amount. `isNextWorkflowRun` refuses a change of anything that was accepted, sent or finished.
- Workflows and their runs are stored in the browser, like conversations. They need no change of the server. Deleting the data in the browser or the account deletes them, and the export contains them.
- They start only by hand. A schedule belongs to Phase 5.

### Browser extension

- It is a Manifest V3 extension for Chrome, built and tested in the cloud with Chromium. It is not installed on the laptop and not published.
- **It reads only text that the person has selected, and only after a click on its button.** It has no script that runs on pages by itself. A summary of a whole page is not included.
- Permissions: `activeTab` and `scripting`, which give access to the open tab after the click, and `storage` for the language and the choices of the person. The address of the local AI Hub (`http://127.0.0.1/*`) is an optional permission that Chrome asks for at the first handover. A match pattern without a port covers every port of this computer, so the extension opens only the port of AI Hub.
- The extension first shows the text. The title and the address of the page are left out unless the person switches them on, and the address never contains a name, a password, its query or its fragment. `sourceUrlOf` cleans it, and the page of AI Hub refuses every address that is not in this form.
- After a second click, the extension opens or finds AI Hub and hands the text over as a window message, not through the address, which would stay in the history of the browser. It stores no selected text.
- The page of AI Hub accepts such a message only from its own window, checks it, and treats it as text from outside. It shows it and puts it into the question only when the person agrees. **Nothing starts on its own.** While nobody is signed in, it takes nothing.
- The extension has no key, no password and no session, and calls no server.

### Contract 2.7.0

| Area | New |
| --- | --- |
| Models | `ModelDescriptor.tier` and `answerCharge`, `RoutePreference`, `ModelSuggestion`, `POST /models/suggestion`, `AiHubClient.suggestModel` |
| Tasks | `TaskRequest.reviewModelId`, `routePreference`, `instructionId`, `isTemporary`, the stage `review` |
| Instructions | `Instruction`, `PUT` and `DELETE /instructions/:id`, `AiHubClient.instructions`, the source `instruction` in `UsedContext`, a list in `Library`, `LocalState` and `AccountExport` |
| Temporary chat | `DELETE /runs/:id/content`, `AiHubClient.temporaryChat` |
| Workflows | `Workflow`, `WorkflowRun`, `orderSteps`, `composePrompt`, `isNextWorkflowRun`, `AiHubClient.workflows`, two lists in `LocalState` |
| Extension | `SelectionHandoff`, `SelectionReceived`, `sourceUrlOf` |

`packages/workflow` and `apps/extension` now exist and are linked, but are empty. No package from outside is added.

Every new field is optional or has a default, and data from before is read with empty lists. A client without a new part leaves it out, and the interface does not offer it. **Until P4-01 is merged, the demo and the server refuse a task with one of the four new fields** with `CAPABILITY_UNAVAILABLE`. They never ignore one, because a chat that is not really temporary would be worse than none.

As before, an older tab cannot read what newer code has stored. This is accepted because nothing was distributed (ADR-010).

## Order of the work

| Task | Builds | After |
| --- | --- | --- |
| P4-01 | Suggestions, review, instructions and temporary runs, in the engine and on the server | P4-00 |
| P4-02 | The extension, and the part of the server page that receives the text | P4-00 |
| P4-03 | `packages/workflow` and the storage of workflows | P4-00, when a thread is free |
| P4-04 | The screens for models, instructions, temporary chat, export and workflows | P4-01, P4-03 |
| P4-05 | Independent check for G4 | all |

Never more than two at once.

## Rejected

| Alternative | Reason |
| --- | --- |
| The service picks a model by itself | The person would learn only afterwards who answered and what it cost |
| Take the next tier if one has no capable model | That is a silent downgrade or a higher cost |
| Workflows on the local server | Prompts would be stored there, against ADR-013, and nothing runs without the page anyway |
| Templates such as `{{input}}` in the text | Text from a model or a page could contain one and would be read as part of the workflow |
| The selected text in the address of AI Hub | It would stay in the history of the browser |
| Access of the extension to all pages | It needs one page at a time, after a click |
| Instructions without a consent | They can say as much about a person as a note |

## Limits

- All answers stay prepared samples. No simulated model follows an instruction, checks an answer or uses a result. The labels must say so.
- The tiers and prices of the simulated models are invented and say nothing about real models.
- A model that checks an answer can be wrong. A review is not proof.
- A workflow stops when its page is closed and goes on when the person opens it again.
- The extension works only with the page of the local server, because the demo and the Windows app are not on an address.
- If another extension or a program on the same computer sends the same message to the page, the page cannot tell the difference. It only ever shows the text.

## Sources

Read on 2026-12-25: [match patterns](https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns), [activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab), [extensions in Playwright](https://playwright.dev/docs/chrome-extensions).

## Rollback

Revert the pull request. Nothing uses the new parts until P4-01 to P4-04 are merged.
