import {
  AiHubError,
  isTerminalEvent,
  WorkflowRunSchema,
  WorkflowSchema,
  type AiHubClient,
  type Charge,
  type ErrorCode,
  type LanguagePreference,
  type LocalState,
  type Occurrence,
  type RunEvent,
  type TaskRequest,
  type Uuid,
  type Workflow,
  type WorkflowRun,
  type WorkflowStore,
} from '@ai-hub/contracts';
import { amountOf, anyCharge, noCharge, remaining } from './charge.ts';
import { estimateWorkflow, type DryRun } from './dry-run.ts';
import {
  endedByPerson,
  newRun,
  positionOf,
  spentBy,
  withStep,
  withStepEnd,
  type StepEnd,
} from './progress.ts';
import { promptOf, type TaskStep } from './prompt.ts';
import { outputLimitOf, requestOf } from './request.ts';

export interface WorkflowRunnerOptions {
  readonly client: AiHubClient;
  /** Of the browser, so that only one tab carries on a run. */
  readonly locks: Pick<LockManager, 'request'>;
  /** Only for the times that are stored. No decision depends on it. */
  readonly now: () => Date;
  readonly newId: () => Uuid;
  /** The language on the screen. A run keeps the one of its first task. */
  readonly language: () => LanguagePreference;
  /**
   * What an ended task has cost whose events do not say it: one that failed or was stopped. Null if
   * nobody knows. In the demo, such a task costs nothing. The server says it in its statement.
   */
  readonly costOf: (runId: Uuid) => Promise<Charge | null>;
}

/** Why a run does not go on in this tab. The run itself is always in the stored state. */
export type CarryResult =
  | { readonly status: 'ended' }
  /** Until somebody calls `decide`. Nothing is reserved meanwhile. */
  | { readonly status: 'waiting' }
  /** Deleted, or the data was reset. */
  | { readonly status: 'gone' }
  /**
   * The connection, the storage or the session is lost, and nobody can tell what became of the last
   * call. The run stays as it is stored. `carryOn` finds out and goes on.
   */
  | { readonly status: 'interrupted'; readonly error: unknown };

interface RunInput {
  readonly runId: Uuid;
  readonly epoch: Uuid;
}

interface NewRunInput {
  readonly workflow: Workflow;
  readonly input: string;
  /** What the person has accepted for all steps together, after a dry run. */
  readonly maxCharge: Charge;
  /**
   * The planned time that this run is for. Its decision and the run are stored together, so it is
   * refused with `details.reason = "already_decided"` if another tab was first.
   */
  readonly planned?: { readonly scheduleId: Uuid; readonly dueAt: string };
  readonly epoch: Uuid;
}

export interface WorkflowRunner {
  /** Throws INVALID_INPUT for a workflow that cannot run, or without an input that it needs. */
  readonly dryRun: (input: {
    readonly workflow: Workflow;
    readonly input: string;
    readonly epoch: Uuid;
  }) => Promise<DryRun>;
  /** Stores a new run and starts nothing. `carryOn` does that. */
  readonly create: (input: NewRunInput) => Promise<WorkflowRun>;
  /**
   * Stores a new run and carries it on in this tab. It takes the lock of the run first, so that
   * another tab that sees the stored run at once can only wait for it. Rejects like `create`.
   * `result` is that of `carryOn`.
   */
  readonly start: (
    input: NewRunInput,
  ) => Promise<{ readonly run: WorkflowRun; readonly result: Promise<CarryResult> }>;
  /**
   * Carries on a run until it ends, waits for the person or is interrupted. Never rejects. If
   * another tab carries it on, this one waits and takes over when that tab is closed.
   */
  readonly carryOn: (input: RunInput) => Promise<CarryResult>;
  /**
   * Answers a stop. `revision` is the one on the screen. Throws INVALID_INPUT, with
   * `details.reason = "revision_changed"`, if the run has changed since. Carry it on afterwards.
   */
  readonly decide: (
    input: RunInput & {
      readonly stepId: Uuid;
      readonly revision: number;
      readonly decision: 'continue' | 'end';
    },
  ) => Promise<void>;
  /** The person ends the run. Resolves as `carryOn` does, usually with `ended`. */
  readonly stop: (input: RunInput) => Promise<CarryResult>;
  /** Stops waiting for other tabs. Everything that is stored stays as it is. */
  readonly close: () => void;
}

