# ADR-018 — Tasks that create files

Date: 2026-12-25
Status: accepted by Rayyan on 2026-12-25, with the merge of P3-03, step B (PR 36)
Owner: Coordinator, with the server and the renderers (P3-03), reviewed by QA

## Problem

[ADR-015](ADR-015-files-projects-memory.md) to [ADR-017](ADR-017-library-storage.md) decide what a created file is, how it is made and where it is stored. Connecting the three raises a few questions that they leave open: what a task costs that ends without its file, when the file is stored, and what counts for the space of a person. This record adds no package from outside and no cost.

## Decision

### No charge without the file: this changes an accepted rule

ADR-013 says that an answer that was complete before a stop is charged, and ADR-017 repeats it for a task whose source was deleted. **For a task that creates a file, this no longer holds.** The person asked for a file, so the task costs its 10 simulated credits only once the file is stored. In every other case it costs nothing and holds nothing, even if the answer was already complete:

| What happens before the file is stored | How the task ends |
| --- | --- |
| The person stops it, or deletes a note or file that it was given | `cancelled` |
| The description of the file is not valid, or is for another kind of file | `failed`, `PROVIDER_INVALID_RESPONSE` |
| The renderer breaks | `failed`, `SERVER_FAILED` |
| There is no room | `failed`, `QUOTA_EXCEEDED` |

A stop that comes after the file was stored changes nothing any more: the task is `completed`, the file stays and the credits are charged. If instead a source is deleted at that moment, the task ends as `cancelled` under ADR-017, but the file is there, so it is charged. The locks of the database decide which came first.

**This holds for simulated calls only.** A real provider wants its money for a complete answer, whatever becomes of the file. The code therefore treats the usage of any other mode as unknown here, and the credits would stay reserved.

A call that itself sent something invalid is different from a complete call with a bad description. Its usage is unknown, so the credits stay reserved and the task ends with `UNKNOWN_USAGE`, as before.

### The file comes last

The steps of the task are what really happens: `writing` asks the model for the description, `building_file` checks and renders it, and `checking_file` checks the room. Then the answer is written, and only after it the file is stored, together with `artifact.ready`. In the demo, the prepared sample still comes before the answer. A page must accept both orders.

If the connection to the database breaks while the file is being stored, the server looks for the stored `artifact.ready` event before it decides. The event counts and not the file: if the person has deleted the file in that moment, the task still delivered it, so it is charged and the file stays deleted. If the server cannot find out, the usage is unknown.

### Space

- The preview counts for the 20 MiB of a person, with its size as stored text. It has the same owner as its file and goes with it.
- The room is checked three times: before the model is called, when the size is known, and exactly at storing, under the lock of the account. The first two only save work.
- `run.failed` with `QUOTA_EXCEEDED` has `details.reason = "store_full"` if the space is full. The page may rely on this fixed value to tell it apart from missing credits. No other value exists.

### The description is not trusted

The simulated model returns text, like a real one would. The server limits it to 4 MiB before it parses it, requires the kind of file that the person asked for, and hands it to the renderer, which checks the whole contract. The name of the file consists of letters and digits of its title only.

### Notes and files for the model

They reach the model as a list of their own, with their kind and text and without their IDs. The simulated model counts them and never reads them.

### The export

The export of a person has every created file, but not its preview, because the file says the same.

## Rejected

| Alternative | Reason |
| --- | --- |
| Charge the answer and not the file | The answer only says what is in the file. Without the file it is worth nothing to the person. |
| Store the file before the answer | A stop during the answer would leave a file that nobody paid for, or a charge for a stopped task |
| A process of its own for the renderer | Not needed. See the measurement below. |

## Measurement

The six largest plans of `workers/artifacts/test/largest.ts` ran as tasks on the server, in the cloud workspace, while another process asked for the credits of another person again and again:

| Load | Whole task | Median answer | Slowest answer |
| --- | --- | --- | --- |
| None | | 4 ms | 15 ms |
| One largest plan at a time | 0.4 to 1.5 s | 4 to 6 ms | 91 ms |
| All six at once | 2.4 to 2.8 s | 12 to 33 ms | 210 ms |

This was not measured on a slower computer or on Windows. With a real model or many people, it has to be measured again.

## Limits

- The content is the same prepared sales report for every request, in the language of the answer. It says so itself.
- Only Word, Excel, PowerPoint and PDF are created. Images and videos are still prepared samples.
- A server that is stopped while a task runs ends the task as before. If it crashes after the file was stored and before the task ended, the file stays and the credits stay reserved.
- An existing database needs `setup:database` once for migration 0003.
