import type { Uuid } from '@ai-hub/contracts';

/**
 * All that a log line may contain. There is no field for a text from a request, an answer or an
 * error message, because each of them could hold a prompt, an address or a secret.
 */
export interface LogFields {
  readonly requestId?: Uuid;
  readonly runId?: Uuid;
  readonly method?: string;
  /** The pattern, such as /api/v1/runs/:id, and never the address that was called. */
  readonly route?: string;
  readonly status?: number;
  readonly milliseconds?: number;
  /** The number with which a provider answered a real call, such as 401. Never a word of it. */
  readonly providerStatus?: number;
  readonly code?: string;
  /** The class of an unexpected error and the code of the database or of Node. */
  readonly errorName?: string;
  readonly errorCode?: string;
  readonly count?: number;
  readonly port?: number;
}

export type LogEvent =
  | 'request'
  | 'server.started'
  | 'server.stopped'
  | 'server.database_lost'
  | 'runs.recovered'
  | 'run.finished'
  | 'run.executor_failed'
  | 'run.context_failed'
  /** A file could not be made, or storing it was interrupted. */
  | 'run.file_failed'
  /** The browser of a task could not be started. */
  | 'run.browser_failed'
  /** A pause or its end could not be stored. */
  | 'run.pause_failed'
  | 'run.not_stored'
  /** The text of a temporary run is still there. Tried again soon. */
  | 'run.content_not_deleted'
  /** Has the code of what went wrong. The person sees UNKNOWN_USAGE. */
  | 'run.usage_unknown'
  | 'run.charge_above_reservation'
  /** A provider billed more than was reserved. The approval has ended, and nothing else starts. */
  | 'real.above_reservation'
  /** Has the kind of the result as `code`: whether the cost is known. */
  | 'real.call_ended'
  /** `count` counters of real money differ from the entries. Real calls are off. */
  | 'real.mismatch'
  /** Has the percent of the limit as `count`. Once for each period and level. */
  | 'budget.alert'
  /** `count` counters differ from the ledger. New runs are paused, and nothing is repaired. */
  | 'ledger.mismatch'
  /** The content of `count` accounts was deleted, because their access ended long enough ago. */
  | 'access.content_deleted'
  /** Regular work failed. It is tried again soon. */
  | 'maintenance.failed';

export type Log = (event: LogEvent, fields?: LogFields) => void;

export const createLog =
  (write: (line: string) => void): Log =>
  (event, fields = {}) =>
    write(JSON.stringify({ time: new Date().toISOString(), event, ...fields }));

/** What may be said about an unexpected error. Its message can contain values of a row. */
export const describeError = (error: unknown): Pick<LogFields, 'errorName' | 'errorCode'> => {
  if (!(error instanceof Error)) return { errorName: 'unknown' };
  const code = 'code' in error ? error.code : undefined;
  return {
    errorName: error.constructor.name,
    ...(typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) && { errorCode: code }),
  };
};
