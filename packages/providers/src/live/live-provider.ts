import {
  AiHubError,
  type ErrorCode,
  type ModelDescriptor,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { createEvents, createFail, type ModelCall, type ModelProvider } from '../provider.ts';
import {
  completePrice,
  highestCost,
  realCost,
  type CompletePrice,
  type TokenUsage,
} from './cost.ts';
import { createPrompt, type Prompt } from './prompt.ts';
import type { ExchangeRate, LiveProvider, PriceRecord } from './price-record.ts';
import { readEvents, UnreadableStream, type StreamData } from './sse.ts';
import type { LiveRequest, LiveTransport } from './transport.ts';

/*
 * What all adapters share. They turn a task into one request and a stream into events, and contain no
 * way to send anything. Nothing in the product creates one, and the registry has no live mode.
 */

/** How a call has ended, as far as the provider said so. */
export interface CallEnd {
  readonly finish: 'complete' | 'output_limit' | 'refused' | 'failed';
  readonly providerRequestId: string | null;
  /** `null` if it is missing or cannot be trusted. */
  readonly usage: TokenUsage | null;
}

/** Reads one answer. Throws `UnreadableStream` for everything that the provider does not describe. */
export interface AnswerReader {
  /** Returns new text of the answer, if the event has some. */
  accept(event: StreamData): string;
  /** Set once the provider has ended the answer. */
  readonly end: CallEnd | null;
}

export interface Protocol {
  readonly provider: LiveProvider;
  readonly name: string;
  createRequest(prompt: Prompt, modelId: string, maxOutputTokens: number): LiveRequest;
  createReader(modelId: string): AnswerReader;
}

export interface LiveLimits {
  readonly silenceMs: number;
  readonly answerMs: number;
  /** How long to wait for the end of the connection after the end of the answer. */
  readonly closeMs: number;
  readonly answerBytes: number;
  readonly eventBytes: number;
}

export const LIVE_LIMITS: LiveLimits = {
  silenceMs: 120_000,
  answerMs: 10 * 60_000,
  closeMs: 2_000,
  answerBytes: 16 * 1024 * 1024,
  // The last event of a provider can repeat the whole answer.
  eventBytes: 8 * 1024 * 1024,
};

export interface LiveProviderOptions {
  /** There is no default one. */
  readonly transport: LiveTransport;
  /** Checked again for each call. A model without a complete and current price cannot be called. */
  readonly records: readonly PriceRecord[];
  /** Asked again for each call, because a rate is old after a few days. */
  readonly exchangeRate: () => ExchangeRate | null;
  readonly purchaseUsd: string | null;
  readonly limits?: Partial<LiveLimits>;
  readonly now?: () => Date;
  readonly newId?: () => Uuid;
}

/** What a provider adds around the parts, generously. A real test has to confirm it. */
const FRAME_TOKENS = 1_000;

const STATUS_CAUSES: Readonly<Record<number, ErrorCode>> = {
  400: 'INVALID_INPUT',
  401: 'CAPABILITY_UNAVAILABLE',
  402: 'QUOTA_EXCEEDED',
  403: 'CAPABILITY_UNAVAILABLE',
  404: 'CAPABILITY_UNAVAILABLE',
  413: 'INVALID_INPUT',
  429: 'RATE_LIMITED',
  504: 'PROVIDER_TIMEOUT',
  529: 'RATE_LIMITED',
};

class Late extends Error {}

/** A failure after the request has left. Only this file makes one, so its parts can be trusted. */
class CallFailure extends Error {
  readonly reason: string;
  /** If the provider reported what the call used. It helps the administrator who books it. */
  readonly amountMicroIdr: number | null;
  constructor(reason: string, amountMicroIdr: number | null = null) {
    super(reason);
    this.reason = reason;
    this.amountMicroIdr = amountMicroIdr;
  }
}

/** What was calculated before the call. Its report is measured by exactly this. */
interface PreparedCall {
  readonly price: CompletePrice;
  readonly sent: LiveRequest;
  readonly maxInputTokens: number;
  readonly maxOutputTokens: number;
  readonly highestMicroIdr: number;
}

export const createLiveProvider = (
  protocol: Protocol,
  options: LiveProviderOptions,
): ModelProvider => {
  const limits: LiveLimits = { ...LIVE_LIMITS, ...options.limits };
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => crypto.randomUUID());
  /** Holds from now until the call has ended at the latest. */
  const findPrice = (modelId: string) => {
    const result = completePrice(options.records, protocol.provider, modelId, {
      at: now(),
      callMs: limits.answerMs,
      exchangeRate: options.exchangeRate(),
      purchaseUsd: options.purchaseUsd,
    });
    return result.state === 'complete' ? result.price : null;
  };
  const fail = createFail(newId);
  const refuse = (code: ErrorCode, why: string) => fail(code, why);
  const unsupported = async (): Promise<never> => {
    throw refuse('CAPABILITY_UNAVAILABLE', 'The adapter only lists models and streams');
  };

  /**
   * After a request has left, a failure never means that it was free. So nobody repeats the call, and
   * the credits stay held. Whatever was thrown, also an error of AI Hub itself, only its kind gets out:
   * a transport could have put anything into it.
   */
  const unknownUsage = (error: unknown, isStopped: boolean): AiHubError => {
    const isOwn = error instanceof CallFailure;
    const cause = isOwn
      ? error.reason
      : isStopped
        ? 'stopped'
        : error instanceof Late
          ? 'PROVIDER_TIMEOUT'
          : error instanceof UnreadableStream
            ? 'PROVIDER_INVALID_RESPONSE'
            : 'PROVIDER_FAILED';
    return fail('UNKNOWN_USAGE', `${protocol.name} may have billed a call that failed`, false, {
      cause,
      ...(isOwn && error.amountMicroIdr !== null && { amountMicroIdr: error.amountMicroIdr }),
    });
  };

  /** Refuses what the model would otherwise miss without anyone noticing. */
  const requireSupported = (request: TaskRequest, call: ModelCall | undefined): void => {
    if (request.mode !== 'live') throw refuse('MODE_DISABLED', 'The adapter needs live mode');
    const isAnswer = ['ask', 'compare', 'council'].includes(request.taskType);
    if (!isAnswer && !(request.taskType === 'research' && call?.sources)) {
      throw refuse('CAPABILITY_UNAVAILABLE', 'The adapter only answers questions');
    }
    if (request.toolPolicy.allowedCapabilities.some((name) => name !== 'text') && isAnswer) {
      throw refuse('CAPABILITY_UNAVAILABLE', 'The adapter offers no tools');
    }
    const needsContext = request.attachmentIds.length > 0 || request.memoryScope === 'project';
    if (request.memoryScope === 'conversation' || (needsContext && !call?.given)) {
      throw refuse('CAPABILITY_UNAVAILABLE', 'The adapter did not get everything it needs');
    }
    if (call?.makesFile || call?.outcome || request.media) {
      throw refuse('CAPABILITY_UNAVAILABLE', 'The adapter cannot do this kind of task');
    }
  };

  const prepare = (request: TaskRequest, call: ModelCall | undefined): PreparedCall => {
    requireSupported(request, call);
    const price = findPrice(request.modelId);
    if (!price) throw refuse('CAPABILITY_UNAVAILABLE', 'The model has no complete price');
    const { modelId, maxOutputTokens, maxCharge } = request;
    const sent = protocol.createRequest(createPrompt(request, call), modelId, maxOutputTokens);
    // A token has at least one byte, so the bytes of the whole request are an upper bound.
    const bytes = new TextEncoder().encode(JSON.stringify(sent.body)).length;
    const maxInputTokens = bytes + FRAME_TOKENS;
    const highest = highestCost(price, { maxInputTokens, maxOutputTokens });
    if (highest.state === 'refused') {
      throw refuse('INVALID_INPUT', `There is no highest cost for this call: ${highest.reason}`);
    }
    if (maxCharge.kind !== 'real' || highest.amountMicroIdr > maxCharge.amountMicroIdr) {
      throw refuse('QUOTA_EXCEEDED', 'The call could cost more than was agreed');
    }
    const highestMicroIdr = highest.amountMicroIdr;
    return { price, sent, maxInputTokens, maxOutputTokens, highestMicroIdr };
  };

  /** Ends at the latest when a time is over, even if the transport ignores its signal. */
  const createClock = (signal: AbortSignal) => {
    const stop = new AbortController();
    const total = setTimeout(() => stop.abort(new Late()), limits.answerMs);
    const onStop = () => stop.abort(signal.reason);
    signal.addEventListener('abort', onStop, { once: true });
    if (signal.aborted) onStop();
    return {
      signal: stop.signal,
      within: async <T>(step: Promise<T>, milliseconds: number): Promise<T> => {
        // Nobody may be waiting for it any more when it fails.
        step.catch(() => undefined);
        let silence: ReturnType<typeof setTimeout> | undefined;
        let onAbort: (() => void) | undefined;
        try {
          return await Promise.race([
            step,
            new Promise<never>((_resolve, reject) => {
              onAbort = () => reject(stop.signal.reason as Error);
              stop.signal.addEventListener('abort', onAbort, { once: true });
              if (stop.signal.aborted) onAbort();
              silence = setTimeout(() => reject(new Late()), milliseconds);
            }),
          ]);
        } finally {
          clearTimeout(silence);
          if (onAbort) stop.signal.removeEventListener('abort', onAbort);
        }
      },
      close: () => {
        clearTimeout(total);
        signal.removeEventListener('abort', onStop);
        stop.abort(new Late());
      },
    };
  };

  async function* readAnswer(
    sent: LiveRequest,
    signal: AbortSignal,
  ): AsyncGenerator<string, CallEnd> {
    const clock = createClock(signal);
    let events: AsyncGenerator<StreamData, void> | undefined;
    try {
      const response = await clock.within(options.transport(sent, clock.signal), limits.silenceMs);
      if (response.status !== 200) {
        // Its text could repeat the question, so it is never read.
        throw new CallFailure(STATUS_CAUSES[response.status] ?? 'PROVIDER_FAILED');
      }
      const reader = protocol.createReader(String(sent.body['model']));
      events = readEvents(response.body, {
        totalBytes: limits.answerBytes,
        eventBytes: limits.eventBytes,
      });
      for (;;) {
        const end = reader.end;
        let next: IteratorResult<StreamData, void>;
        try {
          next = await clock.within(events.next(), end ? limits.closeMs : limits.silenceMs);
        } catch (error) {
          // The answer is complete. The provider only keeps the connection open.
          if (end && error instanceof Late && !clock.signal.aborted) return end;
          throw error;
        }
        if (next.done) {
          if (end) return end;
          throw new UnreadableStream('The stream has no end');
        }
        // A second end or usage would contradict the first one.
        if (end) throw new UnreadableStream('The stream goes on after its end');
        const text = reader.accept(next.value);
        if (text !== '') yield text;
      }
    } finally {
      clock.close();
      // A transport that never settles must not hold the task.
      events?.return().catch(() => undefined);
    }
  }

  async function* stream(
    request: TaskRequest,
    signal: AbortSignal,
    call?: ModelCall,
  ): AsyncGenerator<RunEvent> {
    const event = createEvents(newId(), now);
    const messageId = newId();
    const isStopped = () => signal.aborted;
    if (isStopped()) return;
    yield event('run.started', { modelId: request.modelId, mode: 'live' });
    let prepared: PreparedCall;
    try {
      prepared = prepare(request, call);
    } catch (error) {
      // Nothing has left yet, so there is nothing to bill.
      const own = error instanceof AiHubError ? error : fail('SERVER_FAILED', 'The check failed');
      yield event('run.failed', { error: own.data });
      return;
    }
    if (isStopped()) return;

    // From here on, no error is passed on as it is.
    try {
      const { price } = prepared;
      const answer = readAnswer(prepared.sent, signal);
      let hasText = false;
      let step = await answer.next();
      try {
        for (; !step.done; step = await answer.next()) {
          hasText = true;
          yield event('text.delta', { messageId, text: step.value });
        }
      } finally {
        // Also if the caller stops reading.
        if (!step.done) await answer.return(null as never);
      }
      const { finish, usage, providerRequestId } = step.value;
      const cost = realCost(price, usage);
      if (!usage || cost.state === 'unknown') {
        throw new CallFailure(`usage_${cost.state === 'unknown' ? cost.reason : 'missing'}`);
      }
      // A report above what was sent or allowed contradicts it, however much was agreed. Its amount is
      // not worth more than the rest of it, so it is left out.
      if (promptOf(usage) > prepared.maxInputTokens) throw new CallFailure('above_input_limit');
      if (usage.output > prepared.maxOutputTokens) throw new CallFailure('above_output_limit');
      const { amountMicroIdr } = cost;
      if (amountMicroIdr > prepared.highestMicroIdr) throw new CallFailure('above_highest_cost');
      // No event can say yet that an answer was cut off, so it must not look complete.
      if (finish !== 'complete') throw new CallFailure(finish, amountMicroIdr);
      if (!hasText) throw new CallFailure('no_text', amountMicroIdr);
      yield event('usage.reported', {
        usage: {
          providerRequestId,
          reportedAt: now().toISOString(),
          inputTokens: promptOf(usage),
          outputTokens: usage.output,
          reasoningTokens: usage.reasoning,
          cachedInputTokens: usage.cachedInput,
          toolCharge: null,
          totalCharge: { kind: 'real', currency: 'IDR', amountMicroIdr },
          priceVersion: price.version,
          status: 'confirmed',
        },
      });
      yield event('run.completed', { messageId });
    } catch (error) {
      // Also after a stop: the provider may bill what it has written until then.
      yield event('run.failed', { error: unknownUsage(error, isStopped()).data });
    }
  }

  return {
    // Known models, and every one of them off. There is nothing that could switch one on.
    listModels: async (): Promise<readonly ModelDescriptor[]> =>
      [...new Set(options.records.map(({ modelId }) => modelId))]
        .flatMap((modelId) => findPrice(modelId) ?? [])
        .map(({ modelId, version, maxInputTokens, maxOutputTokens }) => ({
          id: modelId,
          provider: protocol.name,
          displayName: modelId,
          mode: 'live',
          capabilities: ['text'],
          contextLimitTokens: maxInputTokens,
          maxOutputTokens,
          priceVersion: version,
          enabled: false,
          unavailableReason: 'not_authorized',
        })),
    stream,
    estimate: unsupported,
    startJob: unsupported,
    pollJob: unsupported,
    cancelJob: unsupported,
    getUsage: unsupported,
  };
};

const promptOf = ({ input, cachedInput, cacheWrites }: TokenUsage): number =>
  Object.values(cacheWrites).reduce((sum, count) => sum + count, input + cachedInput);
