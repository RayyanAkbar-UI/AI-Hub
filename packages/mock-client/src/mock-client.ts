import {
  AiHubError,
  DraftSchema,
  idempotencyPayload,
  isTerminalEvent,
  isTerminalJobStatus,
  LOCAL_STATE_VERSION,
  LocalStateSchema,
  NoteSchema,
  ProjectSchema,
  simulatedCredits,
  StoredConsentSchema,
  subtractSimulatedCredits,
  TaskRequestSchema,
  type AiHubClient,
  type ErrorCode,
  type Estimate,
  type Job,
  type JobStatus,
  type Locale,
  type LocalState,
  type Message,
  type RunEvent,
  type SimulatedCredits,
  type StartRunInput,
  type StateListener,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import {
  findSample,
  loadSampleBytes,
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
  planTask,
  runTask,
  simulatedCharge,
  type EventBody,
  type RecordedAnswer,
  type TaskPlan,
  type TaskRecord,
} from '@ai-hub/orchestrator';
import { createMockProvider, requireModel, type MockProviderOptions } from '@ai-hub/providers';
import { NewerDatabaseError, type StateStore } from './state-store.ts';
import type { TabSignal } from './tab-signal.ts';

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
}

const isSynthesis = ({ stage, ending }: RecordedAnswer): boolean =>
  stage === 'synthesis' && !ending;

/** What the person accepted: the estimate, which is the plan, and their own ceiling. */
const maxCredits = ({ plan, request: { maxCharge } }: Run): number =>
  maxCharge.kind === 'simulated' ? Math.min(plan.credits, maxCharge.simulatedCredits) : 0;

const textOf = ({ contentParts }: Message): string =>
  contentParts.map((part) => (part.type === 'text' ? part.text : '')).join('');

/** Also removes citations that no other message uses. */
const withoutConversations = (
  state: LocalState,
  isDeleted: (conversation: LocalState['conversations'][number]) => boolean,
): LocalState => {
  const deleted = new Set(state.conversations.filter(isDeleted).map(({ id }) => id));
  const messages = state.messages.filter((message) => !deleted.has(message.conversationId));
  const cited = new Set(
    messages.flatMap(({ contentParts }) =>
      contentParts.map((part) => (part.type === 'citation_ref' ? part.citationId : null)),
    ),
  );
  return {
    ...state,
    conversations: state.conversations.filter(({ id }) => !deleted.has(id)),
    messages,
    citations: state.citations.filter(({ id }) => cited.has(id)),
  };
};

/** Created on the first use of a clientRequestId and kept for every retry. */
interface Start {
  readonly epoch: Uuid;
  readonly payload: string;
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
  /** What has been sent so far, in the form in which it is stored. */
  readonly record: TaskRecord;
  approval: Approval | undefined;
  readonly start: Start;
  readonly conversationId: Uuid;
  readonly request: TaskRequest;
  /** The language of the results. */
  readonly locale: Locale;
  readonly events: RunEvent[];
  readonly abort: AbortController;
  /** Resolved and replaced whenever an event is added. */
  changed: PromiseWithResolvers<void>;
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
export const createMockClient = (options: MockClientOptions): AiHubClient => {
  const { signal: tabs } = options;
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => crypto.randomUUID());
  const wait = options.wait ?? defaultWait;
  const pause = options.pause ?? ((signal: AbortSignal) => wait(120, signal));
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

  const estimates = new Map<Uuid, { readonly estimate: Estimate; readonly payload: string }>();
  /** By epoch and clientRequestId, so work from an old epoch never meets newer work. */
  const starts = new Map<string, Start>();
  const runs = new Map<Uuid, Run>();
  const listeners = new Set<StateListener>();

  const timestamp = (): string => now().toISOString();

  const fail = (code: ErrorCode, humanMessage: string, retryable = false): AiHubError =>
    new AiHubError({ code, humanMessage, requestId: newId(), retryable, details: {} });
  const isStateReset = (error: unknown): boolean =>
    error instanceof AiHubError && error.data.code === 'STATE_RESET';

