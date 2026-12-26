import {
  type AiHubError,
  type AnswerStage,
  type ErrorCode,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import {
  contextSummary,
  instructionSummary,
  findScript,
  mockModels,
  sampleActionsFor,
  sampleClaimsOf,
  sampleQueriesFor,
  samplePlanFor,
  siteClaimsOf,
} from '@ai-hub/fixtures';
import { chunkText, DEFAULT_SEED } from './chunks.ts';
import { mockPriceOf } from './prices.ts';
import { createEvents, createFail, type ModelCall, type ModelProvider } from './provider.ts';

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

export interface MockProviderOptions {
  readonly now?: (() => Date) | undefined;
  readonly newId?: (() => Uuid) | undefined;
  /** Pause before each piece of text. Resolves early if the signal is aborted. */
  readonly pause: (signal: AbortSignal) => Promise<void>;
  /** Decides where the text is cut. The same seed gives the same events. */
  readonly seed?: number | undefined;
  readonly scenario?:
    ((request: TaskRequest, stage: AnswerStage | null) => MockScenario) | undefined;
}

export type MockProvider = ModelProvider;

const REFUSALS: Partial<Record<MockScenario, readonly [ErrorCode, string, retryable: boolean]>> = {
  quota_exceeded: ['QUOTA_EXCEEDED', 'Simulated: not enough credits', false],
  model_unavailable: ['CAPABILITY_UNAVAILABLE', 'Simulated: the model is not available', false],
  rate_limited: ['RATE_LIMITED', 'Simulated: too many requests', true],
};
const SLOW_PAUSES = 8;

/**
 * The simulated model only counts what it was given. Nothing in it can change what it does. In a
 * research task, the engine says this, because the model writes no text for the person.
 */
export const aboutGiven = ({
  given,
  instruction,
  locale,
}: Pick<ModelCall, 'given' | 'instruction' | 'locale'>): readonly string[] => {
  const count = (kind: 'note' | 'file') => given?.filter(({ source }) => source === kind).length;
  return [
    ...(instruction === undefined ? [] : [`\n\n${instructionSummary(locale)}`]),
    ...(given
      ? [`\n\n${contextSummary({ notes: count('note') ?? 0, files: count('file') ?? 0 }, locale)}`]
      : []),
  ];
};

/** Prepared claims for the pages it knows. It does not read the text of any page. */
const proposalOf = ({ sources = [] }: ModelCall): string =>
  JSON.stringify({
    claims: sources.flatMap(({ url }) =>
      [...sampleClaimsOf(url), ...siteClaimsOf(url)].map((claim) => ({ ...claim, url })),
    ),
  });

/**
 * Returns prepared text for one model call. It opens no connection, and nothing in this
 * package can reach a provider. Several answers, files and approvals are the orchestrator's work.
 */
export const createMockProvider = (options: MockProviderOptions): MockProvider => {
  const { pause, seed = DEFAULT_SEED } = options;
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => crypto.randomUUID());

  const fail = createFail(newId);
  const unsupported = async (): Promise<never> => {
    throw fail('CAPABILITY_UNAVAILABLE', 'The mock provider only streams');
  };

  async function* stream(
    request: TaskRequest,
    signal: AbortSignal,
    given?: ModelCall,
  ): AsyncGenerator<RunEvent> {
    const { uiLocale, responseLanguage } = request.language;
    const call: ModelCall = given ?? {
      locale: responseLanguage === 'auto' ? uiLocale : responseLanguage,
      stage: null,
    };
    const messageId = newId();
    const event = createEvents(newId(), now);
    const failed = (error: AiHubError): RunEvent => event('run.failed', { error: error.data });

    const scenario = options.scenario?.(request, call.stage) ?? 'normal';
    yield event('run.started', { modelId: request.modelId, mode: 'mock' });
    const refusal = REFUSALS[scenario];
    if (refusal) {
      yield failed(fail(...refusal));
      return;
    }

    const price = mockPriceOf(request.modelId);
    if (!price) {
      yield failed(fail('CAPABILITY_UNAVAILABLE', 'There is no such simulated model'));
      return;
    }

    const { taskType } = request;
    const isProposal = taskType === 'research' || call.sources !== undefined;
    const script = isProposal
      ? [proposalOf(call)]
      : [
          findScript({
            ...call,
            taskType,
            sample: request.demoSample,
            outputFormat: request.outputFormat,
            media: request.media,
            modelId: request.modelId,
          }),
          ...aboutGiven(call),
        ];
    for (const part of script) {
      // Nobody watches a proposal being written, so it comes in one piece.
      for (const text of isProposal ? [part] : chunkText(part, seed)) {
        for (let count = scenario === 'slow' ? SLOW_PAUSES : 1; count > 0; count -= 1) {
          await pause(signal);
          if (signal.aborted) return;
        }
        yield event('text.delta', { messageId, text });
        if (scenario === 'provider_error') {
          yield failed(fail('PROVIDER_FAILED', 'Simulated: the provider failed', true));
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
            ...event('text.delta', { messageId, text }),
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
        totalCharge: price.charge,
        priceVersion: price.priceVersion,
        status: 'confirmed',
      },
    });
    yield event('run.completed', { messageId });
  }

  return {
    listModels: async () => mockModels,
    stream,
    // The same prepared content for every request. The texts of the project do not reach it.
    describeDocument: async (request, format, signal, { locale, stage }) => {
      const refusal = REFUSALS[options.scenario?.(request, stage) ?? 'normal'];
      if (refusal) throw fail(...refusal);
      await pause(signal);
      return JSON.stringify(samplePlanFor(format, locale));
    },
    // It searches for the words of the person, as they are, or for the prepared ones of a sample.
    planResearch: async (request, signal, { stage, locale }) => {
      const refusal = REFUSALS[options.scenario?.(request, stage) ?? 'normal'];
      if (refusal) throw fail(...refusal);
      await pause(signal);
      const prepared = sampleQueriesFor(request.demoSample, locale);
      return JSON.stringify({ queries: prepared ?? [request.prompt] });
    },
    // The same prepared steps for every request.
    planBrowser: async (request, signal, { stage, locale }) => {
      const refusal = REFUSALS[options.scenario?.(request, stage) ?? 'normal'];
      if (refusal) throw fail(...refusal);
      await pause(signal);
      return JSON.stringify({ actions: sampleActionsFor(locale) });
    },
    // An estimate covers all answers of a task and belongs to an epoch. See the orchestrator.
    estimate: unsupported,
    startJob: unsupported,
    pollJob: unsupported,
    cancelJob: unsupported,
    getUsage: unsupported,
  };
};
