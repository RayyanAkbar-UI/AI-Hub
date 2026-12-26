import {
  AiHubError,
  idempotencyPayload,
  isTerminalEvent,
  isTerminalJobStatus,
  LocalStateSchema,
  simulatedCredits,
  subtractSimulatedCredits,
  SuggestModelRequestSchema,
  TaskRequestSchema,
  type AiHubClient,
  type Charge,
  type Estimate,
  type Job,
  type JobStatus,
  type Locale,
  type LocalState,
  type ModelDescriptor,
  type RunEvent,
  type SimulatedCredits,
  type StartRunInput,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import {
  MOCK_PRICE_VERSION,
  mockModels,
  sampleArtifacts,
  sampleFileFor,
  toolSummary,
  type ApprovalOutcome,
} from '@ai-hub/fixtures';
import { resolveResponseLanguage } from '@ai-hub/i18n';
import {
  capabilitiesOf,
  createTaskRecord,
  estimateTask,
  mainAnswer,
  modelIdsOf,
  planTask,
  requireSuggested,
  runTask,
  simulatedCharge,
  suggestFor,
  type EventBody,
  type TaskPlan,
  type TaskRecord,
} from '@ai-hub/orchestrator';
import { createMockProvider, requireModel, type MockProviderOptions } from '@ai-hub/providers';
import {
  changedRequest,
  createEmptyState,
  createLocalState,
  createSampleFiles,
  createScheduleStore,
  createStepGuard,
  createWorkflowStore,
  hasAnswer,
  isAsked,
  isStateReset,
  requireContext,
  stepOf,
  withAnswers,
  withEndedStep,
  withQuestion,
  withUsedContext,
  type AnswerPlace,
} from './local-state.ts';
import type { StateStore } from './state-store.ts';
import {
  endOf,
  eventsOf,
  idsOf,
  isOtherTask,
  missingEvents,
  type TaskIds,
  withoutCompletion,
} from './stored-task.ts';
import type { TabSignal } from './tab-signal.ts';
import { createTemporaryMemory, requireTemporaryContext } from './temporary-chat.ts';

export const INITIAL_SIMULATED_CREDITS = simulatedCredits(1_000);

const ESTIMATE_TTL_MS = 5 * 60_000;

export interface MockClientOptions {
  readonly store: StateStore;
  /** Connects clients that share a store. Without it, nothing goes wrong, only later. */
  readonly signal?: TabSignal;
  readonly now?: () => Date;
  readonly newId?: () => Uuid;
  /** Pause before each text chunk. Tests pass a function they control. */
  readonly pause?: (signal: AbortSignal) => Promise<void>;
  /** Resolves after a time limit, or early if the signal is aborted. */
  readonly wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  /** Makes a simulated model fail, for tests. */
  readonly scenario?: MockProviderOptions['scenario'];
  readonly seed?: number;
  /** The list of models, for tests in which it changes. */
  readonly models?: () => readonly ModelDescriptor[];
}

/** What the person accepted: the estimate, which is the plan, and their own ceiling. */
const maxCredits = ({ plan, request: { maxCharge } }: Run): number =>
  maxCharge.kind === 'simulated' ? Math.min(plan.credits, maxCharge.simulatedCredits) : 0;

/** Created on the first use of a clientRequestId and kept for every retry. */
interface Start {
  readonly epoch: Uuid;
  /** Only for a temporary chat: the one that this task belongs to. */
  readonly chatId: Uuid | undefined;
  readonly payload: string;
  readonly ids: TaskIds;
  readonly runId: Uuid;
  /** The user message, new or already stored. */
  readonly questionId: Uuid;
  /** One for each planned answer. */
  readonly answerIds: readonly Uuid[];
  /** A write of the question was tried. If it failed, it may still have been stored. */
  isTried: boolean;
  /** Shared by calls that arrive while the first one is still being stored. */
  pending: Promise<Job> | undefined;
}

interface Approval {
  readonly toolCallId: Uuid;
  readonly expiresAt: string;
  outcome: ApprovalOutcome | undefined;
  readonly decided: PromiseWithResolvers<ApprovalOutcome>;
}

interface Run {
  job: Job;
  readonly plan: TaskPlan;
  /** What was really taken from the balance. Null while a write may or may not be stored. */
  booked: SimulatedCredits | null;
  /** What has been sent so far, in the form in which it is stored. */
  readonly record: TaskRecord;
  approval: Approval | undefined;
  readonly start: Start;
  readonly conversationId: Uuid;
  readonly request: TaskRequest;
  /** The text at the start. A later change does not reach a task that has begun. */
  readonly instruction: string | undefined;
  /** The language of the results. */
  readonly locale: Locale;
  readonly events: RunEvent[];
  readonly abort: AbortController;
  /** Resolved and replaced whenever an event is added. */
  changed: PromiseWithResolvers<void>;
}

const placeOf = ({ start, conversationId }: Run): AnswerPlace => ({
  runId: start.runId,
  questionId: start.questionId,
  conversationId,
});

/** The instructions of a task were deleted before its answer was stored. */
class InstructionDeletedError extends Error {
  override readonly name = 'InstructionDeletedError';
}

export interface MockClient extends AiHubClient {
  /**
   * What a task of this tab has really cost, however it ended. Null while it runs, for a task that
   * this tab does not know, and if nobody can tell whether the charge was stored.
   */
  readonly costOf: (runId: Uuid) => Promise<Charge | null>;
}

const defaultWait = (milliseconds: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, milliseconds);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

/**
 * In-process demo service. It returns prepared results, opens no connections and has no
 * code path to a real provider.
 *
 * Several tabs may each have a client on the same store. ADR-009 describes the rules: every
 * write is one transaction that first compares the stored epoch, and the order of the commits
 * decides every race.
 */
export const createMockClient = (options: MockClientOptions): MockClient => {
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => crypto.randomUUID());
  const wait = options.wait ?? defaultWait;
  const pause = options.pause ?? ((signal: AbortSignal) => wait(120, signal));
  const listModels = options.models ?? (() => mockModels);
  const provider = createMockProvider({
    now,
    newId,
    pause,
    seed: options.seed,
    scenario: (request, stage) =>
      request.demoSample === 'insufficient_credits'
        ? 'quota_exceeded'
        : (options.scenario?.(request, stage) ?? 'normal'),
  });

  const estimates = new Map<
    Uuid,
    { readonly estimate: Estimate; readonly payload: string; readonly isTemporary: boolean }
  >();
  /** By epoch and clientRequestId, so work from an old epoch never meets newer work. */
  const starts = new Map<string, Start>();
  /** Keys of tasks whose temporary chat has ended. They hold no text. */
  const endedStarts = new Set<string>();
  const runs = new Map<Uuid, Run>();

  const emit = (run: Run, body: EventBody): void => {
    run.events.push({
      ...body,
      runId: run.job.id,
      seq: run.events.length + 1,
      timestamp: timestamp(),
    });
    const { resolve } = run.changed;
    run.changed = Promise.withResolvers();
    resolve();
  };

  const isFinished = (run: Run): boolean => isTerminalJobStatus(run.job.status);

  const setStatus = (run: Run, status: JobStatus, extra: Partial<Job> = {}): void => {
    const at = timestamp();
    run.job = {
      ...run.job,
      ...extra,
      status,
      updatedAt: at,
      finishedAt: isTerminalJobStatus(status) ? at : null,
    };
  };

  const finishCancelled = (run: Run, reason: 'user' | 'reset' | 'deleted'): void => {
    if (isFinished(run)) return;
    setStatus(run, 'cancelled');
    emit(run, { kind: 'run.cancelled', payload: { reason } });
    run.abort.abort();
  };

  const finishFailed = (run: Run, error: AiHubError): void => {
    if (isFinished(run)) return;
    setStatus(run, 'failed', { error: error.data });
    emit(run, { kind: 'run.failed', payload: { error: error.data } });
    run.abort.abort();
  };

  /** Forgets the temporary chat at once. What it has spent stays spent. */
  const endTemporaryChat = (reason: 'deleted' | 'reset'): void => {
    const { epoch: chatId } = temporary.state();
    temporary.clear();
    for (const [id, run] of runs) {
      if (run.start.chatId !== chatId) continue;
      finishCancelled(run, reason);
      runs.delete(id);
    }
    for (const [key, start] of starts) {
      if (start.chatId !== chatId) continue;
      starts.delete(key);
      endedStarts.add(key);
    }
    // They hold the question as well.
    for (const [id, { isTemporary }] of estimates) if (isTemporary) estimates.delete(id);
  };

  let shownEpoch: Uuid | undefined;
  /** Ends and forgets everything that belongs to another epoch than the stored one. */
  const forgetOlderWork = (epoch: Uuid): void => {
    if (shownEpoch !== undefined && shownEpoch !== epoch) endTemporaryChat('reset');
    shownEpoch = epoch;
    for (const [id, run] of runs) {
      if (run.start.epoch === epoch) continue;
      finishCancelled(run, 'reset');
      runs.delete(id);
    }
    for (const [key, start] of starts) if (start.epoch !== epoch) starts.delete(key);
    for (const [id, { estimate }] of estimates) if (estimate.epoch !== epoch) estimates.delete(id);
  };

  const onPublish = (state: LocalState): void => {
    guard.note(state);
    forgetOlderWork(state.epoch);
    for (const run of runs.values()) {
      if (run.start.chatId !== undefined) continue;
      // The conversation was deleted, here or in another tab.
      if (!isAsked(placeOf(run), state)) finishCancelled(run, 'deleted');
      else if (!hasInstruction(run, state) && !run.abort.signal.aborted) {
        // As on the server, the task stops, and what it has written so far stays.
        run.abort.abort();
        stop(run).catch(() => undefined);
      }
    }
  };

  /** False if the task was given instructions that no longer exist. */
  const hasInstruction = ({ request }: Run, { instructions }: LocalState): boolean =>
    request.instructionId === undefined ||
    instructions.some(({ id }) => id === request.instructionId);

  const local = createLocalState<LocalState>({
    store: options.store,
    signal: options.signal,
    now,
    newId,
    parse: (value) => LocalStateSchema.safeParse(value).data,
    createEmpty: () => ({
      ...createEmptyState(newId),
      simulatedCreditBalance: INITIAL_SIMULATED_CREDITS,
    }),
    onPublish,
  });
  const { methods, instructions, fail, timestamp, enqueue, requireEpoch, commit } = local;
  const guard = createStepGuard(fail);
  const temporary = createTemporaryMemory<LocalState>(() => createEmptyState(newId), fail);

  /** Checks what a task refers to, in the place where its conversation is. */
  const requireStored = (request: TaskRequest, state: LocalState): void => {
    if (request.isTemporary) requireTemporaryContext(request, temporary.state(), fail);
    else requireContext(request, state, fail);
  };

  const parseRequest = (input: TaskRequest): TaskRequest => {
    const parsed = TaskRequestSchema.safeParse(input);
    if (!parsed.success) throw fail('INVALID_INPUT', 'The task request is not valid');
    if (parsed.data.mode !== 'mock') throw fail('MODE_DISABLED', 'Only mock mode exists here');
    return parsed.data;
  };

  /** Runs for the estimate and again for the start, because the models may have changed. */
  const requireRunnable = (request: TaskRequest): void => {
    const models = listModels();
    requireSuggested(models, request);
    const needs = { ...request, capabilities: capabilitiesOf(request) };
    for (const id of modelIdsOf(request)) requireModel(models, id, needs, fail);
    if (request.taskType === 'compare' && !request.additionalModelIds) {
      throw fail('INVALID_INPUT', 'A comparison needs at least two models');
    }
    const { flow } = planTask(request);
    if (flow && !request.toolPolicy.allowedCapabilities.includes(flow.capability)) {
      throw fail('CAPABILITY_UNAVAILABLE', `The request does not allow ${flow.capability}`);
    }
    if (request.attachmentIds.some((id) => !sampleArtifacts.some((file) => file.id === id))) {
      throw fail('INVALID_INPUT', 'Only sample files can be attached');
    }
  };

  const requireRun = (runId: Uuid): Run => {
    const run = runs.get(runId);
    if (!run) throw fail('INVALID_INPUT', 'Unknown run');
    return run;
  };

  /** Unfinished runs of this tab count as spent. Other tabs are met when a run is charged. */
  const requireCredits = (
    request: TaskRequest,
    { epoch, simulatedCreditBalance }: LocalState,
  ): void => {
    const accepted = request.maxCharge;
    const { credits } = planTask(request);
    const reserved = [...runs.values()]
      .filter((run) => run.start.epoch === epoch && !isFinished(run))
      .reduce((sum, run) => sum + run.plan.credits, 0);
    if (
      simulatedCreditBalance - reserved < credits ||
      (accepted.kind === 'simulated' && accepted.simulatedCredits < credits)
    ) {
      throw fail('QUOTA_EXCEEDED', 'Not enough simulated credits');
    }
  };

  const isExpired = ({ expiresAt }: Estimate): boolean => now().getTime() >= Date.parse(expiresAt);

  /** Most estimates are only looked at. Without this, they would stay until the page closes. */
  const forgetExpiredEstimates = (): void => {
    for (const [id, { estimate }] of estimates) if (isExpired(estimate)) estimates.delete(id);
  };

  const requireEstimate = (estimateId: Uuid, { epoch, payload }: Start): void => {
    const quoted = estimates.get(estimateId);
    // An old estimate may still be here if this tab has not read the new state yet.
    if (quoted?.estimate.epoch !== epoch || quoted.payload !== payload) {
      throw fail('INVALID_INPUT', 'The estimate does not belong to this request');
    }
    if (isExpired(quoted.estimate)) {
      throw fail('ESTIMATE_EXPIRED', 'The estimate has expired', true);
    }
  };

  /** Another tab has stored a different task with the same `clientRequestId`. */
  const isTaken = ({ messages }: LocalState, { ids }: Start): boolean =>
    messages.some(
      ({ id, runId }) =>
        isOtherTask(id, ids.question) || (runId !== undefined && isOtherTask(runId, ids.run)),
    );

  const requireCharge = (run: Run, state: LocalState): SimulatedCredits => {
    const credits = run.record.credits();
    if (state.simulatedCreditBalance < credits) {
      throw fail('QUOTA_EXCEEDED', 'Another tab used the remaining credits');
    }
    // The engine has checked every amount already. This holds even if it is wrong.
    if (credits > maxCredits(run)) {
      throw fail('PROVIDER_INVALID_RESPONSE', 'The charge is above the estimate', true);
    }
    return credits;
  };

  /**
   * The browser stores only the new balance. Nothing there can show later whether it was stored,
   * so this is tried once.
   */
  const completeTemporary = async (run: Run, chatId: Uuid): Promise<void> => {
    run.record.finish('completed');
    await commit(run.start.epoch, (state) => {
      // The chat has ended while this was waiting.
      if (isFinished(run)) return state;
      const credits = requireCharge(run, state);
      run.booked = null;
      return {
        ...state,
        simulatedCreditBalance: subtractSimulatedCredits(state.simulatedCreditBalance, credits),
      };
    });
    if (isFinished(run)) return;
    run.booked = run.record.credits();
    temporary.change(chatId, (state) => withRunAnswers(state, run, run.record));
  };

  /** What the run has written, stored below its question. */
  const withRunAnswers = (
    state: LocalState,
    run: Run,
    record: Pick<TaskRecord, 'answers' | 'citations'>,
  ): LocalState =>
    isTaken(state, run.start)
      ? state
      : withUsedContext(
          withAnswers(state, placeOf(run), record, timestamp()),
          run.job.id,
          run.events,
        );

  /** For every end but the completion. Also ends the step of a workflow that has asked for it. */
  const withRunEnd = (state: LocalState, run: Run, error: AiHubError | null): LocalState =>
    withEndedStep(
      withRunAnswers(state, run, {
        ...run.record,
        answers: () => withoutCompletion(run.record.answers(), run.plan),
      }),
      {
        clientRequestId: run.request.clientRequestId,
        runId: run.start.runId,
        conversationId: run.conversationId,
      },
      error && error.data.code,
      run.booked === null ? null : simulatedCharge(run.booked),
      timestamp(),
    );

  const recordFor = (plan: TaskPlan, { answerIds }: Start, locale: Locale): TaskRecord =>
    createTaskRecord(plan, answerIds, (outcome) => toolSummary(outcome, locale));

  /** Its answers and its charge are stored. */
  const finishCompleted = (run: Run, record: TaskRecord): void => {
    const credits = record.credits();
    run.booked = credits;
    emit(run, {
      kind: 'usage.reported',
      payload: {
        usage: {
          providerRequestId: null,
          reportedAt: timestamp(),
          inputTokens: null,
          outputTokens: null,
          reasoningTokens: null,
          cachedInputTokens: null,
          toolCharge: run.plan.flow && simulatedCharge(run.plan.flow.credits),
          totalCharge: simulatedCharge(credits),
          priceVersion: MOCK_PRICE_VERSION,
          status: 'confirmed',
        },
      },
    });
    const answers = record.answers();
    setStatus(run, 'completed', {
      resultRefs: [
        ...answers.map(({ id: messageId }) => ({ type: 'message' as const, messageId })),
        ...record
          .artifacts()
          .map(({ id: artifactId }) => ({ type: 'artifact' as const, artifactId })),
      ],
    });
    const messageId = mainAnswer(run.plan, answers)?.id ?? null;
    emit(run, { kind: 'run.completed', payload: { messageId } });
  };

  /**
   * Whether this task has its end already, stored by another tab or before this page was opened. The
   * first end that is stored is the only one, whatever this tab has seen of the task.
   */
  const hasStoredEnd = (state: LocalState, run: Run): boolean => {
    const step = stepOf(state, run.request.clientRequestId);
    return hasAnswer(state, placeOf(run)) || (step !== undefined && step.status !== 'running');
  };

  /**
   * The same for a stop. If another tab has ended the step without knowing its cost, it has left the
   * task to the tab that works on it, which still stores what there is of the text.
   */
  const hasFinalEnd = (state: LocalState, run: Run): boolean =>
    hasStoredEnd(state, run) &&
    (hasAnswer(state, placeOf(run)) || stepOf(state, run.request.clientRequestId)?.charge !== null);

  /**
   * Only inside the queue. Stores an end that costs nothing, wherever the conversation is. If
   * another end was stored first, writes nothing and returns the state that has it.
   */
  const storeEnd = async (
    run: Run,
    hasEnd: (state: LocalState, run: Run) => boolean,
    error: AiHubError | null,
  ): Promise<LocalState | undefined> => {
    const { epoch, chatId } = run.start;
    let winner: LocalState | undefined;
    const change = (state: LocalState): LocalState => {
      if (!hasEnd(state, run)) return withRunEnd(state, run, error);
      winner = state;
      return state;
    };
    if (chatId === undefined) await commit(epoch, change);
    else temporary.change(chatId, change);
    return winner;
  };

  /** Ends the run as it is stored, with the cost that was booked then. Writes nothing. */
  const adopt = (run: Run, state: LocalState, ownError?: AiHubError): void => {
    if (isFinished(run)) return;
    const { plan, start, locale, request } = run;
    const answers = state.messages.filter(({ runId }) => runId === start.runId);
    // A task that was stopped before its first word is only known to its workflow. Otherwise the
    // answers count: a step can also fail because its completed and paid task has no result.
    const step = answers.length === 0 ? stepOf(state, request.clientRequestId) : undefined;
    const failure =
      ownError ??
      fail(step?.errorCode ?? 'PROVIDER_FAILED', 'The simulated model failed earlier', true);
    const record = recordFor(plan, start, locale);
    const stored = eventsOf(answers, plan, state.citations, failure.data);
    for (const event of stored) record.apply(event);
    const items = answers[0]?.usedContext;
    if (items && !run.events.some(({ kind }) => kind === 'context.used')) {
      emit(run, { kind: 'context.used', payload: { items } });
    }
    for (const event of missingEvents(run.events, stored)) emit(run, event);
    const end = step ? (step.status === 'failed' ? 'failed' : 'stopped') : endOf(answers, plan);
    if (end === 'completed') {
      record.finish('completed');
      finishCompleted(run, record);
      return;
    }
    run.booked = simulatedCredits(0);
    if (end === 'failed') finishFailed(run, failure);
    else finishCancelled(run, 'user');
  };

  /** The charge and all answers are one write. If another end was stored first, it counts. */
  const complete = (run: Run): Promise<void> =>
    enqueue(async () => {
      if (isFinished(run)) return;
      const { chatId } = run.start;
      let isTried = false;
      let winner: LocalState | undefined;
      const write = (): Promise<void> =>
        commit(run.start.epoch, (state) => {
          if (isTried && !isAsked(placeOf(run), state)) {
            throw fail('UNKNOWN_USAGE', 'The question was deleted while its answer was stored');
          }
          if (isTaken(state, run.start)) throw changedRequest(fail);
          if (!isAsked(placeOf(run), state)) return state;
          // Also if the first try was stored although it reported a failure.
          if (hasStoredEnd(state, run)) {
            winner = state;
            return state;
          }
          if (!hasInstruction(run, state)) {
            // This transaction shows that nothing was stored, also not by a first try.
            run.booked = simulatedCredits(0);
            throw new InstructionDeletedError();
          }
          run.record.finish('completed');
          const credits = requireCharge(run, state);
          isTried = true;
          run.booked = null;
          return {
            ...withRunAnswers(state, run, run.record),
            simulatedCreditBalance: subtractSimulatedCredits(state.simulatedCreditBalance, credits),
          };
        });
      try {
        if (chatId !== undefined) await completeTemporary(run, chatId);
        else
          await write().catch((error: unknown) => {
            if (error instanceof AiHubError || error instanceof InstructionDeletedError)
              throw error;
            // The write may have been stored even though it reported a failure. The run ID of
            // the answer shows whether it was, so trying again cannot charge twice.
            return write();
          });
      } catch (error) {
        if (isStateReset(error)) finishCancelled(run, 'reset');
        else if (error instanceof InstructionDeletedError) void stop(run).catch(() => undefined);
        else if (error instanceof AiHubError) finishFailed(run, error);
        else {
          finishFailed(run, fail('UNKNOWN_USAGE', 'The simulated charge could not be saved', true));
        }
        return;
      }
      if (winner) {
        adopt(run, winner);
        return;
      }
      // The commit found that the question was deleted, and has already ended the run.
      if (!isFinished(run)) finishCompleted(run, run.record);
    });

  /** Keeps the partial answer without a charge. If the answers were stored first, they count. */
  const stop = (run: Run): Promise<void> =>
    enqueue(async () => {
      if (isFinished(run)) return;
      let winner: LocalState | undefined;
      try {
        winner = await storeEnd(run, hasFinalEnd, null);
      } catch (error) {
        if (isStateReset(error)) {
          finishCancelled(run, 'reset');
          return;
        }
        // Nothing was charged either way, but the caller must know that the text is lost.
        finishCancelled(run, 'user');
        throw error;
      }
      if (winner) adopt(run, winner);
      else finishCancelled(run, 'user');
    });

  /** Keeps what there is, marked as failed and without a charge. An end that is stored counts. */
  const failRun = (run: Run, error: AiHubError): Promise<void> =>
    enqueue(async () => {
      if (isFinished(run)) return;
      run.record.finish('failed');
      let winner: LocalState | undefined;
      try {
        winner = await storeEnd(run, hasStoredEnd, error);
      } catch (storeError) {
        if (isStateReset(storeError)) finishCancelled(run, 'reset');
        // Otherwise the first problem is the one to report. Nothing was charged.
      }
      if (winner) adopt(run, winner, error);
      else finishFailed(run, error);
    });

  /** The first decision counts. Later ones, and the time limit, change nothing. */
  const settle = (run: Run, approval: Approval, outcome: ApprovalOutcome): void => {
    if (approval.outcome !== undefined || run.abort.signal.aborted) return;
    approval.outcome = outcome;
    setStatus(run, 'running');
    approval.decided.resolve(outcome);
  };

  const waitForApproval = (run: Run, toolCallId: Uuid, expiresAt: string): void => {
    const approval: Approval = {
      toolCallId,
      expiresAt,
      outcome: undefined,
      decided: Promise.withResolvers(),
    };
    run.approval = approval;
    setStatus(run, 'waiting_approval');
    const { signal } = run.abort;
    void wait(Date.parse(expiresAt) - now().getTime(), signal).then(() => {
      settle(run, approval, 'expired');
      // After a stop, only this lets the simulated work end. It does not count as a decision.
      approval.decided.resolve('expired');
    });
  };

  const execute = async (run: Run): Promise<void> => {
    const { request, abort, start, instruction } = run;
    setStatus(run, 'running');
    emit(run, { kind: 'run.started', payload: { modelId: request.modelId, mode: 'mock' } });
    if (request.instructionId !== undefined && instruction !== undefined) {
      const sourceId = request.instructionId;
      const usedChars = instruction.length;
      emit(run, {
        kind: 'context.used',
        payload: { items: [{ source: 'instruction', sourceId, usedChars, isPartial: false }] },
      });
    }
    const { locale } = run;
    const { taskType } = request;
    const format =
      request.outputFormat ??
      (taskType === 'create' ? 'docx' : taskType === 'studio' ? 'image' : null);
    try {
      const events = runTask({
        request,
        runId: start.runId,
        answerIds: start.answerIds,
        locale,
        provider,
        instruction,
        file: format && sampleFileFor(format, locale),
        signal: abort.signal,
        now,
        newId,
        pause,
        wait,
        decision: async (toolCallId) =>
          run.approval?.toolCallId === toolCallId ? run.approval.decided.promise : 'denied',
      });
      for await (const event of events) {
        // Whoever aborted the run also ends it.
        if (abort.signal.aborted) return;
        run.record.apply(event);
        if (event.kind === 'tool.approval_required') {
          waitForApproval(run, event.payload.toolCallId, event.payload.expiresAt);
        } else if (event.kind === 'tool.progress') {
          const { completedSteps, totalSteps } = event.payload;
          if (completedSteps !== null && totalSteps !== null) {
            run.job = { ...run.job, progress: { completedSteps, totalSteps } };
          }
        }
        emit(run, event);
      }
    } catch (error) {
      if (abort.signal.aborted) return;
      await failRun(
        run,
        error instanceof AiHubError
          ? error
          : fail('PROVIDER_FAILED', 'The simulation failed unexpectedly', true),
      );
      return;
    }
    if (!abort.signal.aborted) await complete(run);
  };

  const begin = (start: Start, input: StartRunInput, request: TaskRequest): Promise<Job> =>
    enqueue(async () => {
      let conversationId = newId();
      /** The state with the answers of this task, if it has ended before. */
      let ended: LocalState | undefined;
      let instruction: string | undefined;
      /** `browser` holds the credits. For a temporary chat it is another state than its own. */
      const ask = (state: LocalState, browser: LocalState): LocalState => {
        // Also for a repeated start, which begins the task only now.
        instruction = state.instructions.find(({ id }) => id === request.instructionId)?.text;
        guard.require(request, browser);
        if (isTaken(state, start) || isTaken(browser, start)) {
          // The task that is stored can still be asked for.
          starts.delete(`${start.epoch} ${request.clientRequestId}`);
          throw changedRequest(fail);
        }
        // Below, only this very request is found, because its IDs follow from all of it. A task
        // that has ended is the same one, whatever the list of models says by now.
        const answer = state.messages.find(({ runId }) => runId === start.runId);
        if (answer) {
          conversationId = answer.conversationId;
          ended = state;
          return state;
        }
        // An earlier attempt was stored, but its caller was told that it failed.
        const stored = state.messages.find(({ id }) => id === start.ids.question);
        if (stored) {
          conversationId = stored.conversationId;
          requireRunnable(request);
          if (request.instructionId !== undefined && instruction === undefined) {
            throw fail('INVALID_INPUT', 'Unknown instructions');
          }
          return state;
        }
        if (start.isTried) {
          // Either the write was lost, or it was stored and the question has been deleted since.
          // Nobody can tell, so a deleted question must not return. A new request ID can start.
          throw fail('JOB_CANCELLED', 'The question of this request is no longer stored');
        }
        requireRunnable(request);
        requireEstimate(input.estimateId, start);
        requireStored(request, state);
        requireCredits(request, browser);
        // A conversation that is gone gets no successor with its ID. Deleting the old one again,
        // maybe late from another tab, would delete the new one as well.
        const known = state.conversations.find(({ id }) => id === request.conversationId);
        if (known) conversationId = known.id;
        if (request.questionId) return state;
        start.isTried = true;
        return withQuestion(state, {
          questionId: start.questionId,
          conversationId,
          request,
          draftEditId: input.draftEditId,
          at: timestamp(),
        });
      };
      if (start.chatId === undefined) await commit(start.epoch, (state) => ask(state, state));
      else {
        const browser = await requireEpoch(start.epoch);
        temporary.change(start.chatId, (state) => ask(state, browser));
      }

      const at = timestamp();
      const locale = resolveResponseLanguage(request.prompt, request.language);
      const plan = planTask(request);
      const run: Run = {
        job: {
          id: start.runId,
          ownerId: null,
          type: request.taskType,
          mode: 'mock',
          status: 'queued',
          createdAt: at,
          updatedAt: at,
          finishedAt: null,
          estimateId: input.estimateId,
          epoch: start.epoch,
          conversationId,
          resultRefs: [],
          cancelRequested: false,
        },
        plan,
        booked: simulatedCredits(0),
        record: recordFor(plan, start, locale),
        approval: undefined,
        start,
        conversationId,
        request,
        instruction,
        locale,
        events: [],
        abort: new AbortController(),
        changed: Promise.withResolvers(),
      };
      estimates.delete(input.estimateId);
      runs.set(run.job.id, run);
      const queued = run.job;
      if (ended) {
        // It does not run again and costs nothing more.
        setStatus(run, 'running');
        emit(run, { kind: 'run.started', payload: { modelId: request.modelId, mode: 'mock' } });
        adopt(run, ended);
      } else void execute(run);
      return queued;
    });

  return {
    mode: 'mock',

    listModels: async () => listModels(),

    suggestModel: async (input) => {
      const parsed = SuggestModelRequestSchema.safeParse(input);
      if (!parsed.success) throw fail('INVALID_INPUT', 'The question for a model is not valid');
      if (parsed.data.mode !== 'mock') throw fail('MODE_DISABLED', 'Only mock mode exists here');
      return suggestFor(listModels(), parsed.data);
    },

    estimate: async ({ request: input, epoch }) => {
      const request = parseRequest(input);
      requireRunnable(request);
      await enqueue(async () => {
        const state = await requireEpoch(epoch);
        requireStored(request, state);
        requireCredits(request, state);
      });
      const estimate = estimateTask(request, {
        estimateId: newId(),
        epoch,
        expiresAt: new Date(now().getTime() + ESTIMATE_TTL_MS).toISOString(),
      });
      forgetExpiredEstimates();
      estimates.set(estimate.estimateId, {
        estimate,
        payload: idempotencyPayload(request),
        isTemporary: request.isTemporary === true,
      });
      return estimate;
    },

    startRun: async (input) => {
      const request = parseRequest(input.request);
      const payload = idempotencyPayload(request);
      const key = `${input.epoch} ${request.clientRequestId}`;
      if (endedStarts.has(key)) {
        throw fail('JOB_CANCELLED', 'The temporary chat of this request has ended');
      }
      const ids = idsOf(input.epoch, request.clientRequestId, payload);
      const start: Start = starts.get(key) ?? {
        epoch: input.epoch,
        chatId: request.isTemporary && temporary.state().epoch,
        payload,
        // All of them follow from the request, so that it finds its task again after a reload.
        ids,
        runId: ids.run,
        questionId: request.questionId ?? ids.question,
        answerIds: planTask(request).answers.map((_answer, index) => ids.answer(index)),
        isTried: false,
        pending: undefined,
      };
      if (start.payload !== payload) throw changedRequest(fail);
      starts.set(key, start);
      const existing = runs.get(start.runId);
      if (existing) {
        await enqueue(() => requireEpoch(input.epoch));
        return existing.job;
      }
      start.pending ??= begin(start, input, request).finally(() => {
        start.pending = undefined;
      });
      return start.pending;
    },

    subscribe: async function* (runId, { afterSeq = 0, signal } = {}) {
      const run = requireRun(runId);
      const aborted = Promise.withResolvers<undefined>();
      const onAbort = (): void => aborted.resolve(undefined);
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        let index = afterSeq;
        while (!signal?.aborted) {
          const event = run.events[index];
          if (event) {
            index += 1;
            yield event;
            if (isTerminalEvent(event)) return;
          } else if (isTerminalJobStatus(run.job.status)) {
            return;
          } else {
            await Promise.race([run.changed.promise, aborted.promise]);
          }
        }
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
    },

    cancel: async (runId) => {
      const run = requireRun(runId);
      if (!isFinished(run)) {
        run.job = { ...run.job, cancelRequested: true, updatedAt: timestamp() };
        run.abort.abort();
        await stop(run);
      }
      return run.job;
    },

    decideApproval: async ({ runId, toolCallId, decision }) => {
      const run = requireRun(runId);
      const { approval } = run;
      const refusal = (): AiHubError =>
        fail('INVALID_INPUT', 'This run is not waiting for this decision');
      if (approval?.toolCallId !== toolCallId) throw refusal();
      const outcome = decision === 'approve' ? 'approved' : 'denied';
      if (approval.outcome === undefined) {
        // Another tab may have reset the data or deleted the conversation. Reading ends the run.
        await enqueue(() => requireEpoch(run.start.epoch));
        const isLate = now().getTime() >= Date.parse(approval.expiresAt);
        settle(run, approval, isLate ? 'expired' : outcome);
      }
      if (approval.outcome !== outcome) throw refusal();
      return run.job;
    },

    getJob: async (runId) => requireRun(runId).job,

    instructions,

    temporaryChat: {
      subscribe: temporary.subscribe,
      end: async () => endTemporaryChat('deleted'),
    },

    ...methods,

    workflows: createWorkflowStore(local),

    schedules: createScheduleStore(local),

    costOf: async (runId) => {
      const run = runs.get(runId);
      return run && isFinished(run) && run.booked !== null ? simulatedCharge(run.booked) : null;
    },

    ...createSampleFiles(fail),
  };
};