/** The service has looked at the request and has not started it. Any other error leaves it open. */
const REFUSALS: ReadonlySet<ErrorCode> = new Set([
  'INVALID_INPUT',
  'FORBIDDEN',
  'MODE_DISABLED',
  'RUNS_PAUSED',
  'CAPABILITY_UNAVAILABLE',
  'QUOTA_EXCEEDED',
  'JOB_CANCELLED',
  'VALIDATION_FAILED',
]);

const refusalIn = (error: unknown): ErrorCode | undefined => {
  if (!(error instanceof AiHubError)) return undefined;
  const { code, retryable } = error.data;
  // The request is in use by another tab, so it says nothing about the task.
  if (code === 'INVALID_INPUT' && retryable) return undefined;
  return REFUSALS.has(code) ? code : undefined;
};

const isRevisionChanged = (error: unknown): boolean =>
  error instanceof AiHubError && error.data.details['reason'] === 'revision_changed';

const isReset = (error: unknown): boolean =>
  error instanceof AiHubError && error.data.code === 'STATE_RESET';

/** A task that did not start. */
class NotStarted {
  readonly status: 'failed' | 'cancelled';
  readonly errorCode: ErrorCode | null;

  constructor(errorCode: ErrorCode | null) {
    this.status = errorCode ? 'failed' : 'cancelled';
    this.errorCode = errorCode;
  }
}

/** What this tab does with one run right now. */
interface Work {
  /** The task that runs, once the service has it. */
  taskId: Uuid | undefined;
}

/**
 * Runs the steps of a workflow one after the other, each as an ordinary task of the client.
 *
 * Everything that matters is stored before it happens and read again before the next step. A step
 * stores its request, then starts it, and only then stores what came of it. So wherever the page is
 * closed, the same request goes out again and finds the task that exists (ADR-019).
 */
