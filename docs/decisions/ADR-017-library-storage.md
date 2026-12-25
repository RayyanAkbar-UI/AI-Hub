# ADR-017 — Storage of projects, notes, files and memory

Date: 2026-12-25
Status: accepted by Rayyan on 2026-12-25, with the merge of P3-02 (PR 33)
Owner: Data (P3-02), reviewed by the Coordinator and QA

## Problem

[ADR-015](ADR-015-files-projects-memory.md) decides what the local server keeps and what a deletion reaches. While building it, a few points came up that ADR-015 leaves open. This record names them. It changes nothing that ADR-015 decides, and adds no package and no cost.

## Decision

### Limits that ADR-015 does not have

ADR-015 limits files only. Without a limit for the rest, one page could fill the database or make every answer of the server very large.

| What | Limit for one person | Over the limit |
| --- | --- | --- |
| Projects | 100 | `QUOTA_EXCEEDED` |
| Notes, in all projects together | 500 | `QUOTA_EXCEEDED`. A stored note can still be changed. |
| Changes of projects, notes, files and consent | 240 in a minute | `RATE_LIMITED` |

### IDs

- The page chooses the IDs, so they are unique for each person and not for everybody. Two people can use the same ID without noticing. Otherwise, a refused ID would tell that somebody else has it. No query looks for an ID without its owner.
- An ID belongs to one thing for ever, whatever its kind. A note cannot get the ID of a file.
- An ID that is refused gives `INVALID_INPUT`, whether it was deleted, never existed, belongs to somebody else or is malformed. In an address the status is 404, and in a body 400. Only an ID that the person uses at this moment for other content gives 409.
- The ID of a deleted **created file** is kept as well, like those of projects, notes and uploads. So a repeated deletion whose first answer was lost changes nothing. All kept IDs have no name, no content and no time, and are deleted with the account.

### One change of a person after the other

Every change locks the account of the person. So the limits are exact, all lists of an answer are from the same moment, and a consent cannot change while a note or file is being stored. The selection of the context takes the same lock. A deletion therefore comes either before it, and the task no longer finds the source, or after it, and stops the task.

### A task whose source is deleted

- The deletion marks the task in its own transaction. From then on the database takes no event of this task but its end, also if the task ignores the stop.
- The task ends as `cancelled` with the reason `user`, and answers that were complete by then are charged. [ADR-018](ADR-018-created-files.md) changes this for a task that creates a file: without the stored file it costs nothing. The database decides this when the end is stored, so a task can no longer complete once the deletion is stored, also if its completion was already on its way. A task that was stored as completed first stays completed. A failure stays a failure, so that unknown usage keeps its credits reserved.
- Only tasks that were really given the source are stopped.

### How the search ranks

1. The words of the question, without common words of both languages and without single letters. At most 64 different ones.
2. Attached files come first, in the order of the person. They share the 12,000 characters evenly, and what one does not need goes to the next.
3. Then the notes and files with a word of the question. More different words come first, then more occurrences, then the newer one, then the lower ID. At most 3,000 characters come from one source.
4. From a long text, the part with the most different words is used. If no word is in an attached file, its beginning is used.

The same data and question give the same result.

### Consent

- Decisions about memory have a table of their own. ADR-013 keeps the consent to the test after an account is deleted. The decisions about memory are deleted, so the list of what is kept does not grow.
- Consenting to another version of the text while a consent is active is refused. The person withdraws first, or a later version of AI Hub defines the change.

### Created files

The server offers `storeFile` to whoever carries out a run. It stores the bytes, their hash, the owner, the run and the event `artifact.ready` in one transaction. P3-03 connects it to the renderer.

## Rejected

| Alternative | Reason |
| --- | --- |
| Search inside PostgreSQL | It has no dictionary for Indonesian without another package, and its ranking is harder to explain to a person |
| An index of words for each file | A second copy of the content that a deletion must also reach. Searching 20 MiB took about 0.7 seconds in the cloud workspace. |
| One lock for each project | The space of a person counts across projects |

## Limits

- PostgreSQL removes deleted rows from its files on disk only when it cleans up later, normally by itself. Until then, somebody who can read the disk of this computer could find parts of them. No query can.
- Reading many large files keeps the server busy for a moment. It is for one computer only (ADR-013).
- Words with other endings are not found: a question about "jual" does not find "penjualan".
- An uploaded file is checked for being text, not for what it says. It reaches a model as data, apart from the question.
