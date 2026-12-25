import {
  AiHubError,
  ErrorSchema,
  RunEventSchema,
  type RunEvent,
  type Uuid,
} from '@ai-hub/contracts';
import type { z } from 'zod';

/** No answer, or one that this server would not send. Nobody knows whether the request arrived. */
export class NoAnswerError extends Error {
  override readonly name = 'NoAnswerError';
}

export type Wait = (milliseconds: number, signal?: AbortSignal) => Promise<void>;

/** Resolves early if the signal is aborted. */
export const defaultWait: Wait = (milliseconds, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
    if (signal?.aborted) {
      clearTimeout(timer);
      resolve();
    }
  });

/** After these, the same request may be sent again. Every other answer is a decision. */
export const isFault = (error: unknown): boolean =>
  error instanceof NoAnswerError ||
  (error instanceof AiHubError && error.data.code === 'SERVER_FAILED');

export const hasCode = (error: unknown, code: AiHubError['data']['code']): boolean =>
  error instanceof AiHubError && error.data.code === code;

const FIRST_DELAY_MS = 300;
const LONGEST_DELAY_MS = 5_000;
export const delayBefore = (attempt: number): number =>
  Math.min(FIRST_DELAY_MS * 2 ** (attempt - 1), LONGEST_DELAY_MS);

const REQUEST_LIMIT_MS = 15_000;
/** For a request that carries a file. */
export const FILE_LIMIT_MS = 60_000;
/** The server sends a sign of life every 15 seconds. */
const SILENCE_LIMIT_MS = 40_000;

export interface Http {
  readonly send: <T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    options?: {
      readonly body?: unknown;
      readonly schema?: z.ZodType<T>;
      readonly limitMs?: number;
    },
  ) => Promise<T>;
  /** The bytes of a file, unless `signal` gives it up before the last one. */
  readonly bytes: (path: string, signal: AbortSignal) => Promise<Uint8Array<ArrayBuffer>>;
  /** The events after `afterSeq`. Ends or throws when the connection does. */
  readonly events: (runId: Uuid, afterSeq: number, signal: AbortSignal) => AsyncGenerator<RunEvent>;
}

const readRefusal = async (response: Response): Promise<Error> => {
  const parsed = ErrorSchema.safeParse(await response.json().catch(() => undefined));
  return parsed.success
    ? new AiHubError(parsed.data)
    : new NoAnswerError(`The server answered with status ${response.status}`);
};

const asNoAnswer = (error: unknown): Error =>
  error instanceof AiHubError || error instanceof NoAnswerError
    ? error
    : new NoAnswerError('The server did not answer');

/**
 * Speaks to the server that delivered this page. The paths are relative to its address, so there
 * is no setting that could name another one. Errors never contain what was sent.
 */
export const createHttp = (options: {
  readonly fetch: typeof fetch;
  /** `/api/v1`, or a full address in tests, which have no page. */
  readonly base?: string;
  readonly onReached: (reached: boolean) => void;
  readonly wait?: Wait;
}): Http => {
  const { base = '/api/v1', onReached, wait = defaultWait } = options;

  /** Reports whether the server could be reached. A refusal is an answer as well. */
  const reach = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      const result = await work();
      onReached(true);
      return result;
    } catch (error) {
      const known = asNoAnswer(error);
      onReached(!(known instanceof NoAnswerError));
      throw known;
    }
  };

  return {
    send: (method, path, { body, schema, limitMs = REQUEST_LIMIT_MS } = {}) =>
      reach(async () => {
        const response = await options.fetch(`${base}${path}`, {
          method,
          credentials: 'same-origin',
          redirect: 'error',
          signal: AbortSignal.timeout(limitMs),
          ...(body !== undefined && {
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          }),
        });
        if (!response.ok) throw await readRefusal(response);
        if (!schema) return undefined as never;
        const parsed = schema.safeParse(await response.json());
        if (!parsed.success) throw new NoAnswerError('The server sent an unknown answer');
        return parsed.data;
      }),

    bytes: (path, signal) =>
      reach(async () => {
        const response = await options.fetch(`${base}${path}`, {
          credentials: 'same-origin',
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(FILE_LIMIT_MS)]),
        });
        if (!response.ok) throw await readRefusal(response);
        return new Uint8Array(await response.arrayBuffer());
      }),

    events: async function* (runId, afterSeq, signal) {
      const silent = new AbortController();
      const ended = AbortSignal.any([signal, silent.signal]);
      let watch = new AbortController();
      const keepAlive = (): void => {
        watch.abort();
        const current = new AbortController();
        watch = current;
        void wait(SILENCE_LIMIT_MS, current.signal).then(() => {
          if (!current.signal.aborted) silent.abort();
        });
      };
      try {
        keepAlive();
        const response = await reach(async () => {
          const answer = await options.fetch(`${base}/runs/${runId}/events`, {
            credentials: 'same-origin',
            redirect: 'error',
            signal: ended,
            headers: { 'last-event-id': String(afterSeq) },
          });
          if (!answer.ok) throw await readRefusal(answer);
          return answer;
        });
        if (!response.body) throw new NoAnswerError('The server sent no events');
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let text = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          keepAlive();
          text += value;
          const blocks = text.split('\n\n');
          text = blocks.pop() ?? '';
          for (const block of blocks) {
            const data = block
              .split('\n')
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trimStart())
              .join('\n');
            // A comment that only shows that the server is still there.
            if (data === '') continue;
            const event = RunEventSchema.safeParse(JSON.parse(data));
            if (!event.success) throw new NoAnswerError('The server sent an unknown event');
            yield event.data;
          }
        }
      } catch (error) {
        throw asNoAnswer(error);
      } finally {
        watch.abort();
        silent.abort();
      }
    },
  };
};
