import {
  RunEventSchema,
  type AiHubErrorData,
  type ErrorCode,
  type Locale,
  type MicroIdr,
  type RunEvent,
  type TaskRequest,
  type Usage,
  type Uuid,
} from '@ai-hub/contracts';
import type { RealRefusal, RealUsage } from '@ai-hub/ledger';
import type {
  RealBooking,
  RealCheck,
  RealEnding,
  RealPrice,
  StoredPriceInputs,
} from '@ai-hub/storage';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { errorData, realErrorData } from './errors.ts';

/*
 * One question to a real provider (ADR-027). This file knows no address, no key and no way to send
 * anything. All of that is in the connection, which only the start command can pass in.
 */

const SourceSchema = z.strictObject({
  url: z.url({ protocol: /^https$/ }).max(500),
  readOn: z.iso.date(),
  wording: z.string().trim().min(1).max(500),
});
/** A plain number such as "11" or "2.5". Text, so that nothing is rounded. */
const DecimalSchema = z.string().regex(/^\d{1,9}(\.\d{1,9})?$/);

/**
 * What the price record of a provider does not say, each with the page where it was read. Whether it
 * is current is checked for every call, by the same code that calculates the cost.
 */
export const RealPriceInputsSchema = z.strictObject({
  tax: z.strictObject({ percent: DecimalSchema, source: SourceSchema }),
  purchaseFee: z.strictObject({
    percent: DecimalSchema,
    minimumUsd: DecimalSchema,
    source: SourceSchema,
  }),
  exchangeRate: z.strictObject({
    idrPerUsd: DecimalSchema,
    bufferPercent: DecimalSchema,
    source: SourceSchema,
  }),
  /** What one purchase of credit is, because a smallest fee is a larger part of a small one. */
  purchaseUsd: DecimalSchema,
});
export type RealPriceInputs = z.infer<typeof RealPriceInputsSchema>;

export interface RealProvider {
  /** The most that one call can cost, proven from the documentation of the provider. */
  readonly highestCostOf: (modelId: string, maxOutputTokens: number) => RealPrice;
  /**
   * Sends at most one request, and only after `mark` has said true. It checks the signal after that
   * and hands the request over in the same step. Its last events say what is known about the cost.
   */
  readonly stream: (
    request: TaskRequest,
    signal: AbortSignal,
    call: {
      readonly locale: Locale;
      readonly stage: null;
      readonly mark: () => Promise<boolean>;
    },
  ) => AsyncIterable<RunEvent>;
}

export interface RealConnection {
  readonly provider: RealCheck['provider'];
  /** The longest time from the mark to the last event of a call. */
  readonly callMs: number;
  /** Reads the file again each time, so that deleting it stops new calls at once. */
  readonly hasUsableKey: () => boolean | Promise<boolean>;
  /** Without effects. Called for every calculation and every call. */
  readonly createProvider: (
    inputs: RealPriceInputs | null,
    /** Told the HTTP status number of the answer, and nothing else about it. */
    onStatus?: (status: number) => void,
  ) => RealProvider;
}

const readInputs = (stored: StoredPriceInputs | undefined): RealPriceInputs | null => {
  const inputs = RealPriceInputsSchema.safeParse(stored?.inputs);
  return inputs.success ? inputs.data : null;
};

export const providerFor = (
  connection: RealConnection,
  stored: StoredPriceInputs | undefined,
  onStatus?: (status: number) => void,
): RealProvider => connection.createProvider(readInputs(stored), onStatus);

export const createRealCheck = (connection: RealConnection): RealCheck => {
  const { provider, callMs, hasUsableKey } = connection;
  // Otherwise the last day of an approval would mean nothing.
  if (!Number.isSafeInteger(callMs) || callMs <= 0) {
    throw new RangeError('The longest duration of a real call must be a positive number');
  }
  return {
    provider,
    callMs,
    hasUsableKey,
    priceOf: (modelId, maxOutputTokens, inputs) =>
      providerFor(connection, inputs).highestCostOf(modelId, maxOutputTokens),
  };
};

