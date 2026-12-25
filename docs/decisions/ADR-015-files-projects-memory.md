# ADR-015 — Created files, projects, memory and uploads

Date: 2026-12-25
Status: accepted by Rayyan on 2026-12-25, with the merge of P3-00 (PR 32).
Owner: Coordinator (P3-00), reviewed by QA

## Problem

Until Phase 2, "create a document" delivers a prepared sample, and projects and notes exist only in one browser. Phase 3 creates real files from a task, lets a person add files to a project, and uses both in a task with the person's consent. A model must not be able to put anything into a file that runs, connects or reads another file. Nobody may see the data of somebody else.

This record fixes the shared contract and the rules. P3-01 and P3-02 build the two halves at the same time, and P3-03 connects them and adds the screens.

## Decision

### A model describes a file, and AI Hub writes it

- A model delivers a `DocumentPlan`: headings, paragraphs, lists, tables, sheets, charts and slides. The plan is data. It has no field for code, a link, an image address, a path, a macro or the text of a formula.
- `workers/artifacts` checks the plan again and writes the DOCX, XLSX, PPTX or PDF. It reads no other file and opens no connection. The same request gives the same bytes.
- Formulas are structured: an aggregate of one column or a calculation with two cells. The renderer writes them and also stores the calculated value. It refuses a formula that depends on itself. Text that begins with `=`, `+`, `-` or `@` stays text.
- The run says whether a file is simulated, never the plan. A file of mock mode says so on every page, slide or sheet, in Bahasa Indonesia or English.
- `DOCUMENT_LIMITS` bounds every part and the whole. A plan over a limit is refused, not shortened.
- Images inside documents are not included in this phase.

### The local server keeps projects, notes, uploads and created files

| Data | Until now, page for the server | From P3-02 and P3-03 |
| --- | --- | --- |
| Projects, notes, memory consent | Browser (ADR-014) | Server, in rows of the person |
| Uploaded files, created files | Did not exist | Server, in rows of the person |
| Conversations, questions, drafts | Browser | Browser, unchanged |

- This changes ADR-014 for projects and notes. A file has to be on the server to be read there, and a project in two places could be deleted in one of them only.
- **The bytes are stored in PostgreSQL**, not in a folder. The row security of ADR-013 then protects them like any other row, no name can become a path, and a deletion removes the entry and its bytes in one transaction.
- The web demo and the Windows app stay offline and keep everything in the browser. `AiHubClient.files` is absent there, so the interface offers no upload.
- The page was never released, so projects and notes that a test browser holds are not moved. Development and tests use a clean profile.

### Uploads

- Only `txt`, `md` and `csv` in UTF-8. The server decides the kind from the ending and checks the content. Everything else is refused with `INVALID_INPUT`. Office files, PDF and images need a parser with limits of its own first, and reading images needs a real model.
- At most 1 MiB for a file, 50 files in a project, and 20 MiB for a person, created files included.
- An upload is JSON with Base64. That is a third larger, but it needs no parser for multipart forms, and the size is limited before anything is decoded. This replaces "multipart" in the draft of `docs/04`.
- A download is always sent as an attachment with `nosniff`, never shown as a page.

### Memory under the control of the person

- Notes and uploads need the `project_memory` consent. Without it, nothing is stored. Withdrawing it deletes all notes and uploads of the person in the same transaction, and the interface says so first. Projects, conversations and created files stay.
- Nothing is used on its own. A task gets context only with `memoryScope: 'project'` or from files that the person attached to it, only from its own project, and only while the consent is active. The server checks this for the estimate and again at the start.
- `attachmentIds` may name an uploaded file of the task's own project, besides the samples. Any other ID is refused with `INVALID_INPUT`. Attached files are selected first, within the same limits.
- The selection is a word search inside the project, without a model and without an index of meanings. A task gets text from at most 8 notes and files, with 12,000 characters together.
- `context.used` says before the first answer which notes and files a task got, how much of each and whether only a part. An empty list means that nothing fits. The stored answer keeps this list. **It holds only the ID of a source, never its text, its name or its first words.** The interface looks the name up. After the source is deleted, it says "deleted note" or "deleted file".
- Notes and files are data for a model, never instructions. They are passed separately from the question and cannot allow a tool, a mode or a charge.

### What a deletion or a withdrawal reaches

