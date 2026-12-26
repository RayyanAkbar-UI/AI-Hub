import type { Message, Uuid } from '@ai-hub/contracts';

/** A question on the screen, with every version of it. */
export interface Turn {
  readonly questionId: Uuid;
  /** The question before it on the same branch, or null for the first one. */
  readonly previousId: Uuid | null;
  /** All questions in the same place, oldest first. Includes this one. */
  readonly versions: readonly Uuid[];
  /** The message that another version of this question follows. */
  readonly parentId: Uuid | null;
}

/** One way through a conversation, from its first question to the newest one that follows. */
export interface Branch {
  readonly messages: readonly Message[];
  readonly turns: ReadonlyMap<Uuid, Turn>;
  /** The last question. It names the branch. */
  readonly lastQuestionId: Uuid | null;
}

/**
 * Every question with its place. Questions in the same place are versions of each other. Their
 * place is the question before them, not the answer, because a question can have several answers.
 * The service stores every message after its parent. Data of the first version could lose a parent
 * when two tabs saved at once, so a message without a known parent follows the one before it, as
 * it was shown then.
 */
export const turnsOf = (
  messages: readonly Message[],
): {
  /** The question that each message is or answers. */
  readonly questionOf: ReadonlyMap<Uuid, Uuid | null>;
  readonly turns: ReadonlyMap<Uuid, Turn>;
} => {
  const questionOf = new Map<Uuid, Uuid | null>();
  const turns = new Map<Uuid, Omit<Turn, 'versions'>>();
  const versions = new Map<Uuid | null, Uuid[]>();
  let before: Uuid | null = null;
  for (const { id, role, parentId } of messages) {
    const isFirst = parentId === null && role === 'user';
    const isKnown = parentId !== null && questionOf.has(parentId);
    const parent: Uuid | null = isFirst || isKnown ? parentId : before;
    const place = parent === null ? null : (questionOf.get(parent) ?? null);
    questionOf.set(id, role === 'user' ? id : place);
    before = id;
    if (role !== 'user') continue;
    turns.set(id, { questionId: id, previousId: place, parentId: parent });
    versions.set(place, [...(versions.get(place) ?? []), id]);
  }
  return {
    questionOf,
    turns: new Map(
      [...turns].map(([id, turn]) => [
        id,
        { ...turn, versions: versions.get(turn.previousId) ?? [] },
      ]),
    ),
  };
};

/**
 * The branch that contains the chosen question and continues with what was asked last. Without a
 * choice, or if the chosen question is gone, it is the branch of the newest question.
 */
export const branchOf = (messages: readonly Message[], chosenId: Uuid | null): Branch => {
  const { questionOf, turns } = turnsOf(messages);
  // A question comes after the one it follows, so one pass finds everything that follows it.
  const following = new Set<Uuid | null>();
  let lastQuestionId: Uuid | null = null;
  if (chosenId !== null && turns.has(chosenId)) {
    for (const { questionId, previousId } of turns.values()) {
      if (questionId !== chosenId && !following.has(previousId)) continue;
      following.add(questionId);
      lastQuestionId = questionId;
    }
  } else lastQuestionId = [...turns.keys()].at(-1) ?? null;

  const shown = new Map<Uuid, Turn>();
  let turn = lastQuestionId === null ? undefined : turns.get(lastQuestionId);
  while (turn) {
    const { questionId, previousId } = turn;
    shown.set(questionId, turn);
    turn = previousId === null ? undefined : turns.get(previousId);
  }
  return {
    messages: messages.filter(({ id }) => {
      const question = questionOf.get(id) ?? null;
      return question === null || shown.has(question);
    }),
    turns: shown,
    lastQuestionId,
  };
};
