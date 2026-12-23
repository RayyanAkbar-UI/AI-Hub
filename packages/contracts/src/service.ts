import type { Artifact } from './content.ts';
import type { Job, RunEvent } from './jobs.ts';
import type { ModelDescriptor } from './models.ts';
import type { RunMode, Uuid } from './primitives.ts';
import type { Draft, LocalState } from './state.ts';
import type { Estimate, TaskRequest, Usage } from './tasks.ts';

/** `epoch` is always the epoch of the state that was on the screen when the person acted. */
export interface EstimateInput {
  readonly request: TaskRequest;
  readonly epoch: Uuid;
}

export interface StartRunInput {
  readonly request: TaskRequest;
  readonly estimateId: Uuid;
  readonly epoch: Uuid;
  /** The draft edit being submitted. A newer stored draft is left alone. */
  readonly draftEditId: Uuid;
}

export interface SaveDraftInput {
  readonly draft: Draft;
  readonly epoch: Uuid;
}

export interface StateListener {
  /** Called for every read and commit, in order, also after changes in other tabs. */
  readonly onState: (state: LocalState) => void;
  /** The stored state could not be read. The last delivered state may be out of date. */
  readonly onError: (error: unknown) => void;
}

export interface SubscribeOptions {
  /** Replays events after this sequence number, so a client can reconnect. */
  readonly afterSeq?: number;
  readonly signal?: AbortSignal;
}

export interface ArtifactDownload {
  readonly artifact: Artifact;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

/**
 * The only surface the interface may depend on. The mock client implements it in
 * process. Later local and live clients implement the same methods over HTTP.
 * A refused call throws AiHubError. A storage failure may throw the platform's own error.
 *
 * Calls that take an epoch write nothing and throw STATE_RESET if the stored state has
 * another one. The service never fills in or replaces an epoch.
 */
export interface AiHubClient {
  readonly mode: RunMode;
  listModels(): Promise<readonly ModelDescriptor[]>;
  estimate(input: EstimateInput): Promise<Estimate>;
  /**
   * Stores the user message and starts the run, which stores its own answer. Repeating a
   * call with the same clientRequestId and payload returns the same job.
   */
  startRun(input: StartRunInput): Promise<Job>;
  subscribe(runId: Uuid, options?: SubscribeOptions): AsyncIterable<RunEvent>;
  /**
   * Idempotent. Resolves once the partial answer is stored. If the run completed first, or
   * was already finished, returns it as it ended.
   */
  cancel(runId: Uuid): Promise<Job>;
  getJob(runId: Uuid): Promise<Job>;
  loadState(): Promise<LocalState>;
  saveDraft(input: SaveDraftInput): Promise<void>;
  /** The interface takes state only from here. The current state follows at once. */
  subscribeState(listener: StateListener): () => void;
  /**
   * Replaces the stored data with an empty state in a new epoch. Estimates, runs and request
   * IDs of older epochs are forgotten. Their unfinished runs end as cancelled, with reason
   * `reset` and without a charge.
   */
  resetState(): Promise<LocalState>;
  listSampleArtifacts(): Promise<readonly Artifact[]>;
  downloadSampleArtifact(artifactId: Uuid): Promise<ArtifactDownload>;
}

export type ProviderJobStatus = Pick<Job, 'status' | 'progress' | 'error'>;

/**
 * Implemented by provider adapters from P1. Phase 0 ships no adapter.
 * An unsupported method throws AiHubError with CAPABILITY_UNAVAILABLE.
 */
export interface ProviderAdapter<PricingSnapshot = unknown> {
  listModels(): Promise<readonly ModelDescriptor[]>;
  estimate(request: TaskRequest, pricing: PricingSnapshot): Promise<Estimate>;
  stream(request: TaskRequest, signal: AbortSignal): AsyncIterable<RunEvent>;
  startJob(request: TaskRequest): Promise<{ readonly providerJobId: string }>;
  pollJob(providerJobId: string): Promise<ProviderJobStatus>;
  cancelJob(providerJobId: string): Promise<'cancelled' | 'unsupported'>;
  getUsage(providerJobId: string): Promise<Usage | 'unresolved'>;
}