export type RealStopCause = 'user' | 'timeout' | 'budget' | 'shutdown';

/** What the provider said. Whether anything was sent is not its business: the mark says that. */
export interface RealOutcome {
  readonly usage: RealUsage;
  readonly report?: Usage;
  /** An amount that must not be booked by itself. */
  readonly reported: MicroIdr | null;
  readonly end:
    | {
        readonly kind: 'completed';
        readonly messageId: Uuid;
        readonly cutOff?: 'output_limit' | undefined;
      }
    | { readonly kind: 'failed'; readonly code: ErrorCode };
}

const failed = (code: ErrorCode, reported: MicroIdr | null = null): RealOutcome => ({
  usage: { kind: 'unknown' },
  reported,
  end: { kind: 'failed', code },
});

const UNKNOWN = failed('UNKNOWN_USAGE');

/** What an adapter found out about a call whose cost it does not vouch for. */
const reportedIn = (details: Readonly<Record<string, unknown>>): MicroIdr | null => {
  const { amountMicroIdr: amount } = details;
  return Number.isSafeInteger(amount) && Number(amount) >= 0 ? (amount as MicroIdr) : null;
};

/** How long a stopped adapter may take to say what the call cost. After that, nobody knows. */
export const REAL_STOP_MS = 1_000;

/**
 * Reads one call to its end. A cost is only known if the whole protocol was kept: one confirmed
 * report, then exactly one end that fits what came before, and then nothing more. Everything else
 * makes it unknown, and a report without that is only shown to an administrator (ADR-027). It never
 * throws. It waits no longer than `stopMs` after the end, and never longer than `stopMs` after a stop.
 */
export const readRealCall = async (
  open: () => AsyncIterable<RunEvent>,
  signal: AbortSignal,
  onText: (messageId: Uuid, text: string) => Promise<unknown>,
  { stopMs = REAL_STOP_MS }: { readonly stopMs?: number | undefined } = {},
): Promise<RealOutcome> => {
  const late = Promise.withResolvers<'late'>();
  const onAbort = (): void => {
    void sleep(stopMs, undefined, { ref: false }).then(() => late.resolve('late'));
  };
  if (signal.aborted) onAbort();
  else signal.addEventListener('abort', onAbort, { once: true });
  let iterator: AsyncIterator<RunEvent> | undefined;
  let answerId: Uuid | undefined;
  let report: Usage | undefined;
  let amount: MicroIdr | null = null;

  const invalid = (): RealOutcome => failed('PROVIDER_INVALID_RESPONSE', amount);
  /** The only place that makes a cost known. */
  const endWith = async (
    events: AsyncIterator<RunEvent>,
    end: RealOutcome['end'],
  ): Promise<RealOutcome> => {
    const closing = events.next();
    closing.catch(() => undefined);
    const timer = new AbortController();
    try {
      const last = await Promise.race([
        closing,
        // Of a stop, whether before or after the end. It never begins again.
        late.promise,
        sleep(stopMs, 'late' as const, { ref: false, signal: timer.signal }),
      ]);
      // An adapter that goes on after its end contradicts itself.
      if (last === 'late' || !last.done) return invalid();
    } finally {
      timer.abort();
    }
    if (report && amount !== null) {
      return { usage: { kind: 'known', amount }, report, reported: null, end };
    }
    return end.kind === 'completed' ? UNKNOWN : failed(end.code);
  };

  try {
    iterator = open()[Symbol.asyncIterator]();
    for (;;) {
      const next = iterator.next();
      // Nobody may be waiting for it any more when it fails.
      next.catch(() => undefined);
      const step = await Promise.race([next, late.promise]);
      if (step === 'late') return failed('UNKNOWN_USAGE', amount);
      // Without an end, nobody knows whether the report was the last word.
      if (step.done) return invalid();
      const event = RunEventSchema.safeParse(step.value);
      if (!event.success) return invalid();
      const { kind, payload } = event.data;
      switch (kind) {
        case 'run.started':
          if (payload.mode !== 'live' || answerId || report) return invalid();
          break;
        case 'text.delta': {
          answerId ??= payload.messageId;
          if (report || payload.messageId !== answerId) return invalid();
          const stored = await Promise.race([onText(answerId, payload.text), late.promise]);
          if (stored === 'late') return UNKNOWN;
          break;
        }
        case 'usage.reported': {
          const { usage } = payload;
          // Two reports contradict each other, so neither is worth anything.
          if (report) return failed('PROVIDER_INVALID_RESPONSE');
          if (usage.status !== 'confirmed' || usage.totalCharge.kind !== 'real') return invalid();
          report = usage;
          amount = usage.totalCharge.amountMicroIdr;
          break;
        }
        case 'run.completed': {
          const { messageId, cutOff } = payload;
          if (messageId === null || messageId !== answerId) return invalid();
          return await endWith(iterator, { kind: 'completed', messageId, cutOff });
        }
        case 'run.failed': {
          const { code, details } = payload.error;
          // The provider takes its own report back.
          if (code === 'UNKNOWN_USAGE') return failed(code, reportedIn(details) ?? amount);
          return await endWith(iterator, { kind: 'failed', code });
        }
        default:
          return invalid();
      }
    }
  } catch {
    // An error can repeat the question, so nothing of it gets any further.
    return failed('PROVIDER_FAILED', amount);
  } finally {
    signal.removeEventListener('abort', onAbort);
    // An adapter that never settles must not hold the task.
    void (async () => iterator?.return?.())().catch(() => undefined);
  }
};