export const createWorkflowRunner = (options: WorkflowRunnerOptions): WorkflowRunner => {
  const { client, locks, newId } = options;
  const closing = new AbortController();
  /** Runs that this tab carries on or waits for. */
  const carried = new Map<Uuid, Promise<CarryResult>>();
  /** Runs that this tab has the lock of. */
  const working = new Map<Uuid, Work>();
  /** Kept until the run has ended, also over an interruption. */
  const stopping = new Set<Uuid>();
  const isStopping = (runId: Uuid): boolean => stopping.has(runId);

  const at = (): string => options.now().toISOString();

  const fail = (code: ErrorCode, humanMessage: string, reason?: string): AiHubError =>
    new AiHubError({
      code,
      humanMessage,
      requestId: newId(),
      retryable: false,
      details: reason === undefined ? {} : { reason },
    });

  const store = (): WorkflowStore => {
    if (!client.workflows) throw fail('CAPABILITY_UNAVAILABLE', 'This client stores no workflows');
    return client.workflows;
  };

  /** The state and the run as they are stored now. No run if it is gone or of another epoch. */
  const read = async ({
    runId,
    epoch,
  }: RunInput): Promise<{ state: LocalState; run: WorkflowRun | undefined }> => {
    const state = await client.loadState();
    const run =
      state.epoch === epoch ? state.workflowRuns.find(({ id }) => id === runId) : undefined;
    return { state, run };
  };

  const requireWorkflow = (input: Workflow, text: string): Workflow => {
    const parsed = WorkflowSchema.safeParse(input);
    if (!parsed.success) throw fail('INVALID_INPUT', 'The workflow is not valid');
    const usesInput = parsed.data.steps.some(
      (step) => step.kind === 'task' && step.prompt.some(({ type }) => type === 'input'),
    );
    if (usesInput && text.trim() === '') {
      throw fail('INVALID_INPUT', 'The workflow needs an input', 'input_missing');
    }
    return parsed.data;
  };

  /**
   * What a step stores before it starts, or why it cannot start. The accepted amount holds for the
   * whole run, so a step that could pass it ends the run before anything is sent.
   */
  const prepare = async (
    step: TaskStep,
    run: WorkflowRun,
    state: LocalState,
  ): Promise<TaskRequest | ErrorCode> => {
    const prompt = promptOf(step, run, state);
    if (prompt === undefined) return 'VALIDATION_FAILED';
    const left = remaining(run.maxCharge, spentBy(run));
    const first = run.steps.find(({ request }) => request !== null)?.request;
    const request = requestOf(step, {
      clientRequestId: newId(),
      conversationId: run.conversationId,
      mode: client.mode,
      prompt,
      maxCharge: anyCharge(run.maxCharge.kind),
      maxOutputTokens: outputLimitOf(step, await client.listModels()),
      language: first?.language ?? options.language(),
    });
    try {
      const { worstCaseCharge } = await client.estimate({ request, epoch: state.epoch });
      if (worstCaseCharge.kind !== left.kind) return 'MODE_DISABLED';
      if (amountOf(worstCaseCharge) > amountOf(left)) return 'QUOTA_EXCEEDED';
      return { ...request, maxCharge: worstCaseCharge };
    } catch (error) {
      if (refusalIn(error) === undefined) throw error;
      // Stored and refused again at the start, so that this is not mistaken for the case above.
      return { ...request, maxCharge: left };
    }
  };

  /**
   * Finds the task of a stored request or starts it. `isNew`: this tab has just stored the request,
   * so there is no task yet.
   */
  const startTask = async (
    step: TaskStep,
    request: TaskRequest,
    run: WorkflowRun,
    state: LocalState,
    isNew: boolean,
  ): Promise<{ readonly taskId: Uuid; readonly conversationId: Uuid | null } | NotStarted> => {
    const { epoch } = state;
    const start = async (estimateId: Uuid) => {
      // Belongs to no edit, so the draft of the person stays.
      const job = await client.startRun({ request, estimateId, epoch, draftEditId: newId() });
      return { taskId: job.id, conversationId: job.conversationId ?? null };
    };
    if (!isNew) {
      try {
        // No estimate has this ID. So this finds a task that exists and never starts one.
        return await start(newId());
      } catch (error) {
        if (refusalIn(error) !== 'INVALID_INPUT') throw error;
      }
    }
    if (isStopping(run.id)) return new NotStarted(null);
    // The results may have been deleted since the request was stored.
    if (promptOf(step, run, state) !== request.prompt) return new NotStarted('VALIDATION_FAILED');
    try {
      const { estimateId } = await client.estimate({ request, epoch });
      if (isStopping(run.id)) return new NotStarted(null);
      return await start(estimateId);
    } catch (error) {
      const code = refusalIn(error);
      if (code === undefined) throw error;
      return new NotStarted(code);
    }
  };

  const costOf = async (taskId: Uuid): Promise<Charge | null> =>
    options.costOf(taskId).catch(() => null);

  /** Waits for the end of a task and says what it was. */
  const follow = async (
    taskId: Uuid,
    step: TaskStep,
    { maxCharge }: TaskRequest,
  ): Promise<StepEnd> => {
    let charge: Charge | undefined;
    let last: RunEvent | undefined;
    for await (const event of client.subscribe(taskId, { signal: closing.signal })) {
      if (event.kind === 'usage.reported' && event.payload.usage.status === 'confirmed') {
        charge = event.payload.usage.totalCharge;
      }
      if (isTerminalEvent(event)) last = event;
    }
    const failed = (errorCode: ErrorCode, cost: Charge | null): StepEnd => ({
      status: 'failed',
      messageId: null,
      charge: cost,
      errorCode,
    });
    if (last?.kind === 'run.completed') {
      if (!charge) return failed('UNKNOWN_USAGE', null);
      // The service has promised not to do this. The run may not be stored with such a cost.
      if (charge.kind !== maxCharge.kind || amountOf(charge) > amountOf(maxCharge)) {
        return failed('PROVIDER_INVALID_RESPONSE', null);
      }
      const { messageId } = last.payload;
      // A council whose last stage failed has answers, but none that a later step may use.
      if (messageId === null && step.taskType !== 'compare') {
        return failed('PROVIDER_FAILED', charge);
      }
      return {
        status: 'completed',
        messageId: step.taskType === 'compare' ? null : messageId,
        charge,
        errorCode: null,
      };
    }
    if (last?.kind === 'run.failed') {
      const { code } = last.payload.error;
      if (code === 'UNKNOWN_USAGE') return failed(code, null);
      return failed(code, charge ?? (await costOf(taskId)));
    }
    if (last?.kind === 'run.cancelled') {
      const cost = charge ?? (await costOf(taskId));
      return { status: 'cancelled', messageId: null, charge: cost, errorCode: null };
    }
    throw fail('SERVER_FAILED', 'The task was not followed to its end');
  };

  /** Only with the lock. Each round reads what is stored, and makes and stores one change. */
  const work = async (input: RunInput, own: Work): Promise<CarryResult> => {
    const { runId, epoch } = input;
    /** The request that this tab has stored and not sent yet. */
    let unsent: Uuid | undefined;
    for (;;) {
      if (closing.signal.aborted) throw fail('SERVER_FAILED', 'The page is closing');
      const { state, run } = await read(input);
      if (!run) return { status: 'gone' };
      const position = run.finishedAt === null ? positionOf(run) : undefined;
      if (!position) return { status: 'ended' };
      const { step, state: current } = position;
      const save = async (next: WorkflowRun): Promise<void> => {
        try {
          await store().saveRun({ run: next, epoch });
        } catch (error) {
          // Another tab, or the store itself, was first. The next round reads what it is now.
          if (!isRevisionChanged(error)) throw error;
        }
      };
      const end = (stepEnd: Parameters<typeof withStepEnd>[2]): Promise<void> =>
        save(withStepEnd(run, step.id, stepEnd, { at: at(), isStopping: isStopping(runId) }));

      if (current.status !== 'running') {
        if (isStopping(runId)) {
          await save(endedByPerson(run, at()));
        } else if (current.status === 'waiting_approval') {
          return { status: 'waiting' };
        } else if (step.kind === 'approval') {
          const waiting = withStep(run, step.id, { status: 'waiting_approval' }, at());
          await save({ ...waiting, status: 'waiting_approval' });
        } else {
          const request = await prepare(step, run, state);
          if (typeof request === 'string') {
            await end({ status: 'failed', errorCode: request });
          } else {
            await save(withStep(run, step.id, { status: 'running', request }, at()));
            unsent = request.clientRequestId;
          }
        }
        continue;
      }

      const { request } = current;
      if (step.kind !== 'task' || !request) throw fail('VALIDATION_FAILED', 'No request is stored');
      if (own.taskId === undefined) {
        const isNew = unsent === request.clientRequestId;
        unsent = undefined;
        const task = await startTask(step, request, run, state, isNew).catch(
          async (error: unknown) => {
            // A tab without a lock may have ended this step meanwhile. The next round reads it.
            const now = refusalIn(error) === 'JOB_CANCELLED' ? await read(input) : undefined;
            if (!now || now.run?.revision === run.revision) throw error;
            return undefined;
          },
        );
        if (!task) continue;
        if (task instanceof NotStarted) {
          // The service had this task, and now it does not know it.
          const isLost = current.runId !== null;
          await end({
            status: isLost ? 'failed' : task.status,
            errorCode: isLost ? 'UNKNOWN_USAGE' : task.errorCode,
            charge: isLost ? null : noCharge(run.maxCharge.kind),
          });
          continue;
        }
        own.taskId = task.taskId;
        if (current.runId === null) {
          const { conversationId } = task;
          const started = withStep(run, step.id, { runId: task.taskId }, at());
          await save({ ...started, conversationId: run.conversationId ?? conversationId });
          continue;
        }
      }
      const { taskId } = own;
      if (current.runId !== taskId) {
        // Never expected. Nobody can say which of the two tasks counts.
        await end({ status: 'failed', errorCode: 'UNKNOWN_USAGE', charge: null });
        own.taskId = undefined;
        continue;
      }
      // Its end says what became of it, also if this comes too late.
      if (isStopping(runId)) void client.cancel(taskId).catch(() => undefined);
      const stepEnd = await follow(taskId, step, request);
      own.taskId = undefined;
      await end(stepEnd);
    }
  };

  /** Runs with the lock of the run. Never rejects. */
  const guarded = async (input: RunInput): Promise<CarryResult> => {
    const { runId, epoch } = input;
    const own: Work = { taskId: undefined };
    working.set(runId, own);
    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = client.subscribeState({
        onState: (state) => {
          const run =
            state.epoch === epoch ? state.workflowRuns.find(({ id }) => id === runId) : undefined;
          // Another tab has ended the run, so nobody wants this task any more.
          const isWanted = run?.steps.some(
            (step) => step.status === 'running' && (step.runId ?? own.taskId) === own.taskId,
          );
          if (own.taskId === undefined || isWanted) return;
          void client.cancel(own.taskId).catch(() => undefined);
        },
        // The next read reports it.
        onError: () => undefined,
      });
      const result = await work(input, own);
      if (result.status !== 'waiting') stopping.delete(runId);
      return result;
    } catch (error) {
      return isReset(error) ? { status: 'gone' } : { status: 'interrupted', error };
    } finally {
      unsubscribe?.();
      working.delete(runId);
    }
  };

  const lockOf = (runId: Uuid): string => `ai-hub-workflow-${runId}`;

  /**
   * Ends a run that another tab carries on. That tab sees it and stops the task. What the task has
   * cost by then is not known here, so it counts as the most that it could cost.
   */
  const endElsewhere = async (input: RunInput): Promise<CarryResult> => {
    for (;;) {
      const { run } = await read(input);
      if (!run) return { status: 'gone' };
      if (run.finishedAt !== null) return { status: 'ended' };
      const current = positionOf(run);
      const next =
        current?.state.status === 'running'
          ? withStepEnd(
              run,
              current.step.id,
              { status: 'cancelled' },
              { at: at(), isStopping: true },
            )
          : endedByPerson(run, at());
      try {
        await store().saveRun({ run: next, epoch: input.epoch });
      } catch (error) {
        if (!isRevisionChanged(error)) throw error;
      }
    }
  };

  const compose = ({ workflow, input, maxCharge }: NewRunInput): WorkflowRun => {
    const run = WorkflowRunSchema.safeParse(
      newRun({
        id: newId(),
        workflow: requireWorkflow(workflow, input),
        input,
        maxCharge,
        at: at(),
      }),
    );
    if (!run.success) throw fail('INVALID_INPUT', 'The workflow cannot start like this');
    return run.data;
  };

  const storeNew = async (
    run: WorkflowRun,
    { maxCharge, planned, epoch }: NewRunInput,
  ): Promise<void> => {
    if (!planned) return store().saveRun({ run, epoch });
    if (!client.schedules) {
      throw fail('CAPABILITY_UNAVAILABLE', 'This service stores no schedules');
    }
    const occurrence: Occurrence = {
      ...planned,
      outcome: 'started',
      workflowRunId: run.id,
      maxCharge,
      decidedAt: at(),
    };
    await client.schedules.decide({ occurrence, run, epoch });
  };

  /** Does `task` once this tab has the lock of the run. Until then, it waits. Never rejects. */
  const carry = (runId: Uuid, task: () => Promise<CarryResult>): Promise<CarryResult> => {
    const result = locks
      .request(lockOf(runId), { signal: closing.signal }, task)
      .catch((error: unknown): CarryResult => ({ status: 'interrupted', error }))
      .finally(() => carried.delete(runId));
    carried.set(runId, result);
    return result;
  };

  return {
    dryRun: async ({ workflow, input, epoch }) =>
      estimateWorkflow({
        client,
        workflow: requireWorkflow(workflow, input),
        input,
        epoch,
        language: options.language(),
        newId,
      }),

    create: async (input) => {
      const run = compose(input);
      await storeNew(run, input);
      return run;
    },

    start: async (input) => {
      const run = compose(input);
      const stored = Promise.withResolvers<undefined>();
      const result = carry(run.id, async () => {
        try {
          await storeNew(run, input);
        } catch (error) {
          stored.reject(error);
          return { status: 'gone' };
        }
        stored.resolve(undefined);
        return guarded({ runId: run.id, epoch: input.epoch });
      });
      // The lock was never given, for example because the page is closing.
      void result.then((end) => {
        if (end.status === 'interrupted') stored.reject(end.error);
      });
      await stored.promise;
      return { run, result };
    },

    carryOn: (input) => {
      const { runId } = input;
      return carried.get(runId) ?? carry(runId, () => guarded(input));
    },

    decide: async ({ runId, epoch, stepId, revision, decision }) => {
      const { state, run } = await read({ runId, epoch });
      if (state.epoch !== epoch) throw fail('STATE_RESET', 'The data was reset');
      if (run?.revision !== revision) {
        throw fail('INVALID_INPUT', 'The run has changed in the meantime', 'revision_changed');
      }
      const position = positionOf(run);
      if (position?.state.status !== 'waiting_approval' || position.step.id !== stepId) {
        throw fail('INVALID_INPUT', 'The run is not waiting for this decision');
      }
      await store().saveRun({
        run:
          decision === 'continue'
            ? withStepEnd(run, stepId, { status: 'completed' }, { at: at(), isStopping: false })
            : endedByPerson(run, at()),
        epoch,
      });
    },

    stop: async (input) => {
      const { runId } = input;
      stopping.add(runId);
      const own = working.get(runId);
      const current = carried.get(runId);
      if (own && current) {
        // Too early for a stop if there is no task yet. Then the next round sees it.
        if (own.taskId !== undefined) void client.cancel(own.taskId).catch(() => undefined);
        return current;
      }
      try {
        return await locks.request(lockOf(runId), { ifAvailable: true }, (lock) => {
          if (lock) return guarded(input);
          stopping.delete(runId);
          return endElsewhere(input);
        });
      } catch (error) {
        return isReset(error) ? { status: 'gone' } : { status: 'interrupted', error };
      }
    },

    close: () => closing.abort(),
  };
};
