import type { Artifact } from './content.ts';
import type { Job, RunEvent } from './jobs.ts';
import type { ModelDescriptor } from './models.ts';
import type { RunMode, Uuid } from './primitives.ts';
import type { LocalState, LocalStatePatch } from './state.ts';
import type { Estimate, TaskRequest, Usage } from './tasks.ts';

export interface StartRunInput {
  readonly request: TaskRequest;
  readonly estimateId: Uuid;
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
 * Every rejected call throws AiHubError.
 */
export interface AiHubClient {
  readonly mode: RunMode;
  listModels(): Promise<readonly ModelDescriptor[]>;
  estimate(request: TaskRequest): Promise<Estimate>;
  /** Repeating a call with the same clientRequestId and payload returns the same job. */
  startRun(input: StartRunInput): Promise<Job>;
  subscribe(runId: Uuid, options?: SubscribeOptions): AsyncIterable<RunEvent>;
  /** Idempotent. Cancelling a finished run returns it unchanged. */
  cancel(runId: Uuid): Promise<Job>;
  getJob(runId: Uuid): Promise<Job>;
  loadState(): Promise<LocalState>;
  saveState(patch: LocalStatePatch): Promise<LocalState>;
  /**
   * Deletes stored data and forgets every estimate, run and request ID. Runs in progress
   * end as cancelled without a charge, and their IDs become unknown.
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