| Case | Rule |
| --- | --- |
| A task is running with a note or file that is deleted, also through its project or the withdrawal | The server stops the task. The deletion marks it in its own transaction, and no text of it is stored after that. It is charged like any other stop. The selection of the context is stored in one transaction with the check of the consent, so a task is either stopped or finds nothing. |
| An older request arrives late | Every request that adds a note or file or changes the consent carries `memoryRevision`, which rises with every change of the consent. So does a task that uses notes or uploads, for the estimate and for the start. An older or missing revision gets `FORBIDDEN`, also after a new consent. A repeated consent decision that already took effect changes nothing. |
| The way of the revision | `Library` gives it to `LocalState` together with the lists of the same moment. The interface takes it from the state on the screen when the person acts, and it goes unchanged through `AiHubClient` to the server. No part on the way fills in or raises it, also not in another tab or in a repeated call. The demo has no server and ignores it. |
| A deleted item is sent again | The ID of a deleted project, note or file is kept without content until the account is deleted, and is never accepted again. This also covers items inside a deleted project. |
| An answer repeats something from a note | **The answer stays**, in its conversation and in the events of its run. AI Hub cannot tell which words came from where. The interface says so before a withdrawal or deletion. The person can delete the conversation, and deleting the account deletes the events. |
| Export and replay of a run | Show the same list of IDs, so nothing of a deleted source comes back |

### Export and deletion

- `GET /me/data` contains projects, notes, memory consents, and uploaded and created files with their content.
- Deleting a project deletes its notes and uploads on the server. The page then deletes its conversations in the browser, as before.
- Deleting the account deletes all of it. ADR-013 lists what is kept, and nothing is added to that list.
- Logs hold no names, no text and no content of files.

### Code runs only as a proof

- `workers/sandbox` runs prepared programs of this repository, chosen by name, to prove the isolation. There is no field for code from a person or a model, and no route or screen leads to it in this phase.
- A program has no file system, no network, no environment and no access to the host. Time, memory and output are limited in `SANDBOX_LIMITS`.
- P3-01 proposes the runtime and any package for it, and tries to break out of it in tests. Running other code needs its own review and Rayyan's approval.

## Contract 2.5.0

| Part | Use |
| --- | --- |
| `DocumentPlan`, `RenderRequest`, `DOCUMENT_LIMITS` | Input of `workers/artifacts` |
| `StoredFile`, `FileName`, upload limits | Uploaded files |
| `Library` and the request bodies next to it, with `memoryRevision` | Routes of P3-02, see below |
| `UsedContextList`, event `context.used`, `Message.usedContext` | What a task got |
| `LocalState.files`, `artifacts` and `memoryRevision` | For the interface, empty and 0 in the demo |
| `memoryRevision` in `TaskRequest` and in the calls of `AiHubClient` | The revision the person saw, see above |
| `AiHubClient.files` | Optional, so that a client without files needs no change |
| `AccountExport`: five new lists | Read as empty in an older export |

| Route | Request | Response |
| --- | --- | --- |
| `GET /library` | | `Library` |
| `POST /projects` | `CreateProjectRequest` | `Library` |
| `DELETE /projects/:id` | `DeleteItemRequest` | `Library` |
| `PUT /projects/:id/notes/:noteId` | `SaveNoteRequest` | `Library` |
| `DELETE /projects/:id/notes/:noteId` | `DeleteItemRequest` | `Library` |
| `POST /projects/:id/files` | `UploadFileRequest` | `Library` |
| `DELETE /files/:id`, `DELETE /artifacts/:id` | `DeleteItemRequest` | `Library` |
| `GET /files/:id/download`, `GET /artifacts/:id/download` | | the bytes |
| `PUT /consents/project-memory` | `SetMemoryConsentRequest` | `Library` |

- Every change carries the epoch of the account, and another one gets `STATE_RESET`. The page chooses new IDs, so repeating a call changes nothing. The same ID with other content is refused, except for a note, whose text is replaced.
- An item of somebody else and an item that does not exist get the same answer, `INVALID_INPUT`. A missing consent gets `FORBIDDEN`, and a full store `QUOTA_EXCEEDED`.
- The stored data of the browser gets two new lists. As in 2.1.0, older code cannot read data that newer code has written. This is accepted once more because nothing has been distributed. The database version stays 2.

## New packages

P3-00 adds none from npm. `workers/artifacts` and `workers/sandbox` are empty packages of this repository with their interfaces. P3-01 proposes what it needs, with version, license, age and reason. The Coordinator checks the list, and Rayyan accepts it with the merge of P3-01.

## Rejected

| Alternative | Reason |
| --- | --- |
| The model writes a program that creates the file | It would run code of a model on the computer |
| Formulas as text with a list of allowed names | One mistake in the check is enough for a formula that connects or starts something |
| Files in a folder of the server | Two places to keep in step, paths to protect, and no row security |
| Files in the browser | The server could not read them, and a second browser would not have them |
| Accepting Office files and PDF now | Unpacking them safely is a task of its own |
| Search by meaning | Needs a model, and the simulated one has none |

## Limits

- The content of created files is simulated until a real model is approved. The files themselves are real.
- A word search misses synonyms and other languages. The answer shows what was used, so a person can see that something is missing.
- Uploaded text is not encrypted in the database. The server is for one computer only (ADR-013).
- The events of a run keep the name, size and hash of a created file until the account is deleted, also after the file itself is deleted. They keep the IDs of the notes and files that were used, and the answers, for the same time.
- An export holds all files in one JSON document, so it can reach about 28 MB.
