import type { Message, Uuid } from '@ai-hub/contracts';
import type { EventBody, TaskPlan } from '@ai-hub/orchestrator';

/**
 * An ID that always follows from the request and its epoch, so that a page that sends a request
 * again after a reload meets the task that exists, and not a second one. `index` tells the IDs of
 * one request apart. Version 8 of a UUID is free for such uses, so none is ever a random one.
 */
export const idFromRequest = (epoch: Uuid, clientRequestId: Uuid, index: number): Uuid =>
  Array.from(clientRequestId, (digit, position) => {
    if (digit === '-') return digit;
    if (position === 14) return '8';
    // Holds the variant of the UUID.
    if (position === 19) return digit;
    const mixed = parseInt(digit, 16) ^ parseInt(epoch.charAt(position), 16);
    return (position === 0 ? mixed ^ index : mixed).toString(16);
  }).join('');

export type StoredEnd = 'completed' | 'failed' | 'stopped';

/** How a task has ended whose answers are stored. */
export const endOf = (answers: readonly Message[]): StoredEnd => {
  if (answers.some(({ ending }) => ending === 'stopped')) return 'stopped';
  return answers.every(({ ending }) => ending === 'failed') ? 'failed' : 'completed';
};

/** The events of the stored answers. A page that reads them again sees them all at once. */
export const eventsOf = (answers: readonly Message[], plan: TaskPlan): readonly EventBody[] => {
  const isSingle = plan.answers.length === 1;
  return answers.flatMap(({ id: messageId, modelId, stage, contentParts, ending }) => {
    const planned = plan.answers.find(
      (answer) => answer.modelId === modelId && answer.stage === (stage ?? null),
    );
    const texts = contentParts.flatMap((part): EventBody[] =>
      part.type === 'text' && part.text !== ''
        ? [{ kind: 'text.delta', payload: { messageId, text: part.text } }]
        : [],
    );
    if (isSingle || !planned) return texts;
    return [
      {
        kind: 'answer.started',
        payload: { messageId, modelId: planned.modelId, stage: planned.stage },
      },
      ...texts,
      ...(ending
        ? []
        : [
            {
              kind: 'answer.completed' as const,
              payload: { messageId, charge: planned.price.charge },
            },
          ]),
    ];
  });
};
