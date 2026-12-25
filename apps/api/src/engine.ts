import {
  AiHubError,
  type ErrorCode,
  type SimulatedCredits,
  type TaskRequest,
  type Usage,
} from '@ai-hub/contracts';
import { sampleFileFor } from '@ai-hub/fixtures';
import { resolveResponseLanguage } from '@ai-hub/i18n';
import {
  createTaskRecord,
  estimateTask,
  planTask,
  runTask,
  selectModels,
  simulatedCharge,
  totalSeconds,
  type TaskPlan,
} from '@ai-hub/orchestrator';
import {
  createMockProvider,
  createModelRegistry,
  type ModelProvider,
  type ModelSelection,
} from '@ai-hub/providers';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { uploadsOf } from './context.ts';
import { errorData } from './errors.ts';
import type { ExecutionUsage, RunExecutor } from './executor.ts';

export interface EngineOptions {
  /** Another simulated provider, for tests. */
  readonly provider?: ModelProvider;
  /** One short step of simulated work. */
  readonly pauseMs?: number;
}

/** Resolves early if the signal is aborted. */
const wait = (milliseconds: number, signal: AbortSignal): Promise<void> =>
  sleep(milliseconds, undefined, { signal }).catch(() => undefined);

const refuse = (code: ErrorCode): AiHubError => new AiHubError(errorData(code, randomUUID()));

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

const fileFor = ({ taskType, outputFormat, prompt, language }: TaskRequest) => {
  const normal = taskType === 'create' ? 'docx' : taskType === 'studio' ? 'image' : undefined;
  const format = outputFormat ?? normal;
  return format ? sampleFileFor(format, resolveResponseLanguage(prompt, language)) : null;
};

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

  const prepare = async (
    request: TaskRequest,
  ): Promise<{ readonly plan: TaskPlan; readonly selection: ModelSelection }> => {
    const selection = await selectModels(registry, request);
    const plan = planTask(request, selection.priceOf);
    requireRunnable(request, plan);
    return { plan, selection };
  };

  return {
    listModels: async () => {
      const { models, sources } = await registry.read();
      return { models: [...models], sources: [...sources] };
    },

    quote: async (request) => {
      const { plan, selection } = await prepare(request);
      // The server gives the estimate its own ID, epoch and time.
      const context = { estimateId: '', epoch: '', expiresAt: '' };
      const estimate = estimateTask(request, context, selection.priceOf);
      const { priceVersion, limits, breakdown, featureFlags, warnings } = estimate;
      return {
        priceVersion,
        limits,
        breakdown,
        featureFlags,
        warnings,
        worstCase: plan.credits,
        totalSeconds: totalSeconds(plan, request.mode, pauseMs),
      };
    },

    // P3-03 hands `context` to the model and connects `storeFile` to the renderer.
    run: async function* ({ runId, request, signal, decision }) {
      let prepared: Awaited<ReturnType<typeof prepare>>;
      try {
        prepared = await prepare(request);
      } catch (error) {
        // No model was called yet.
        if (!(error instanceof AiHubError)) throw error;
        return { status: 'failed', code: error.data.code, usage: { kind: 'none' } };
      }
      const { plan, selection } = prepared;
      const answerIds = plan.answers.map(() => randomUUID());
      const record = createTaskRecord(plan, answerIds, () => '');
      let isUnknown = false;
      /** The answers that were delivered. Each one has its agreed price. */
      const usage = (): ExecutionUsage =>
        isUnknown ? { kind: 'unknown' } : usageOf(plan, record.credits());

      try {
        const events = runTask({
          ...selection,
          request,
          runId,
          answerIds,
          locale: resolveResponseLanguage(request.prompt, request.language),
          file: fileFor(request),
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
            kind === 'usage.reported'
          ) {
            throw new TypeError('The engine sent an event that belongs to the server');
          }
          yield event;
        }
      } catch (error) {
        if (!(error instanceof AiHubError)) throw error;
        const { code } = error.data;
        isUnknown ||= HAS_UNKNOWN_USAGE.has(code);
        if (!signal.aborted) return { status: 'failed', code, usage: usage() };
      }
      if (signal.aborted) return { status: 'cancelled', usage: usage() };
      record.finish('completed');
      const answers = record.answers();
      // A comparison has no main answer, and neither has a council without a synthesis.
      const main =
        answers.length === 1 && plan.answers.length === 1
          ? answers[0]
          : answers.find(({ stage, ending }) => stage === 'synthesis' && !ending);
      return { status: 'completed', messageId: main?.id ?? null, usage: usage() };
    },
  };
};