type Body = {
  [K in RunEvent['kind']]: Pick<Extract<RunEvent, { kind: K }>, 'kind' | 'payload'>;
}[RunEvent['kind']];

/** The end of a run that fits what was booked. The storage gives the events their numbers. */
export const realEnding =
  (
    runId: Uuid,
    outcome: RealOutcome,
    {
      cause,
      refusal,
      wasRefused = false,
    }: {
      readonly cause?: RealStopCause | undefined;
      /** Why the call did not get its mark. */
      readonly refusal?: RealRefusal | undefined;
      /** It did not get its mark because it was stopped or its access has ended. */
      readonly wasRefused?: boolean | undefined;
    } = {},
  ) =>
  (booking: RealBooking): RealEnding => {
    const event = (body: Body): RunEvent => ({
      ...body,
      runId,
      seq: 1,
      timestamp: new Date().toISOString(),
    });
    const { end, report } = outcome;
    const before =
      booking.kind === 'settled' && report
        ? [event({ kind: 'usage.reported', payload: { usage: report } })]
        : [];
    const failWith = (error: AiHubErrorData): RealEnding => ({
      status: 'failed',
      errorCode: error.code,
      events: [...before, event({ kind: 'run.failed', payload: { error } })],
    });
    const fail = (code: ErrorCode): RealEnding => failWith(errorData(code, runId));
    // Whatever else went wrong, the person has to learn why the money stays held.
    if (booking.kind === 'held') return fail('UNKNOWN_USAGE');
    if (booking.kind === 'settled' && end.kind === 'completed') {
      const { messageId, cutOff } = end;
      return {
        status: 'completed',
        resultRefs: [{ type: 'message', messageId }],
        events: [
          ...before,
          event({ kind: 'run.completed', payload: { messageId, ...(cutOff && { cutOff }) } }),
        ],
      };
    }
    if (cause === 'timeout') return fail('PROVIDER_TIMEOUT');
    if (cause === 'shutdown') return fail('SERVER_FAILED');
    if (cause === 'user' || cause === 'budget' || wasRefused) {
      const reason = cause ?? 'user';
      return {
        status: 'cancelled',
        events: [...before, event({ kind: 'run.cancelled', payload: { reason } })],
      };
    }
    if (refusal) return failWith(realErrorData(refusal, runId));
    // Its cost is certain here, so the code must not say anything else.
    const code = end.kind === 'failed' ? end.code : 'PROVIDER_INVALID_RESPONSE';
    return fail(code === 'UNKNOWN_USAGE' ? 'PROVIDER_FAILED' : code);
  };
