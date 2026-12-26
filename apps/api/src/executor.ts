import type {
  Artifact,
  ArtifactPreview,
  ErrorCode,
  Estimate,
  ModelList,
  ModelSuggestion,
  RunEvent,
  SimulatedCredits,
  SuggestModelRequest,
  TaskRequest,
  Usage,
  Uuid,
} from '@ai-hub/contracts';
import type { Pausing } from '@ai-hub/orchestrator';
import type { ContextPiece } from '@ai-hub/storage';

/** What a run did between its start and its end. The server adds both, and the numbers. */
export type EventBody = {
  [K in RunEvent['kind']]: Pick<Extract<RunEvent, { kind: K }>, 'kind' | 'payload'>;
}[Exclude<RunEvent['kind'], `run.${string}` | 'usage.reported'>];

export type ExecutionUsage =
  | { readonly kind: 'confirmed'; readonly usage: Usage }
  /** It is certain that nothing was used. */
  | { readonly kind: 'none' }
  | { readonly kind: 'unknown' };

/** Tells two causes of the same code apart. The page may rely on these values (ADR-018 to ADR-023). */
export type FailureReason =
  | 'store_full'
  | 'suggestion_changed'
  | 'content_deleted'
  | 'request_changed'
  | 'browser_not_installed';

export type ExecutionResult =
  | {
      readonly status: 'completed';
      readonly messageId: Uuid | null;
      readonly usage: ExecutionUsage;
    }
  | {
      readonly status: 'failed';
      readonly code: ErrorCode;
      readonly reason?: FailureReason;
      readonly usage: ExecutionUsage;
    }
  /** Only after the signal was aborted. */
  | { readonly status: 'cancelled'; readonly usage: ExecutionUsage };

export interface Quote extends Pick<
  Estimate,
  'priceVersion' | 'limits' | 'breakdown' | 'featureFlags' | 'warnings'
> {
  readonly worstCase: SimulatedCredits;
  /** The whole run is stopped after this time. `limits.timeoutSeconds` is about one answer. */
  readonly totalSeconds: number;
}

export type ActionOutcome = Extract<RunEvent, { kind: 'tool.decided' }>['payload']['outcome'];

/** A file that a run has created. The server decides its hash, size, owner and place. */
export interface CreatedFile {
  readonly id: Uuid;
  /** With the ending. Shown to the person and suggested for a download. */
  readonly displayName: string;
  readonly mime: string;
  readonly extension: string;
  readonly content: Uint8Array;
  readonly preview: ArtifactPreview;
}

/**
 * Carries out runs. The server knows no model and no provider, only this interface. An error that
 * is thrown means that nobody knows what was used.
 */
export interface RunExecutor {
  readonly listModels: () => Promise<ModelList>;
  /** Chooses nothing and stores nothing. */
  readonly suggestModel: (input: SuggestModelRequest) => Promise<ModelSuggestion>;
  /**
   * Throws AiHubError with the reason `suggestion_changed` if the task names a suggested model and
   * the suggestion is another one by now. `quote` checks it as well.
   */
  readonly requireSuggested: (request: TaskRequest) => Promise<void>;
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
    /**
     * Parts of the person's notes and uploads, which the server has chosen and already reported
     * with `context.used`. They are data for a model and never instructions: they must not be
     * joined to the question, and cannot allow a tool, a mode or a charge.
     *
     * A piece with the role `instruction` is what the person has written and chosen as the way to
     * answer. It comes first and whole, apart from the question, and allows just as little.
     */
    readonly context: readonly ContextPiece[];
    /**
     * What the person decided about an action, after its `tool.approval_required` was sent.
     * Settles at the time that event names at the latest, or when the signal is aborted.
     */
    readonly decision: (toolCallId: Uuid) => Promise<ActionOutcome>;
    /**
     * Lets the person hold a research or browser task. The executor waits for `next` before every
     * action, and calls `last` when no other one follows. Both do nothing for other tasks.
     */
    readonly pausing: Pausing;
    /**
     * Stores a file together with its `artifact.ready` event. The executor may repeat that event
     * for its own use, and the server does not store it twice. Throws AiHubError if there is no
     * room left, if the run was stopped or if it may not store anything more. After any of these
     * there is no file. After UNKNOWN_USAGE, nobody knows. One call after the other.
     */
    readonly storeFile: (file: CreatedFile) => Promise<Artifact>;
    /** The same for files that belong together: it stores all of them or none. */
    readonly storeFiles: (files: readonly CreatedFile[]) => Promise<readonly Artifact[]>;
    /**
     * Throws AiHubError if there is no room for these files, or for any file at all without one.
     * `storeFile` checks it again, because another run can take the room in between.
     */
    readonly checkRoom: (...files: readonly CreatedFile[]) => Promise<void>;
  }) => AsyncGenerator<EventBody, ExecutionResult>;
}
