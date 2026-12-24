import {
  AiHubError,
  type ErrorCode,
  type Estimate,
  type ModelList,
  type RunEvent,
  type SimulatedCredits,
  type TaskRequest,
  type Usage,
  type Uuid,
} from '@ai-hub/contracts';

/** What a run did between its start and its end. The server adds both, and the numbers. */
export type EventBody = {
  [K in RunEvent['kind']]: Pick<Extract<RunEvent, { kind: K }>, 'kind' | 'payload'>;
}[Exclude<RunEvent['kind'], `run.${string}` | 'usage.reported'>];

export type ExecutionUsage =
  | { readonly kind: 'confirmed'; readonly usage: Usage }
  /** It is certain that nothing was used. */
  | { readonly kind: 'none' }
  | { readonly kind: 'unknown' };

export type ExecutionResult =
  | {
      readonly status: 'completed';
      readonly messageId: Uuid | null;
      readonly usage: ExecutionUsage;
    }
  | { readonly status: 'failed'; readonly code: ErrorCode; readonly usage: ExecutionUsage }
  /** Only after the signal was aborted. */
  | { readonly status: 'cancelled'; readonly usage: ExecutionUsage };

export interface Quote extends Pick<
  Estimate,
  'priceVersion' | 'limits' | 'breakdown' | 'featureFlags' | 'warnings'
> {
  readonly worstCase: SimulatedCredits;
}

/**
 * Carries out runs. The server knows no model and no provider, only this interface. An error that
 * is thrown means that nobody knows what was used.
 */
export interface RunExecutor {
  readonly listModels: () => Promise<ModelList>;
  /** Throws AiHubError if the task cannot be carried out or its cost has no upper limit. */
  readonly quote: (request: TaskRequest) => Promise<Quote>;
  /**
   * The server ends the generator early after an error, an invalid event or a stop, so it has to
   * release what it uses in `finally`. The server waits for that only for a short time.
   */
  readonly run: (input: {
    readonly runId: Uuid;
    readonly request: TaskRequest;
    readonly signal: AbortSignal;
  }) => AsyncGenerator<EventBody, ExecutionResult>;
}

/** Used until the orchestrator is connected. It offers no model and refuses every task. */
export const unavailableExecutor: RunExecutor = {
  listModels: async () => ({ models: [], sources: [] }),
  quote: async () => {
    throw new AiHubError({
      code: 'CAPABILITY_UNAVAILABLE',
      humanMessage: 'No model is connected to this server yet',
      requestId: crypto.randomUUID(),
      retryable: false,
      details: {},
    });
  },
  // eslint-disable-next-line require-yield -- nothing happens before it fails
  run: async function* () {
    return { status: 'failed', code: 'CAPABILITY_UNAVAILABLE', usage: { kind: 'none' } };
  },
};
