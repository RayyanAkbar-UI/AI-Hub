import {
  AiHubError,
  simulatedCredits,
  type CouncilStage,
  type ErrorCode,
  type Locale,
  type ProviderAdapter,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { findScript, MOCK_PRICE_VERSION, mockModels, type ApprovalOutcome } from '@ai-hub/fixtures';
import { chunkText, DEFAULT_SEED } from './chunks.ts';

/** What one simulated answer costs. */
export const MOCK_ANSWER_CREDITS = simulatedCredits(5);

/** What one simulated model does when it is called. Everything but `normal` is a test case. */
export const MOCK_SCENARIOS = [
  'normal',
  'slow',
  'quota_exceeded',
  'model_unavailable',
  'rate_limited',
  /** Fails after the first text. */
  'provider_error',
  /** Goes silent after the first text. The caller has to give up. */
  'timeout',
  /** Sends something after the first text that is not an event. */
  'malformed_event',
] as const;
export type MockScenario = (typeof MOCK_SCENARIOS)[number];

/** What the caller knows about its call. A provider would find most of it in the messages. */
export interface MockCall {
  readonly runId: Uuid;
  readonly messageId: Uuid;
  readonly locale: Locale;
  readonly stage: CouncilStage | null;
  readonly outcome?: ApprovalOutcome | undefined;
  readonly critiqueFailed?: boolean | undefined;
}

export interface MockProviderOptions {
  readonly now?: (() => Date) | undefined;
  readonly newId?: (() => Uuid) | undefined;
  /** Pause before each piece of text. Resolves early if the signal is aborted. */
  readonly pause: (signal: AbortSignal) => Promise<void>;
  /** Decides where the text is cut. The same seed gives the same events. */
  readonly seed?: number | undefined;
  readonly scenario?:
    ((request: TaskRequest, stage: CouncilStage | null) => MockScenario) | undefined;
}

export interface MockProvider extends ProviderAdapter {
  stream(request: TaskRequest, signal: AbortSignal, call?: MockCall): AsyncIterable<RunEvent>;
}

const REFUSALS: Partial<Record<MockScenario, readonly [ErrorCode, string, retryable: boolean]>> = {
  quota_exceeded: ['QUOTA_EXCEEDED', 'Simulated: not enough credits', false],
  model_unavailable: ['CAPABILITY_UNAVAILABLE', 'Simulated: the model is not available', false],
  rate_limited: ['RATE_LIMITED', 'Simulated: too many requests', true],
};
const SLOW_PAUSES = 8;

type Body<K extends RunEvent['kind']> = Extract<RunEvent, { kind: K }>['payload'];

/**
 * Returns prepared text for one model call. It opens no connection, and nothing in this
 * package can reach a provider. Several answers, files and approvals are the orchestrator's work.
 */
export const createMockProvider = (options: MockProviderOptions): MockProvider => {
  const { pause, seed = DEFAULT_SEED } = options;
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => crypto.randomUUID());

  const fail = (code: ErrorCode, humanMessage: string, retryable = false): AiHubError =>
    new AiHubError({ code, humanMessage, requestId: newId(), retryable, details: {} });
  const unsupported = async (): Promise<never> => {
    throw fail('CAPABILITY_UNAVAILABLE', 'The mock provider only streams');
  };

  async function* stream(
    request: TaskRequest,
    signal: AbortSignal,
    given?: MockCall,
  ): AsyncGenerator<RunEvent> {
    const { uiLocale, responseLanguage } = request.language;
    const call: MockCall = given ?? {
      runId: newId(),
      messageId: newId(),
      locale: responseLanguage === 'auto' ? uiLocale : responseLanguage,
      stage: null,
    };
    let seq = 0;
    const event = <K extends RunEvent['kind']>(kind: K, payload: Body<K>): RunEvent =>
      ({
        runId: call.runId,
        seq: ++seq,
        timestamp: now().toISOString(),
        kind,
        payload,
      }) as RunEvent;
    const failed = (error: AiHubError): RunEvent => event('run.failed', { error: error.data });

    const scenario = options.scenario?.(request, call.stage) ?? 'normal';
    yield event('run.started', { modelId: request.modelId, mode: 'mock' });
    const refusal = REFUSALS[scenario];
    if (refusal) {
      yield failed(fail(...refusal));
      return;
    }

    const script = findScript({
      ...call,
      taskType: request.taskType,
      sample: request.demoSample,
      outputFormat: request.outputFormat,
      modelId: request.modelId,
    });
    for (const part of script) {
      if (typeof part !== 'string') {
        yield event('citation.added', part);
        continue;
      }
      for (const text of chunkText(part, seed)) {
        for (let count = scenario === 'slow' ? SLOW_PAUSES : 1; count > 0; count -= 1) {
          await pause(signal);
          if (signal.aborted) return;
        }
        yield event('text.delta', { messageId: call.messageId, text });
        if (scenario === 'provider_error') {
          yield failed(fail('CAPABILITY_UNAVAILABLE', 'Simulated: the provider failed', true));
          return;
        }
        if (scenario === 'timeout') {
          await new Promise<void>((resolve) => {
            if (signal.aborted) resolve();
            signal.addEventListener('abort', () => resolve(), { once: true });
          });
          return;
        }
        if (scenario === 'malformed_event') {
          yield {
            ...event('text.delta', { messageId: call.messageId, text }),
            payload: {},
          } as never;
          return;
        }
      }
    }
    yield event('usage.reported', {
      usage: {
        providerRequestId: null,
        reportedAt: now().toISOString(),
        // Nothing is counted, so nothing is claimed.
        inputTokens: null,
        outputTokens: null,
        reasoningTokens: null,
        cachedInputTokens: null,
        toolCharge: null,
        totalCharge: { kind: 'simulated', simulatedCredits: MOCK_ANSWER_CREDITS },
        priceVersion: MOCK_PRICE_VERSION,
        status: 'confirmed',
      },
    });
    yield event('run.completed', { messageId: call.messageId });
  }

  return {
    listModels: async () => mockModels,
    stream,
    // An estimate covers all answers of a task and belongs to an epoch. See the orchestrator.
    estimate: unsupported,
    startJob: unsupported,
    pollJob: unsupported,
    cancelJob: unsupported,
    getUsage: unsupported,
  };
};
