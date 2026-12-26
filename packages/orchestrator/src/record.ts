import type {
  Artifact,
  Charge,
  Citation,
  ContentPart,
  Message,
  SimulatedCredits,
  Uuid,
} from '@ai-hub/contracts';
import type { ApprovalOutcome } from '@ai-hub/fixtures';
import { addCharges, creditsOf, noCharge } from './charge.ts';
import type { PlannedAnswer, TaskPlan } from './plan.ts';
import type { EventBody } from './run-task.ts';

/** An answer as it is stored. */
export interface RecordedAnswer extends Omit<PlannedAnswer, 'price'> {
  readonly id: Uuid;
  readonly contentParts: readonly ContentPart[];
  readonly ending?: NonNullable<Message['ending']>;
  /** Of a complete answer. Whoever stores a task that did not complete leaves it out. */
  readonly charge?: Charge;
}

export interface TaskRecord {
  /** Must be called for every event that was sent, so that both always tell the same. */
  apply(event: EventBody): void;
  /** Ends the only answer of a run. The answers of the others end with their own events. */
  finish(result: 'completed' | 'failed'): void;
  /**
   * What there is to store: every answer that has begun, also without any text yet. An only answer
   * says nothing when it begins, so it is stored once it has some content or an end.
   */
  answers(): readonly RecordedAnswer[];
  citations(): readonly Citation[];
  artifacts(): readonly Artifact[];
  /** Only completed answers cost something. */
  charge(): Charge;
  /** The same in simulated credits. Zero outside mock mode. */
  credits(): SimulatedCredits;
}

/**
 * The answer that the run names as its result: the only one, the one that was reviewed, or the
 * synthesis of a council. A comparison has none, and neither has a council without a synthesis.
 */
export const mainAnswer = (
  { answers: planned }: TaskPlan,
  answers: readonly RecordedAnswer[],
): RecordedAnswer | undefined => {
  if (planned.length === 1) return answers[0];
  const isReviewed = planned.some(({ stage }) => stage === 'review');
  return answers.find(
    ({ stage, ending }) => stage === (isReviewed ? null : 'synthesis') && !ending,
  );
};

export const createTaskRecord = (
  plan: TaskPlan,
  answerIds: readonly Uuid[],
  summary: (outcome: ApprovalOutcome) => string,
): TaskRecord => {
  const answers = plan.answers.map((answer, index) => ({
    ...answer,
    id: answerIds[index] ?? '',
    parts: [] as ContentPart[],
    hasStarted: false,
    result: undefined as 'completed' | 'failed' | undefined,
    charge: noCharge(plan.charge),
  }));
  const citations: Citation[] = [];
  const artifacts: Artifact[] = [];
  /** A real browser tells what it did step by step, so nothing has to be concluded. */
  let hasBrowserSteps = false;
  const isSingle = answers.length === 1;
  const charge = (): Charge =>
    answers.reduce((sum, answer) => addCharges(sum, answer.charge), noCharge(plan.charge));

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
      } else if (kind === 'source.checked') {
        add({ type: 'source_check', source: payload.source });
      } else if (kind === 'browser.step') {
        hasBrowserSteps = true;
        add({ type: 'browser_step', step: payload.step });
      } else if (kind === 'artifact.ready') {
        artifacts.push(payload.artifact);
        add({ type: 'artifact_ref', artifactId: payload.artifact.id });
      } else if (kind === 'tool.decided' && payload.outcome !== 'approved') {
        const { toolCallId, outcome } = payload;
        add({ type: 'tool_call_result', toolCallId, outcome: 'denied', summary: summary(outcome) });
      } else if (kind === 'tool.progress' && plan.flow?.approval && !hasBrowserSteps) {
        // An approved action has only happened once its last step is done.
        const { toolCallId, completedSteps, totalSteps } = payload;
        if (completedSteps !== totalSteps) return;
        const text = summary('approved');
        add({ type: 'tool_call_result', toolCallId, outcome: 'succeeded', summary: text });
      } else if (kind === 'answer.started') {
        update(payload.messageId, (answer) => (answer.hasStarted = true));
      } else if (kind === 'answer.completed') {
        update(payload.messageId, (answer) => {
          answer.result = 'completed';
          answer.charge = payload.charge;
        });
      } else if (kind === 'answer.failed') {
        update(payload.messageId, (answer) => {
          answer.result = 'failed';
        });
      }
    },
    finish: (result) => {
      if (!isSingle) return;
      update(undefined, (answer) => {
        answer.result = result;
        // The only answer also pays for the tool.
        answer.charge = result === 'completed' ? plan.charge : noCharge(plan.charge);
      });
    },
    answers: () =>
      answers.flatMap(({ id, modelId, stage, parts, hasStarted, result, charge }) => {
        if (!result && !hasStarted && parts.length === 0) return [];
        const ending = result === 'failed' ? 'failed' : result ? undefined : 'stopped';
        const outcome: Pick<RecordedAnswer, 'ending' | 'charge'> = ending ? { ending } : { charge };
        return [{ id, modelId, stage, contentParts: [...parts], ...outcome }];
      }),
    citations: () => citations,
    artifacts: () => artifacts,
    charge,
    credits: () => creditsOf(charge()),
  };
};
