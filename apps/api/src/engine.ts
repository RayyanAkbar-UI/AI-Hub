import {
  AiHubError,
  BROWSER_LIMITS,
  type DocumentPlan,
  type ErrorCode,
  type SimulatedCredits,
  type TaskRequest,
  type Usage,
} from '@ai-hub/contracts';
import { resolveResponseLanguage } from '@ai-hub/i18n';
import {
  createTaskRecord,
  estimateTask,
  mainAnswer,
  planTask,
  requireSuggested,
  runTask,
  selectModels,
  simulatedCharge,
  suggestFor,
  totalSeconds,
  type BrowserWorker,
  type TaskPlan,
} from '@ai-hub/orchestrator';
import {
  createMockProvider,
  createModelRegistry,
  type GivenText,
  type ModelProvider,
  type ModelSelection,
} from '@ai-hub/providers';
import type { ContextPiece } from '@ai-hub/storage';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { createBrowserWork } from './browsing.ts';
import { contextNeedOf, uploadsOf } from './context.ts';
import { createDocumentWork, DocumentError } from './documents.ts';
import { errorData } from './errors.ts';
import type { FailureReason } from './errors.ts';
import type { ExecutionUsage, RunExecutor } from './executor.ts';
import type { Log } from './log.ts';
import { createMediaWork } from './media.ts';

export interface EngineOptions {
  /** Another simulated provider, for tests. */
  readonly provider?: ModelProvider;
  /** One short step of simulated work. */
  readonly pauseMs?: number;
  readonly log?: Log;
  /** For browser tasks. Without it, or without a browser on this computer, they are refused. */
  readonly browser?: BrowserWorker;
}

/** Resolves early if the signal is aborted. */
const wait = (milliseconds: number, signal: AbortSignal): Promise<void> =>
  sleep(milliseconds, undefined, { signal }).catch(() => undefined);

const refuse = (code: ErrorCode, reason?: FailureReason): AiHubError =>
  new AiHubError(errorData(code, randomUUID(), reason));

/**
 * After these, nobody can say what a call used: it ended without its usage, or it sent something
 * that cannot be trusted. Any other call that did not complete used nothing, because a simulated
 * call has no provider outside and costs something only when it reports a usage. That is not true
 * for a real provider, which would have to confirm it first (docs/06).
 */
const HAS_UNKNOWN_USAGE: ReadonlySet<ErrorCode> = new Set([
  'UNKNOWN_USAGE',
  'PROVIDER_INVALID_RESPONSE',
]);

/** Rules that belong to neither the contract nor one model. */
const requireRunnable = (request: TaskRequest, { flow }: TaskPlan): void => {
  if (request.taskType === 'compare' && !request.additionalModelIds) throw refuse('INVALID_INPUT');
  if (flow && !request.toolPolicy.allowedCapabilities.includes(flow.capability)) {
    throw refuse('CAPABILITY_UNAVAILABLE');
  }
  // The server checks that they exist in the project. Without a project, they cannot.
  if (request.projectId === undefined && uploadsOf(request).length > 0) {
    throw refuse('INVALID_INPUT');
  }
};

/** The kind of file that the task creates. The contract allows only these for "create". */
const documentFormatOf = ({
  taskType,
  outputFormat = 'docx',
}: TaskRequest): DocumentPlan['format'] | undefined =>
  taskType === 'create' &&
  outputFormat !== 'image' &&
  outputFormat !== 'video' &&
  outputFormat !== 'audio'
    ? outputFormat
    : undefined;

/** Without the IDs, which a model does not need. */
const toGivenTexts = (context: readonly ContextPiece[]): GivenText[] =>
  context.flatMap(({ source, text, isPartial }) =>
    source === 'instruction' ? [] : [{ source, text, isPartial }],
  );

const reasonOf = ({ data: { details } }: AiHubError): FailureReason | undefined =>
  details.reason === 'store_full' || details.reason === 'browser_not_installed'
    ? details.reason
    : undefined;

const usageOf = (plan: TaskPlan, credits: SimulatedCredits): ExecutionUsage => {
  if (credits === 0) return { kind: 'none' };
  const usage: Usage = {
    providerRequestId: null,
    reportedAt: new Date().toISOString(),
    // Nothing is counted, so nothing is claimed.
    inputTokens: null,
    outputTokens: null,
    reasoningTokens: null,
    cachedInputTokens: null,
    toolCharge: plan.flow && simulatedCharge(plan.flow.credits),
    totalCharge: simulatedCharge(credits),
    priceVersion: plan.priceVersion,
    status: 'confirmed',
  };
  return { kind: 'confirmed', usage };
};

