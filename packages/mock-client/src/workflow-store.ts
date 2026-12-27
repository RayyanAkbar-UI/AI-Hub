import {
  AiHubError,
  idempotencyPayload,
  isNextWorkflowRun,
  WORKFLOW_LIMITS,
  WorkflowRunSchema,
  WorkflowSchema,
  type Charge,
  type ErrorCode,
  type LocalState,
  type StepRun,
  type TaskRequest,
  type Uuid,
  type WorkflowRun,
  type WorkflowStore,
} from '@ai-hub/contracts';
import type { LocalStateService } from './local-state.ts';
import { versionAfter, withoutSchedules } from './schedule-store.ts';
import { isQuestionOf } from './stored-task.ts';

type Fail = LocalStateService<LocalState>['fail'];

const isOpen = ({ finishedAt }: WorkflowRun): boolean => finishedAt === null;

/** Makes room for one more run. The oldest finished ones go first, and an open one never. */
const withRoom = (runs: readonly WorkflowRun[]): readonly WorkflowRun[] => {
  const surplus = runs.length + 1 - WORKFLOW_LIMITS.runs;
  if (surplus <= 0) return runs;
  const oldest = runs
    .filter((run) => !isOpen(run))
    .toSorted((a, b) => ((a.finishedAt ?? '') < (b.finishedAt ?? '') ? -1 : 1))
    .slice(0, surplus);
  return runs.filter((run) => !oldest.includes(run));
};

/** Why a call was refused, for the page. */
export type Refuse = (humanMessage: string, reason: string) => AiHubError;

export const createRefuse =
  (fail: Fail): Refuse =>
  (humanMessage, reason) =>
    new AiHubError({ ...fail('INVALID_INPUT', humanMessage).data, details: { reason } });

/** Adds a run that `isNextWorkflowRun` has accepted as a new one. */
export const withNewRun = <S extends LocalState>(state: S, run: WorkflowRun, refuse: Refuse): S => {
  const others = withRoom(state.workflowRuns);
  if (others.length >= WORKFLOW_LIMITS.runs) {
    throw refuse('Too many runs are still open', 'too_many');
  }
  return { ...state, workflowRuns: [...others, run] };
};

/**
 * Workflows and their runs in the state of this browser. Every rule is checked in the transaction
 * that writes, so it also holds between tabs that know nothing of each other.
 */
export const createWorkflowStore = <S extends LocalState>({
  fail,
  enqueue,
  commit,
}: Pick<LocalStateService<S>, 'fail' | 'enqueue' | 'commit'>): WorkflowStore => {
  const refuse = createRefuse(fail);

  return {
    save: ({ workflow: input, replaces, epoch }) =>
      enqueue(async () => {
        const parsed = WorkflowSchema.safeParse(input);
        if (!parsed.success) throw fail('INVALID_INPUT', 'The workflow is not valid');
        const workflow = parsed.data;
        await commit(epoch, (state) => {
          const existing = state.workflows.find(({ id }) => id === workflow.id);
          if (replaces !== undefined && (existing?.updatedAt ?? null) !== replaces) {
            throw refuse('Another version of the workflow is stored', 'workflow_changed');
          }
          if (existing) {
            const changed = {
              ...workflow,
              createdAt: existing.createdAt,
              updatedAt: versionAfter(existing.updatedAt, workflow.updatedAt),
            };
            return {
              ...state,
              workflows: state.workflows.map((item) => (item === existing ? changed : item)),
            };
          }
          if (state.workflows.length >= WORKFLOW_LIMITS.workflows) {
            throw refuse('There are too many workflows', 'too_many');
          }
          return { ...state, workflows: [...state.workflows, workflow] };
        });
      }),

    delete: ({ id, epoch }) =>
      enqueue(() =>
        commit(epoch, (state) =>
          state.workflows.some((workflow) => workflow.id === id)
            ? {
                ...withoutSchedules(state, ({ workflowId }) => workflowId === id),
                workflows: state.workflows.filter((workflow) => workflow.id !== id),
              }
            : state,
        ),
      ),

    saveRun: ({ run: input, epoch }) =>
      enqueue(() =>
        // The stored run was parsed with the state, in this same transaction.
        commit(epoch, (state) => {
          const parsed = WorkflowRunSchema.safeParse(input);
          if (!parsed.success) throw fail('INVALID_INPUT', 'The run of the workflow is not valid');
          const run = parsed.data;
          const stored = state.workflowRuns.find(({ id }) => id === run.id) ?? null;
          if (run.revision !== (stored?.revision ?? 0) + 1) {
            throw refuse('The run has changed in the meantime', 'revision_changed');
          }
          if (!isNextWorkflowRun(stored, run)) {
            throw fail('INVALID_INPUT', 'The run may not change like this');
          }
          if (stored) {
            return {
              ...state,
              workflowRuns: state.workflowRuns.map((item) => (item === stored ? run : item)),
            };
          }
          return withNewRun(state, run, refuse);
        }),
      ),

    deleteRun: ({ id, epoch }) =>
      enqueue(() =>
        commit(epoch, (state) => {
          const stored = state.workflowRuns.find((run) => run.id === id);
          if (!stored) return state;
          if (isOpen(stored)) throw fail('INVALID_INPUT', 'The run has not ended');
          return { ...state, workflowRuns: state.workflowRuns.filter((run) => run !== stored) };
        }),
      ),
  };
};