  const translated = (error: unknown): never => {
    throw error instanceof NewerDatabaseError ? fail('APP_OUTDATED', error.message) : error;
  };
  const store: StateStore = {
    read: () => options.store.read().catch(translated),
    update: (change) => options.store.update(change).catch(translated),
  };

  const emptyState = (): LocalState => ({
    schemaVersion: LOCAL_STATE_VERSION,
    epoch: newId(),
    origin: 'new',
    projects: [],
    conversations: [],
    messages: [],
    notes: [],
    citations: [],
    consents: [],
    draft: { text: '', taskType: 'ask', modelId: null, editId: newId() },
    simulatedCreditBalance: INITIAL_SIMULATED_CREDITS,
  });

  const parseState = (value: unknown): LocalState => {
    const parsed = LocalStateSchema.safeParse(value);
    // Unreadable data is reported, not replaced, so nothing is lost without consent.
    if (!parsed.success) throw fail('VALIDATION_FAILED', 'Stored demo state is not readable');
    return parsed.data;
  };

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

  const isAsked = ({ start }: Run, { messages }: LocalState): boolean =>
    messages.some(({ id }) => id === start.questionId);

  /** Ends and forgets everything that belongs to another epoch than the stored one. */
  const forgetOlderWork = (epoch: Uuid): void => {
    for (const [id, run] of runs) {
      if (run.start.epoch === epoch) continue;
      finishCancelled(run, 'reset');
      runs.delete(id);
    }
    for (const [key, start] of starts) if (start.epoch !== epoch) starts.delete(key);
    for (const [id, { estimate }] of estimates) if (estimate.epoch !== epoch) estimates.delete(id);
  };

  /** Everything below runs inside the queue, so states are published in the order they are read. */
  const publish = (state: LocalState): void => {
    for (const listener of [...listeners]) listener.onState(state);
    forgetOlderWork(state.epoch);
    // The conversation was deleted, here or in another tab.
    for (const run of runs.values()) if (!isAsked(run, state)) finishCancelled(run, 'deleted');
  };

