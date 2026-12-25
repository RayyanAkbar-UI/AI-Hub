import {
  orderSteps,
  type Charge,
  type ErrorCode,
  type StepRun,
  type Uuid,
  type Workflow,
  type WorkflowRun,
  type WorkflowStep,
} from '@ai-hub/contracts';
import { addCharges, noCharge } from './charge.ts';

/** How the task of a step has ended. */
export interface StepEnd {
  readonly status: 'completed' | 'failed' | 'cancelled';
  readonly messageId: Uuid | null;
  /** Null if nobody knows it. */
  readonly charge: Charge | null;
  readonly errorCode: ErrorCode | null;
}

/** The first run of a workflow that the person has just started. */
export const newRun = (parts: {
  readonly id: Uuid;
  readonly workflow: Workflow;
  readonly input: string;
  readonly maxCharge: Charge;
  readonly at: string;
}): WorkflowRun => {
  const { id, workflow, input, maxCharge, at } = parts;
  return {
    id,
    workflow,
    input,
    conversationId: null,
    status: 'running',
    steps: workflow.steps.map(({ id: stepId }) => ({
      stepId,
      status: 'pending',
      request: null,
      runId: null,
      messageId: null,
      charge: null,
      errorCode: null,
    })),
    maxCharge,
    revision: 1,
    createdAt: at,
    updatedAt: at,
    finishedAt: null,
  };
};

export interface Position {
  readonly step: WorkflowStep;
  readonly state: StepRun;
}

/** Where a run stands: the first step that is not complete. Undefined if all are. */
export const positionOf = ({ workflow, steps }: WorkflowRun): Position | undefined => {
  for (const step of orderSteps(workflow.steps) ?? []) {
    const state = steps.find(({ stepId }) => stepId === step.id);
    if (state && state.status !== 'completed') return { step, state };
  }
  return undefined;
};

/** Of the steps that have ended before the one that stands next. Their costs are all known. */
export const spentBy = ({ steps, maxCharge }: WorkflowRun): Charge =>
  steps.reduce(
    (sum, { charge }) => (charge ? addCharges(sum, charge) : sum),
    noCharge(maxCharge.kind),
  );

/** The next stored version of a run, with one step changed and nothing else. */
export const withStep = (
  run: WorkflowRun,
  stepId: Uuid,
  change: Partial<StepRun>,
  at: string,
): WorkflowRun => ({
  ...run,
  steps: run.steps.map((step) => (step.stepId === stepId ? { ...step, ...change } : step)),
  revision: run.revision + 1,
  updatedAt: at,
});

/** Skips everything that has not begun, and ends the run. */
const ended = (run: WorkflowRun, status: 'completed' | 'failed' | 'cancelled'): WorkflowRun => ({
  ...run,
  status,
  steps: run.steps.map((step) =>
    step.status === 'pending' || step.status === 'waiting_approval'
      ? { ...step, status: 'skipped' }
      : step,
  ),
  finishedAt: run.updatedAt,
});

/** The person ended the run before its next step began, or at a stop. */
export const endedByPerson = (run: WorkflowRun, at: string): WorkflowRun =>
  ended({ ...run, revision: run.revision + 1, updatedAt: at }, 'cancelled');

/**
 * The end of one step together with what follows from it, as one version. So no crash can leave a
 * run that has failed or was stopped and looks as if it goes on.
 */
export const withStepEnd = (
  run: WorkflowRun,
  stepId: Uuid,
  end: Partial<StepRun> & Pick<StepEnd, 'status'>,
  { at, isStopping }: { readonly at: string; readonly isStopping: boolean },
): WorkflowRun => {
  const next = { ...withStep(run, stepId, end, at), status: 'running' as const };
  if (end.status !== 'completed') return ended(next, end.status);
  if (!positionOf(next)) return ended(next, 'completed');
  return isStopping ? ended(next, 'cancelled') : next;
};