const hasRequest = ({ request }: StepRun, clientRequestId: Uuid): boolean =>
  request?.clientRequestId === clientRequestId;

/** The step of a workflow that has sent this request. */
export const stepOf = ({ workflowRuns }: LocalState, clientRequestId: Uuid): StepRun | undefined =>
  workflowRuns.flatMap(({ steps }) => steps).find((step) => hasRequest(step, clientRequestId));

/** Whether an open run of a workflow has sent this request and still waits for its end. */
export const isOpenStep = ({ workflowRuns }: LocalState, clientRequestId: Uuid): boolean =>
  workflowRuns.some(({ steps }) =>
    steps.some((step) => step.status === 'running' && hasRequest(step, clientRequestId)),
  );

export interface StepGuard {
  /** Remembers every request of a workflow in this state. Called for each state that was read. */
  readonly note: (state: LocalState) => void;
  /**
   * A request that belongs to a workflow starts only while its step waits for it, exactly as it is
   * stored. Has to run in the transaction that stores the question, so that a stop or a deletion
   * that was stored first always wins.
   */
  readonly require: (request: TaskRequest, state: LocalState) => void;
}

/**
 * For one client. A deleted run is no longer in the state, so only the memory of this client tells
 * that a late request belonged to it. Whoever carries on a run has read it through this client.
 */
export const createStepGuard = (fail: Fail): StepGuard => {
  const seen = new Set<Uuid>();
  const requestsIn = ({ workflowRuns }: LocalState): readonly StepRun[] =>
    workflowRuns.flatMap(({ steps }) => steps);
  return {
    note: (state) => {
      for (const { request } of requestsIn(state)) if (request) seen.add(request.clientRequestId);
    },
    require: (request, state) => {
      const { clientRequestId } = request;
      const step = stepOf(state, clientRequestId);
      if (step ? step.status !== 'running' : seen.has(clientRequestId)) {
        throw fail('JOB_CANCELLED', 'The workflow of this request has ended');
      }
      if (step?.request && idempotencyPayload(step.request) !== idempotencyPayload(request)) {
        throw fail('INVALID_INPUT', 'The workflow has stored another request');
      }
    },
  };
};

/**
 * Without the runs that belong to deleted conversations, finished or not. A run holds copies of the
 * questions and answers, so it may not outlive them.
 */
export const withoutRunsOf = (
  { workflowRuns, messages }: LocalState,
  deleted: ReadonlySet<Uuid>,
): WorkflowRun[] => {
  // The ID of a question names its request. Its run may not know the conversation yet.
  const questions = messages.filter(
    ({ role, conversationId }) => role === 'user' && deleted.has(conversationId),
  );
  return workflowRuns.filter(
    ({ conversationId, steps }) =>
      !(conversationId !== null && deleted.has(conversationId)) &&
      !steps.some(
        ({ request }) =>
          request && questions.some(({ id }) => isQuestionOf(id, request.clientRequestId)),
      ),
  );
};

/** Ends an open run at the step where it stands. Nothing after it has begun. */
const endRun = (
  run: WorkflowRun,
  status: 'cancelled' | 'failed',
  end: (step: StepRun) => StepRun,
  at: string,
): WorkflowRun => {
  const next = {
    ...run,
    status,
    steps: run.steps.map((step): StepRun => {
      if (step.status === 'running') return end(step);
      const isLater = step.status === 'pending' || step.status === 'waiting_approval';
      return isLater ? { ...step, status: 'skipped' } : step;
    }),
    revision: run.revision + 1,
    updatedAt: at,
    finishedAt: at,
  };
  const parsed = WorkflowRunSchema.safeParse(next);
  // Never stores what could not be read again.
  return parsed.success && isNextWorkflowRun(run, parsed.data) ? parsed.data : run;
};

/**
 * Ends the step of a task that was stopped or has failed, in the write that ends the task. Without
 * it, a page that closes right afterwards would leave no trace of a task that had no text yet, and
 * the workflow would start it again.
 */
export const withEndedStep = <S extends LocalState>(
  state: S,
  task: { readonly clientRequestId: Uuid; readonly runId: Uuid; readonly conversationId: Uuid },
  /** Null if the person has stopped the task. */
  errorCode: ErrorCode | null,
  /** What was booked. Null if nobody knows. */
  charge: Charge | null,
  at: string,
): S => {
  const open = state.workflowRuns.find((run) =>
    run.steps.some((step) => step.status === 'running' && hasRequest(step, task.clientRequestId)),
  );
  if (!open) return state;
  const status = errorCode ? 'failed' : 'cancelled';
  const ended = endRun(
    { ...open, conversationId: open.conversationId ?? task.conversationId },
    status,
    (step) => ({ ...step, status, runId: step.runId ?? task.runId, charge, errorCode }),
    at,
  );
  return {
    ...state,
    workflowRuns: state.workflowRuns.map((run) => (run === open ? ended : run)),
  };
};
