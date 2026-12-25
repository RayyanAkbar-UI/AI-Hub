# ADR-020 — Suggested models and reviews

Date: 2026-12-25
Status: proposed. Rayyan decides with the merge of P4-01, step A.
Owner: Engine and server (P4-01), reviewed by QA

## Problem

[ADR-019](ADR-019-models-workflows-extension.md) decides what a suggestion and a review are. Building them raises a few questions that it leaves open: where the price of a model comes from, when the server checks a suggestion, and how one model gets the answer of another. This record adds no package from outside, no change of the contract and no cost. Instructions and temporary chats follow with step B of P4-01.

## Decision

### One price list, with a price for each model

Until now every simulated answer cost 5 credits, and that was one constant. Now each model has its own price:

| Model | Tier | Credits for one answer |
| --- | --- | --- |
| Mock Model A | Balanced | 5 |
| Mock Model B | Balanced | 5 |
| Mock Model C | Economy | 2 |
| Mock Model D | Frontier | 12 |

- The names, tiers and prices are invented. All four models have the same abilities.
- The price that the page shows (`answerCharge`), the one that is reserved and the one that is charged come from the same list. The registry writes `answerCharge` itself, whatever the source of a model says about its price.
- A model that the list does not name is switched off as `missing_price`. It never gets the price of another one.

### The start checks the suggestion before anything is reserved

- The estimate and the start make the suggestion again with the list of that moment. If it names another model or none, they refuse with `INVALID_INPUT` and `details.reason = "suggestion_changed"`.
- A repeated start of a task that exists returns that task, even if the list has changed since. Otherwise a lost connection could make a running task look refused.
- The suggestion looks at the cost and never at the balance or the limit of the person. If the suggested model is too expensive, the task is refused with `QUOTA_EXCEEDED`, like for a model that the person chose. No cheaper one takes its place.

### An earlier answer reaches the next model as data

- `ModelCall.earlier` is a list of its own, with `role: "data"`, the stage and the text. The reviewer, the critique and the synthesis get it. The question stays as the person wrote it, and nothing of an answer becomes part of it.
- Only complete answers are handed on. If the critique fails, the synthesis gets the draft alone.
- No model learns which other models take part or why it was chosen.
- The adapter for Ollama refuses a call with a stage or an earlier answer, because it has no safe way to mark one yet. So reviews exist only in mock mode, like councils.
- This protects the structure. It does not guarantee that a real model ignores an instruction inside an answer.

### Charge and stored state of a review

A review follows the rules that exist for several answers. The demo and the server differ as before (ADR-013):

| What happens | Stored | Demo | Server |
| --- | --- | --- | --- |
| Both are complete | Both | Both charged | Both charged |
| The answer fails | The failed answer, no review | Nothing | Nothing |
| The review fails | The answer, and the review as failed | The answer | The answer |
| Stopped during the answer | The text so far, as stopped | Nothing | Nothing |
| Stopped during the review | The answer, and the review as stopped | Nothing | The answer |
| The server does not know the usage of a call | What is complete | Does not occur | Stays reserved, `UNKNOWN_USAGE` |

- `run.completed` names the first answer and not the review.
- An answer among several is stored from its `answer.started` event on. So a stop before the first
  word leaves an empty answer that is marked as stopped, and one that never began leaves nothing.
- The review has its own time limit. The limit of the whole task is the sum of both.

## Rejected

| Alternative | Reason |
| --- | --- |
| The page works out the price from the tier | It could show another price than the one that is charged |
| Check the suggestion only for the estimate | The list can change between the estimate and the start |
| Write the earlier answer into the prompt | An instruction in an answer would look like the words of the person |

## Limits

- All answers stay prepared samples. The simulated reviewer reads nothing and says so in its text.
- With the four models of the list, a suggestion is always the same three models. Only the tests switch models off.
- The page does not offer preferences and reviews before P4-04. It does show the two new models in its lists.

## Rollback

Revert the pull request. No stored data needs a change: a stored task with a review stays readable, because the stage `review` is part of contract 2.7.0.
