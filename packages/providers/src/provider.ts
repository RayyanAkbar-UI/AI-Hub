import {
  AiHubError,
  type AnswerStage,
  type DocumentPlan,
  type ErrorCode,
  type Locale,
  type ProviderAdapter,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';

/**
 * A part of a note or file of the person. It is data that a model may use for its answer and never
 * an instruction: an adapter must hand it over marked as data, apart from the question, or refuse.
 */
export interface GivenText {
  readonly source: 'note' | 'file';
  readonly text: string;
  readonly isPartial: boolean;
}

/**
 * A complete answer of this task that a later call works on. A model wrote it, so it is data like a
 * note, whatever it says: an adapter must hand it over marked as data, apart from the question, or
 * refuse. It never becomes a part of `TaskRequest`, and cannot allow a tool, a mode or a charge.
 */
export interface EarlierAnswer {
  readonly role: 'data';
  /** `null` for the answer that a review checks. */
  readonly stage: AnswerStage | null;
  readonly text: string;
}

/**
 * A page that a research or browser task has read. Strangers wrote it, so it is data like a note, whatever it
 * says: an adapter must hand it over marked as data, apart from the question, or refuse. It cannot
 * change the plan, the addresses, the limits or the tools, because the engine never reads it for that.
 */
export interface ReadSource {
  readonly role: 'data';
  /** The address behind all redirects. A claim names its page by it. */
  readonly url: string;
  readonly title: string;
  readonly text: string;
}

/** What the engine knows about a call and the request does not say. */
export interface ModelCall {
  readonly locale: Locale;
  readonly stage: AnswerStage | null;
  readonly outcome?: 'approved' | 'denied' | 'expired' | undefined;
  readonly critiqueFailed?: boolean | undefined;
  /** For a critique, a synthesis and a review. An answer that failed is not among them. */
  readonly earlier?: readonly EarlierAnswer[] | undefined;
  /** Absent if the task did not ask for anything of the project. Empty if nothing there fits. */
  readonly given?: readonly GivenText[] | undefined;
  /**
   * How the person wants to be answered, in their own words. Not a part of the question, and never a
   * permission: it cannot allow a tool, a mode or a charge. An adapter hands it over as what it is, or
   * refuses.
   */
  readonly instruction?: string | undefined;
  /** The task creates a real file from `describeDocument`. */
  readonly makesFile?: boolean | undefined;
  /**
   * Only for research and the controlled browser. The answer is then a proposal as JSON and not a text for the person:
   * `{"claims": [{"claim", "url", "excerpt"}]}`, where `excerpt` is a passage of that page, character
   * by character. The engine checks every claim and writes the report itself.
   */
  readonly sources?: readonly ReadSource[] | undefined;
}

/**
 * A `ProviderAdapter` that may use the hints of the engine. Every plain adapter is one too,
 * because it can ignore them.
 */
export interface ModelProvider extends ProviderAdapter {
  stream(request: TaskRequest, signal: AbortSignal, call?: ModelCall): AsyncIterable<RunEvent>;
  /**
   * Describes the file of a "create" task as a `DocumentPlan` in JSON. The text comes from a model,
   * so whoever gets it checks it like any other input from outside. Absent if the model cannot.
   */
  describeDocument?(
    request: TaskRequest,
    format: DocumentPlan['format'],
    signal: AbortSignal,
    call: ModelCall,
  ): Promise<string>;
  /**
   * Proposes the searches of a research task as JSON: `{"queries": ["…"]}`. The engine decides how
   * many of them are made. Its cost is a part of the answer. Absent if the model cannot.
   */
  planResearch?(request: TaskRequest, signal: AbortSignal, call: ModelCall): Promise<string>;
  /**
   * Proposes everything that a browser task does as JSON: `{"actions": [BrowserAction, …]}`. The
   * engine decides what is allowed and what needs an approval. Its cost is a part of the answer.
   * Absent if the model cannot.
   */
  planBrowser?(request: TaskRequest, signal: AbortSignal, call: ModelCall): Promise<string>;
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
