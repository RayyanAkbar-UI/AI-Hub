import {
  AiHubError,
  type CouncilStage,
  type ErrorCode,
  type Locale,
  type ProviderAdapter,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';

/** What the engine knows about a call and the request does not say. */
export interface ModelCall {
  readonly locale: Locale;
  readonly stage: CouncilStage | null;
  readonly outcome?: 'approved' | 'denied' | 'expired' | undefined;
  readonly critiqueFailed?: boolean | undefined;
}

/**
 * A `ProviderAdapter` that may use the hints of the engine. Every plain adapter is one too,
 * because it can ignore them.
 */
export interface ModelProvider extends ProviderAdapter {
  stream(request: TaskRequest, signal: AbortSignal, call?: ModelCall): AsyncIterable<RunEvent>;
}

export type Fail = (
  code: ErrorCode,
  humanMessage: string,
  retryable?: boolean,
  details?: AiHubError['data']['details'],
) => AiHubError;

export const createFail =
  (newId: () => Uuid): Fail =>
  (code, humanMessage, retryable = false, details = {}) =>
    new AiHubError({ code, humanMessage, requestId: newId(), retryable, details });

type Body<K extends RunEvent['kind']> = Extract<RunEvent, { kind: K }>['payload'];

/** Numbers the events of one call. */
export const createEvents = (runId: Uuid, now: () => Date) => {
  let seq = 0;
  return <K extends RunEvent['kind']>(kind: K, payload: Body<K>): RunEvent =>
    ({ runId, seq: ++seq, timestamp: now().toISOString(), kind, payload }) as RunEvent;
};