/** Carries out tasks with the engine and simulated models only. It opens no connection. */
export const createEngine = (options: EngineOptions = {}): RunExecutor => {
  const { pauseMs = 120 } = options;
  const pause = (signal: AbortSignal): Promise<void> => wait(pauseMs, signal);
  const provider =
    options.provider ??
    createMockProvider({
      pause,
      scenario: ({ demoSample }) =>
        demoSample === 'insufficient_credits' ? 'quota_exceeded' : 'normal',
    });
  // Without `modes`, the registry refuses everything but mock mode.
  const registry = createModelRegistry({
    sources: [{ name: 'AI Hub Mock', mode: 'mock', provider, hasFixedList: true }],
  });

  /** Most tasks name a model that the person chose, and then there is nothing to ask for. */
  const checkSuggestion = async (request: TaskRequest): Promise<void> => {
    if (request.routePreference === undefined) return;
    requireSuggested((await registry.read()).models, request);
  };

  const prepare = async (
    request: TaskRequest,
  ): Promise<{ readonly plan: TaskPlan; readonly selection: ModelSelection }> => {
    const selection = await selectModels(registry, request);
    const plan = planTask(request, selection.priceOf);
    requireRunnable(request, plan);
    // The demo simulates these tasks. The server carries them out or says that it cannot.
    if (request.taskType === 'agent' && !options.browser?.isAvailable()) {
      throw refuse('CAPABILITY_UNAVAILABLE', 'browser_not_installed');
    }
    return { plan, selection };
  };

  return {
    listModels: async () => {
      const { models, sources } = await registry.read();
      return { models: [...models], sources: [...sources] };
    },

    suggestModel: async (input) => suggestFor((await registry.read()).models, input),
    requireSuggested: checkSuggestion,

    quote: async (request) => {
      await checkSuggestion(request);
      const { plan, selection } = await prepare(request);
      // The server gives the estimate its own ID, epoch and time.
      const context = { estimateId: '', epoch: '', expiresAt: '' };
      const estimate = estimateTask(request, context, selection.priceOf);
      const { priceVersion, limits, breakdown, featureFlags, warnings } = estimate;
      return {
        priceVersion,
        // Every action of the plan and the answer.
        limits:
          request.taskType === 'agent' ? { ...limits, maxSteps: BROWSER_LIMITS.steps + 1 } : limits,
        breakdown,
        featureFlags,
        warnings,
        worstCase: plan.credits,
        totalSeconds: totalSeconds(plan, request.mode, pauseMs),
      };
    },

    run: async function* (input) {
      const { runId, request, signal, decision } = input;
      let prepared: Awaited<ReturnType<typeof prepare>>;
      try {
        prepared = await prepare(request);
      } catch (error) {
        // No model was called yet.
        if (!(error instanceof AiHubError)) throw error;
        const reason = reasonOf(error);
        return {
          status: 'failed',
          code: error.data.code,
          ...(reason && { reason }),
          usage: { kind: 'none' },
        };
      }
      const { plan, selection } = prepared;
      const answerIds = plan.answers.map(() => randomUUID());
      const record = createTaskRecord(plan, answerIds, () => '');
      const locale = resolveResponseLanguage(request.prompt, request.language);
      const format = documentFormatOf(request);
      let isUnknown = false;
      const makesFile = format !== undefined || request.taskType === 'studio';
      const file = { isStored: false };
      /** The answers that were delivered. Each one has its agreed price. */
      const usage = (): ExecutionUsage => {
        if (isUnknown) return { kind: 'unknown' };
        // A task that creates files costs nothing without them (ADR-018, ADR-025). That is only certain for
        // a simulated call. A real provider wants its money for the answer all the same.
        if (makesFile && !file.isStored)
          return { kind: request.mode === 'mock' ? 'none' : 'unknown' };
        return usageOf(plan, record.credits());
      };
      const document =
        format &&
        createDocumentWork({
          runId,
          format,
          locale,
          mode: request.mode,
          signal,
          checkRoom: input.checkRoom,
          storeFile: async (created) => {
            const artifact = await input.storeFile(created);
            file.isStored = true;
            return artifact;
          },
          log: options.log,
        });
      const media =
        request.taskType === 'studio'
          ? createMediaWork({
              runId,
              request,
              locale,
              signal,
              checkRoom: input.checkRoom,
              storeFiles: async (created) => {
                const artifacts = await input.storeFiles(created);
                file.isStored = true;
                return artifacts;
              },
              log: options.log,
            })
          : undefined;

      const browser =
        request.taskType === 'agent' && options.browser
          ? createBrowserWork({ ...input, locale, worker: options.browser, log: options.log })
          : undefined;

      try {
        // Before the model is called, which would be in vain.
        if (makesFile) await input.checkRoom();
        const events = runTask({
          ...selection,
          request,
          runId,
          answerIds,
          locale,
          file: null,
          document,
          browser,
          pausing: input.pausing,
          media,
          given: contextNeedOf(request)?.project && toGivenTexts(input.context),
          instruction: input.context.find(({ role }) => role === 'instruction')?.text,
          signal,
          now: () => new Date(),
          newId: randomUUID,
          pause,
          wait,
          decision,
        });
        for await (const event of events) {
          record.apply(event);
          const { kind } = event;
          if (kind === 'answer.failed' && HAS_UNKNOWN_USAGE.has(event.payload.error.code)) {
            isUnknown = true;
          }
          if (
            kind === 'run.started' ||
            kind === 'run.completed' ||
            kind === 'run.failed' ||
            kind === 'run.cancelled' ||
            kind === 'run.paused' ||
            kind === 'run.resumed' ||
            kind === 'usage.reported'
          ) {
            throw new TypeError('The engine sent an event that belongs to the server');
          }
          yield event;
        }
      } catch (error) {
        if (!(error instanceof AiHubError)) throw error;
        const { code } = error.data;
        isUnknown ||= HAS_UNKNOWN_USAGE.has(code) && !(error instanceof DocumentError);
        const reason = reasonOf(error);
        if (!signal.aborted) {
          return { status: 'failed', code, ...(reason && { reason }), usage: usage() };
        }
      }
      // A file that is stored belongs to the person, so a stop comes too late for the task.
      if (signal.aborted && !file.isStored) return { status: 'cancelled', usage: usage() };
      record.finish('completed');
      const messageId = mainAnswer(plan, record.answers())?.id ?? null;
      return { status: 'completed', messageId, usage: usage() };
    },
  };
};