  /** Reads and writes run one at a time, so a slow read cannot overtake a newer state. */
  let lastOperation: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = lastOperation.then(operation);
    lastOperation = result.catch(() => undefined);
    return result;
  };

  const readState = async (): Promise<LocalState> => {
    let value = await store.read();
    if (value === undefined) {
      // The first visit, or the site data was cleared. Another tab may have been faster.
      await store.update((current) => {
        value = current ?? emptyState();
        return value;
      });
      tabs?.post();
    }
    const state = parseState(value);
    publish(state);
    return state;
  };

  /** For calls that write nothing. A write compares the epoch in its own transaction. */
  const requireEpoch = async (epoch: Uuid): Promise<LocalState> => {
    const state = await readState();
    if (state.epoch !== epoch) throw fail('STATE_RESET', 'The demo data was reset');
    return state;
  };

  /** One transaction. `change` returns the state it was given if there is nothing to write. */
  const commit = async (epoch: Uuid, change: (state: LocalState) => LocalState): Promise<void> => {
    const written: LocalState[] = [];
    try {
      await store.update((current) => {
        const state = current === undefined ? undefined : parseState(current);
        if (state?.epoch !== epoch) throw fail('STATE_RESET', 'The demo data was reset');
        const next = change(state);
        written.push(next);
        return next === state ? current : next;
      });
    } catch (error) {
      // Shows the new state at once, even if no signal from the other tab arrived.
      if (isStateReset(error)) await readState().catch(reportReadError);
      throw error;
    }
    tabs?.post();
    for (const state of written) publish(state);
  };

  const reportReadError = (error: unknown): void => {
    for (const listener of [...listeners]) listener.onError(error);
  };

  let refreshQueued = false;
  const refresh = (): void => {
    if (refreshQueued) return;
    refreshQueued = true;
    enqueue(() => {
      refreshQueued = false;
      return readState();
    }).catch(reportReadError);
  };
  // One subscription for the life of the page, because runs need it as well as the screen.
  tabs?.subscribe(refresh);

  const parseRequest = (input: TaskRequest): TaskRequest => {
    const parsed = TaskRequestSchema.safeParse(input);
    if (!parsed.success) throw fail('INVALID_INPUT', 'The task request is not valid');
    const request = parsed.data;
    if (request.mode !== 'mock') throw fail('MODE_DISABLED', 'Only mock mode exists here');
    const needs = { ...request, capabilities: capabilitiesOf(request) };
    for (const id of [request.modelId, ...(request.additionalModelIds ?? [])]) {
      requireModel(mockModels, id, needs, fail);
    }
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
    return request;
  };

  const requireNoteConsent = ({ consents }: LocalState): void => {
    if (consents.some((c) => c.purpose === 'project_memory' && c.revokedAt === null)) return;
    throw fail('FORBIDDEN', 'The person has not agreed to project notes');
  };

  /** Rules that need the stored state. Runs once for the estimate and again for the start. */
  const requireContext = (request: TaskRequest, state: LocalState): void => {
    const { questionId, parentId, conversationId, projectId, memoryScope } = request;
    if (projectId && !state.projects.some(({ id }) => id === projectId)) {
      throw fail('INVALID_INPUT', 'Unknown project');
    }
    const conversation = state.conversations.find(({ id }) => id === conversationId);
    if (conversation && conversation.projectId !== (projectId ?? null)) {
      throw fail('INVALID_INPUT', 'The conversation does not belong to this project');
    }
    if (memoryScope === 'project') {
      if (!projectId) throw fail('INVALID_INPUT', 'Project memory needs a project');
      requireNoteConsent(state);
    }
    const isParent = (message: Message): boolean =>
      message.id === parentId && message.conversationId === conversationId;
    // If the whole conversation is gone, the question starts a new one, as without a parent.
    if (parentId && conversation && !state.messages.some(isParent)) {
      throw fail('INVALID_INPUT', 'The question follows a message that is not in its conversation');
    }
    if (!questionId) return;
    const question = state.messages.find(({ id }) => id === questionId);
    if (
      question?.role !== 'user' ||
      question.conversationId !== conversationId ||
      textOf(question) !== request.prompt
    ) {
      throw fail('INVALID_INPUT', 'The prompt is not the text of the stored question');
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

  const withQuestion = (
    state: LocalState,
    questionId: Uuid,
    conversationId: Uuid,
    request: TaskRequest,
    draftEditId: Uuid,
  ): LocalState => {
    const at = timestamp();
    const known = state.conversations.some(({ id }) => id === conversationId);
    const newest = state.messages.findLast((message) => message.conversationId === conversationId);
    return {
      ...state,
      conversations: known
        ? state.conversations.map((item) =>
            item.id === conversationId ? { ...item, updatedAt: at } : item,
          )
        : [
            ...state.conversations,
            {
              id: conversationId,
              projectId: request.projectId ?? null,
              title: request.prompt.slice(0, 80),
              mode: 'mock',
              createdAt: at,
              updatedAt: at,
            },
          ],
      messages: [
        ...state.messages,
        {
          id: questionId,
          conversationId,
          role: 'user',
          contentParts: [
            { type: 'text', text: request.prompt },
            ...request.attachmentIds.map((fileId) => ({ type: 'attachment_ref' as const, fileId })),
          ],
          createdAt: at,
          parentId:
            known && request.parentId !== undefined ? request.parentId : (newest?.id ?? null),
          modelId: null,
          mode: 'mock',
        },
      ],
      draft: state.draft.editId === draftEditId ? { ...state.draft, text: '' } : state.draft,
    };
  };

  const hasAnswer = (state: LocalState, run: Run): boolean =>
    state.messages.some(({ runId }) => runId === run.start.runId);

  /**
   * Stores all answers of a run, with their sources. They go directly after the question and
   * the earlier answers to it, even if another tab added messages in between. Changes nothing
   * if there is nothing to store, if they are stored already, or if the question is gone.
   */
  const withAnswers = (state: LocalState, run: Run): LocalState => {
    const { questionId, runId } = run.start;
    const answers = run.record.answers();
    if (answers.length === 0 || hasAnswer(state, run) || !isAsked(run, state)) return state;
    const last = state.messages.findLastIndex(
      ({ id, role, parentId }) =>
        id === questionId || (role === 'assistant' && parentId === questionId),
    );
    const createdAt = timestamp();
    const messages = answers.map(({ id, modelId, stage, contentParts, ending }): Message => ({
      id,
      conversationId: run.conversationId,
      role: 'assistant',
      contentParts: [...contentParts],
      createdAt,
      parentId: questionId,
      modelId,
      mode: 'mock',
      runId,
      ...(stage && { stage }),
      ...(ending && { ending }),
    }));
    // The same sample source can belong to several answers.
    const added = run.record
      .citations()
      .filter(({ id }) => !state.citations.some((citation) => citation.id === id));
    return {
      ...state,
      messages: state.messages.toSpliced(last + 1, 0, ...messages),
      citations: [...state.citations, ...added],
    };
  };

  /** The charge and all answers are one write. If a stop was stored first, nothing changes. */
  const complete = (run: Run): Promise<void> =>
    enqueue(async () => {
      if (isFinished(run)) return;
      run.record.finish('completed');
      const credits: SimulatedCredits = run.record.credits();
      let isTried = false;
      const write = (): Promise<void> =>
        commit(run.start.epoch, (state) => {
          if (isTried && !isAsked(run, state)) {
            throw fail('UNKNOWN_USAGE', 'The question was deleted while its answer was stored');
          }
          if (hasAnswer(state, run) || !isAsked(run, state)) return state;
          if (state.simulatedCreditBalance < credits) {
            throw fail('QUOTA_EXCEEDED', 'Another tab used the remaining credits');
          }
          // The engine has checked every amount already. This holds even if it is wrong.
          if (credits > maxCredits(run)) {
            throw fail('PROVIDER_INVALID_RESPONSE', 'The charge is above the estimate', true);
          }
          isTried = true;
          return {
            ...withAnswers(state, run),
            simulatedCreditBalance: subtractSimulatedCredits(state.simulatedCreditBalance, credits),
          };
        });
      try {
        await write().catch((error: unknown) => {
          if (error instanceof AiHubError) throw error;
          // The write may have been stored even though it reported a failure. The run ID of
          // the answer shows whether it was, so trying again cannot charge twice.
          return write();
        });
      } catch (error) {
        if (isStateReset(error)) finishCancelled(run, 'reset');
        else if (error instanceof AiHubError) finishFailed(run, error);
        else {
          finishFailed(run, fail('UNKNOWN_USAGE', 'The simulated charge could not be saved', true));
        }
        return;
      }
      // The commit found that the question was deleted, and has already ended the run.
      if (isFinished(run)) return;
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
      const answers = run.record.answers();
      setStatus(run, 'completed', {
        resultRefs: [
          ...answers.map(({ id: messageId }) => ({ type: 'message' as const, messageId })),
          ...run.record
            .artifacts()
            .map(({ id: artifactId }) => ({ type: 'artifact' as const, artifactId })),
        ],
      });
      // A comparison has no main answer, and neither has a council without a synthesis.
      const main = run.plan.answers.length === 1 ? answers[0] : answers.find(isSynthesis);
      emit(run, { kind: 'run.completed', payload: { messageId: main?.id ?? null } });
    });

  /** Keeps the partial answer without a charge. If the completion was stored first, does nothing. */
  const stop = (run: Run): Promise<void> =>
    enqueue(async () => {
      if (isFinished(run)) return;
      try {
        await commit(run.start.epoch, (state) => withAnswers(state, run));
      } catch (error) {
        if (isStateReset(error)) {
          finishCancelled(run, 'reset');
          return;
        }
        // Nothing was charged either way, but the caller must know that the text is lost.
        finishCancelled(run, 'user');
        throw error;
      }
      finishCancelled(run, 'user');
    });

  /** Keeps what there is, marked as failed and without a charge. */
  const failRun = (run: Run, error: AiHubError): Promise<void> =>
    enqueue(async () => {
      if (isFinished(run)) return;
      run.record.finish('failed');
      try {
        await commit(run.start.epoch, (state) => withAnswers(state, run));
      } catch (storeError) {
        if (isStateReset(storeError)) finishCancelled(run, 'reset');
        // Otherwise the first problem is the one to report. Nothing was charged.
      }
      finishFailed(run, error);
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
    const { request, abort, start } = run;
    setStatus(run, 'running');
    emit(run, { kind: 'run.started', payload: { modelId: request.modelId, mode: 'mock' } });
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
      await commit(start.epoch, (state) => {
        // An earlier attempt was stored, but its caller was told that it failed.
        const stored = state.messages.find(({ id }) => id === start.questionId);
        if (stored && !request.questionId) {
          conversationId = stored.conversationId;
          return state;
        }
        if (start.isTried) {
          // Either the write was lost, or it was stored and the question has been deleted since.
          // Nobody can tell, so a deleted question must not return. A new request ID can start.
          throw fail('JOB_CANCELLED', 'The question of this request is no longer stored');
        }
        requireEstimate(input.estimateId, start);
        requireContext(request, state);
        requireCredits(request, state);
        // A conversation that is gone gets no successor with its ID. Deleting the old one again,
        // maybe late from another tab, would delete the new one as well.
        const known = state.conversations.find(({ id }) => id === request.conversationId);
        if (known) conversationId = known.id;
        if (request.questionId) return state;
        start.isTried = true;
        return withQuestion(state, start.questionId, conversationId, request, input.draftEditId);
      });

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
        record: createTaskRecord(plan, start.answerIds, (outcome) => toolSummary(outcome, locale)),
        approval: undefined,
        start,
        conversationId,
        request,
        locale,
        events: [],
        abort: new AbortController(),
        changed: Promise.withResolvers(),
      };
      estimates.delete(input.estimateId);
      runs.set(run.job.id, run);
      const queued = run.job;
      void execute(run);
      return queued;
    });

  return {
    mode: 'mock',

    listModels: async () => mockModels,

    estimate: async ({ request: input, epoch }) => {
      const request = parseRequest(input);
      await enqueue(async () => {
        const state = await requireEpoch(epoch);
        requireContext(request, state);
        requireCredits(request, state);
      });
      const estimate = estimateTask(request, {
        estimateId: newId(),
        epoch,
        expiresAt: new Date(now().getTime() + ESTIMATE_TTL_MS).toISOString(),
      });
      forgetExpiredEstimates();
      estimates.set(estimate.estimateId, { estimate, payload: idempotencyPayload(request) });
      return estimate;
    },

    startRun: async (input) => {
      const request = parseRequest(input.request);
      const payload = idempotencyPayload(request);
      const key = `${input.epoch} ${request.clientRequestId}`;
      const start: Start = starts.get(key) ?? {
        epoch: input.epoch,
        payload,
        runId: newId(),
        questionId: request.questionId ?? newId(),
        answerIds: planTask(request).answers.map(() => newId()),
        isTried: false,
        pending: undefined,
      };
      if (start.payload !== payload) {
        throw fail('INVALID_INPUT', 'clientRequestId was reused with a different payload');
      }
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

    loadState: () => enqueue(readState),

    saveDraft: async ({ draft, epoch }) => {
      const parsed = DraftSchema.safeParse(draft);
      if (!parsed.success) throw fail('INVALID_INPUT', 'The draft is not valid');
      await enqueue(() => commit(epoch, (state) => ({ ...state, draft: parsed.data })));
    },

    createProject: async ({ id, title, epoch }) => {
      const at = timestamp();
      const parsed = ProjectSchema.safeParse({
        id,
        title: title.trim(),
        createdAt: at,
        updatedAt: at,
      });
      if (!parsed.success) throw fail('INVALID_INPUT', 'The project is not valid');
      let project = parsed.data;
      await enqueue(() =>
        commit(epoch, (state) => {
          const existing = state.projects.find((item) => item.id === id);
          if (!existing) return { ...state, projects: [...state.projects, project] };
          if (existing.title !== project.title) {
            throw fail('INVALID_INPUT', 'The project ID was reused with a different title');
          }
          project = existing;
          return state;
        }),
      );
      return project;
    },

    deleteProject: ({ id, epoch }) =>
      enqueue(() =>
        commit(epoch, (state) => {
          if (!state.projects.some((project) => project.id === id)) return state;
          return {
            ...withoutConversations(state, ({ projectId }) => projectId === id),
            projects: state.projects.filter((project) => project.id !== id),
            notes: state.notes.filter(({ projectId }) => projectId !== id),
          };
        }),
      ),

    saveNote: async ({ id, projectId, text, epoch }) => {
      const at = timestamp();
      const parsed = NoteSchema.safeParse({ id, projectId, text, createdAt: at, updatedAt: at });
      if (!parsed.success) throw fail('INVALID_INPUT', 'The note is not valid');
      const note = parsed.data;
      await enqueue(() =>
        commit(epoch, (state) => {
          if (!state.projects.some((project) => project.id === projectId)) {
            throw fail('INVALID_INPUT', 'Unknown project');
          }
          requireNoteConsent(state);
          const existing = state.notes.find((item) => item.id === id);
          if (!existing) return { ...state, notes: [...state.notes, note] };
          if (existing.projectId !== projectId) {
            throw fail('INVALID_INPUT', 'The note belongs to another project');
          }
          if (existing.text === note.text) return state;
          const changed = { ...note, createdAt: existing.createdAt };
          return {
            ...state,
            notes: state.notes.map((item) => (item === existing ? changed : item)),
          };
        }),
      );
    },

    deleteNote: ({ id, epoch }) =>
      enqueue(() =>
        commit(epoch, (state) =>
          state.notes.some((note) => note.id === id)
            ? { ...state, notes: state.notes.filter((note) => note.id !== id) }
            : state,
        ),
      ),

    deleteConversation: ({ id, epoch }) =>
      enqueue(() =>
        commit(epoch, (state) =>
          state.conversations.some((conversation) => conversation.id === id)
            ? withoutConversations(state, (conversation) => conversation.id === id)
            : state,
        ),
      ),

    setConsent: async ({ purpose, granted, consentVersion, displayedLocale, epoch }) => {
      const at = timestamp();
      const parsed = StoredConsentSchema.safeParse({
        purpose,
        consentVersion,
        displayedLocale,
        grantedAt: at,
        revokedAt: null,
      });
      if (!parsed.success) throw fail('INVALID_INPUT', 'The consent is not valid');
      await enqueue(() =>
        commit(epoch, (state) => {
          const active = state.consents.find(
            (consent) => consent.purpose === purpose && consent.revokedAt === null,
          );
          if (granted ? active?.consentVersion === consentVersion : !active) return state;
          const earlier = state.consents.map((consent) =>
            consent === active ? { ...consent, revokedAt: at } : consent,
          );
          if (granted) return { ...state, consents: [...earlier, parsed.data] };
          const notes = purpose === 'project_memory' ? [] : state.notes;
          return { ...state, consents: earlier, notes };
        }),
      );
    },

    subscribeState: (listener) => {
      listeners.add(listener);
      refresh();
      return () => listeners.delete(listener);
    },

    resetState: () =>
      enqueue(async () => {
        const fresh = emptyState();
        // The new epoch makes everything older invalid, so this one write is the whole reset.
        await store.update(() => fresh);
        tabs?.post();
        publish(fresh);
        return fresh;
      }),

    listSampleArtifacts: async () => sampleArtifacts,

    // Also finds previews, which the list leaves out because they belong to another file.
    downloadSampleArtifact: async (artifactId) => {
      const artifact = findSample(artifactId);
      const bytes = artifact && (await loadSampleBytes(artifactId));
      if (!artifact || !bytes) throw fail('INVALID_INPUT', 'Unknown sample file');
      return { artifact, bytes };
    },
  };
};
