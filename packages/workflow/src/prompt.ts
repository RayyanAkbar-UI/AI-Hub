import {
  composePrompt,
  labelOf,
  WORKFLOW_LIMITS,
  type LocalState,
  type Uuid,
  type Workflow,
  type WorkflowRun,
  type WorkflowStep,
} from '@ai-hub/contracts';

export type TaskStep = Extract<WorkflowStep, { kind: 'task' }>;

const compose = (
  { steps }: Workflow,
  { prompt }: TaskStep,
  input: string,
  resultOf: (stepId: Uuid) => string,
): string =>
  composePrompt(prompt, (part) => ({
    label: labelOf(steps, part),
    text: part.type === 'input' ? input : resultOf(part.stepId),
  }));

/** The prompt for the screen before anything has run. The results are left open. */
export const previewPrompt = (workflow: Workflow, step: TaskStep, input: string): string =>
  compose(workflow, step, input, () => '');

/** As long as the prompt can become, for a cost that no result can raise later. */
export const longestPrompt = (workflow: Workflow, step: TaskStep, input: string): string =>
  compose(workflow, step, input, () => 'x'.repeat(WORKFLOW_LIMITS.dataChars));

/**
 * The names of the input and results that were cut in a prompt of `composePrompt`, such as `input`
 * or `step 2`. No text and no data can contain the two signs, so nothing can fake it.
 */
export const cutLabels = (prompt: string): readonly string[] =>
  Array.from(prompt.matchAll(/\u27e6([^\u27e6\u27e7]*), cut\u27e7/g), ([, label = '']) => label);

/**
 * The answer of a completed step, from the message that is stored now. Undefined if it is gone, not
 * complete, or belongs to another task or conversation.
 */
const resultOf = (stepId: Uuid, run: WorkflowRun, state: LocalState): string | undefined => {
  const step = run.steps.find((one) => one.stepId === stepId);
  if (step?.status !== 'completed' || step.messageId === null) return undefined;
  const message = state.messages.find(({ id }) => id === step.messageId);
  const isResult =
    message?.role === 'assistant' &&
    message.ending === undefined &&
    message.runId === step.runId &&
    message.conversationId === run.conversationId;
  if (!isResult) return undefined;
  return message.contentParts.map((part) => (part.type === 'text' ? part.text : '')).join('');
};

/** The prompt that a step sends. Undefined if a result that it needs is not there. */
export const promptOf = (
  step: TaskStep,
  run: WorkflowRun,
  state: LocalState,
): string | undefined => {
  const results = new Map<Uuid, string>();
  for (const part of step.prompt) {
    if (part.type !== 'step_result') continue;
    const text = resultOf(part.stepId, run, state);
    if (text === undefined) return undefined;
    results.set(part.stepId, text);
  }
  return compose(run.workflow, step, run.input, (stepId) => results.get(stepId) ?? '');
};
