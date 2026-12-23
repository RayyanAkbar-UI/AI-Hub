import {
  addSimulatedCredits,
  simulatedCredits,
  type Artifact,
  type Citation,
  type ContentPart,
  type Message,
  type SimulatedCredits,
  type Uuid,
} from '@ai-hub/contracts';
import type { ApprovalOutcome } from '@ai-hub/fixtures';
import type { PlannedAnswer, TaskPlan } from './plan.ts';
import type { EventBody } from './run-task.ts';

/** An answer as it is stored. */
export interface RecordedAnswer extends PlannedAnswer {
  readonly id: Uuid;
  readonly contentParts: readonly ContentPart[];
  readonly ending?: NonNullable<Message['ending']>;
}

export interface TaskRecord {
  /** Must be called for every event that was sent, so that both always tell the same. */
  apply(event: EventBody): void;
  /** Ends the only answer of a run. The answers of the others end with their own events. */
  finish(result: 'completed' | 'failed'): void;
  /** What there is to store: finished and failed answers, and those with some content. */
  answers(): readonly RecordedAnswer[];
  citations(): readonly Citation[];
  artifacts(): readonly Artifact[];
  /** Failed answers cost nothing. */
  credits(): SimulatedCredits;
}

export const createTaskRecord = (
  plan: TaskPlan,
  answerIds: readonly Uuid[],
  summary: (outcome: ApprovalOutcome) => string,
): TaskRecord => {
  const answers = plan.answers.map((answer, index) => ({
    ...answer,
    id: answerIds[index] ?? '',
    parts: [] as ContentPart[],
    result: undefined as 'completed' | 'failed' | undefined,
    credits: simulatedCredits(0),
  }));
  const citations: Citation[] = [];
  const artifacts: Artifact[] = [];
  const isSingle = answers.length === 1;

  const update = (id: Uuid | undefined, change: (answer: (typeof answers)[number]) => void) => {
    const answer = id === undefined ? answers[0] : answers.find((item) => item.id === id);
    if (answer) change(answer);
  };
  const add = (part: ContentPart, id?: Uuid): void =>
    update(id, ({ parts }) => {
      const last = parts.at(-1);
      if (part.type === 'text' && last?.type === 'text') {
        parts[parts.length - 1] = { type: 'text', text: last.text + part.text };
      } else parts.push(part);
    });

  return {
    apply: ({ kind, payload }) => {
      if (kind === 'text.delta') add({ type: 'text', text: payload.text }, payload.messageId);
      else if (kind === 'citation.added') {
        citations.push(payload.citation);
        add({ type: 'citation_ref', citationId: payload.citation.id });
      } else if (kind === 'artifact.ready') {
        artifacts.push(payload.artifact);
        add({ type: 'artifact_ref', artifactId: payload.artifact.id });
      } else if (kind === 'tool.decided' && payload.outcome !== 'approved') {
        const { toolCallId, outcome } = payload;
        add({ type: 'tool_call_result', toolCallId, outcome: 'denied', summary: summary(outcome) });
      } else if (kind === 'tool.progress' && plan.flow?.approval) {
        // An approved action has only happened once its last step is done.
        const { toolCallId, completedSteps, totalSteps } = payload;
        if (completedSteps !== totalSteps) return;
        const text = summary('approved');
        add({ type: 'tool_call_result', toolCallId, outcome: 'succeeded', summary: text });
      } else if (kind === 'answer.completed') {
        update(payload.messageId, (answer) => {
          answer.result = 'completed';
          if (payload.charge.kind === 'simulated') answer.credits = payload.charge.simulatedCredits;
        });
      } else if (kind === 'answer.failed') {
        update(payload.messageId, (answer) => {
          answer.result = 'failed';
        });
      }
    },
    finish: (result) => {
      if (isSingle) update(undefined, (answer) => (answer.result = result));
    },
    answers: () =>
      answers.flatMap(({ id, modelId, stage, parts, result }) => {
        if (!result && parts.length === 0) return [];
        const ending = result === 'failed' ? 'failed' : result ? undefined : 'stopped';
        return [{ id, modelId, stage, contentParts: [...parts], ...(ending && { ending }) }];
      }),
    citations: () => citations,
    artifacts: () => artifacts,
    credits: () =>
      isSingle
        ? plan.credits
        : answers.reduce(
            (sum, answer) => addSimulatedCredits(sum, answer.credits),
            simulatedCredits(0),
          ),
  };
};
