import type {
  Artifact,
  Citation,
  ConsentPurpose,
  Conversation,
  Instruction,
  Message,
  Project,
} from './content.ts';
import type { ArtifactPreview } from './documents.ts';
import type { StoredFile } from './files.ts';
import type { Job, RunEvent } from './jobs.ts';
import type { Locale } from './locale.ts';
import type { ModelDescriptor, ModelSuggestion } from './models.ts';
import type { RunMode, Uuid } from './primitives.ts';
import type { Occurrence, Schedule } from './schedules.ts';
import type { SuggestModelRequest } from './server.ts';
import type { Draft, LocalState } from './state.ts';
import type { Estimate, TaskRequest, Usage } from './tasks.ts';
import type { Workflow, WorkflowRun } from './workflows.ts';

/**
 * `epoch` and `memoryRevision` are always those of the state that was on the screen when the person
 * acted. A client passes them on or refuses the call. It never fills in or raises a revision, also
 * not when it repeats a call. The demo has no server and ignores the revision. A client with
 * `files` refuses a call that needs one and has none with FORBIDDEN.
 */
export interface EstimateInput {
  readonly request: TaskRequest;
  readonly epoch: Uuid;
}

export interface StartRunInput {
  readonly request: TaskRequest;
  readonly estimateId: Uuid;
  readonly epoch: Uuid;
  /**
   * The draft edit being submitted. A newer stored draft is left alone, and so is every
   * draft if the request answers an earlier question again.
   */
  readonly draftEditId: Uuid;
}

export interface SaveDraftInput {
  readonly draft: Draft;
  readonly epoch: Uuid;
}

export interface ApprovalDecisionInput {
  readonly runId: Uuid;
  readonly toolCallId: Uuid;
  readonly decision: 'approve' | 'deny';
}

/** The interface chooses new IDs, so that repeating a call changes nothing. */
export interface CreateProjectInput {
  readonly id: Uuid;
  readonly title: string;
  readonly epoch: Uuid;
}

export interface SaveNoteInput {
  readonly id: Uuid;
  readonly projectId: Uuid;
  readonly text: string;
  readonly memoryRevision?: number;
  readonly epoch: Uuid;
}

export interface DeleteInput {
  readonly id: Uuid;
  readonly epoch: Uuid;
}

export interface SetConsentInput {
  readonly purpose: ConsentPurpose;
  readonly granted: boolean;
  readonly consentVersion: string;
  /** Language on the screen when the person decided. */
  readonly displayedLocale: Locale;
  /** Only for `project_memory`. */
  readonly memoryRevision?: number;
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

export interface UploadFileInput {
  readonly id: Uuid;
  readonly projectId: Uuid;
  readonly name: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly memoryRevision: number;
  readonly epoch: Uuid;
}

export interface FileDownload {
  readonly file: StoredFile;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

/** Files of the person. All calls check that the file belongs to them. */
export interface FileStore {
  /** FORBIDDEN without an active `project_memory` consent. Repeating the call changes nothing. */
  upload(input: UploadFileInput): Promise<StoredFile>;
  delete(input: DeleteInput): Promise<void>;
  download(fileId: Uuid): Promise<FileDownload>;
  /** A file that a task created. */
  downloadArtifact(artifactId: Uuid): Promise<ArtifactDownload>;
  /** What such a file holds, as text. INVALID_INPUT if it does not exist for this person. */
  previewArtifact(artifactId: Uuid): Promise<ArtifactPreview>;
  deleteArtifact(input: DeleteInput): Promise<void>;
}

export interface SaveInstructionInput extends Pick<
  Instruction,
  'id' | 'title' | 'text' | 'isDefault'
> {
  readonly memoryRevision?: number;
  readonly epoch: Uuid;
}

/** Needs the `project_memory` consent, like a note. Withdrawing it deletes all instructions. */
export interface InstructionStore {
  /** Adds the instructions, or replaces them. */
  save(input: SaveInstructionInput): Promise<void>;
  delete(input: DeleteInput): Promise<void>;
}

/**
 * The one temporary chat of an open page. `LocalState` has no field for it, so nothing that stores,
 * exports or shares a state can contain it.
 */
export interface TemporaryChat {
  readonly conversation: Conversation;
  readonly messages: readonly Message[];
  readonly citations: readonly Citation[];
}

/**
 * Keeps the chat of tasks with `isTemporary` in the memory of the page. The first such task begins
 * it, and the next ones name its `conversationId`. The interface keeps the draft itself and never
 * calls `saveDraft` with it. `StartRunInput.draftEditId` is ignored for these tasks.
 */
export interface TemporaryChatStore {
  /** Null while there is none. The current value follows at once. */
  subscribe(listener: (chat: TemporaryChat | null) => void): () => void;
  /** Stops its tasks, forgets the chat and has the server delete what it still holds. */
  end(): Promise<void>;
}

/** Stores workflows and their runs. It starts nothing: `packages/workflow` does that. */
export interface WorkflowStore {
  /**
   * With `replaces`, it only takes the place of the version that the person has seen, like the save of
   * a schedule. Anything else is INVALID_INPUT with `details.reason = "workflow_changed"`. Every
   * change makes `updatedAt` later than it was.
   */
  save(input: {
    readonly workflow: Workflow;
    readonly replaces?: string | null;
    readonly epoch: Uuid;
  }): Promise<void>;
  delete(input: DeleteInput): Promise<void>;
  /**
   * Stores a run if `isNextWorkflowRun` accepts it after the stored one, both read and written in
   * one transaction. Anything else throws INVALID_INPUT, with `details.reason = "revision_changed"`
   * if the revision is not the next one, so two tabs never carry on one run.
   */
  saveRun(input: { readonly run: WorkflowRun; readonly epoch: Uuid }): Promise<void>;
  /** Only a finished one. Its conversation stays. */
  deleteRun(input: DeleteInput): Promise<void>;
}

/** Stores schedules and what became of their times. It starts nothing. */
export interface ScheduleStore {
  /**
   * INVALID_INPUT if the workflow is not stored. Deleting a workflow deletes its schedules. The store
   * sets `openAfter` itself, to the present or to the stored value if that is later. So neither an
   * edit nor an old tab opens a time again.
   *
   * With `replaces`, it only takes the place of the version that the person has seen: the `updatedAt`
   * of that one, or null if none was stored. Anything else is INVALID_INPUT with
   * `details.reason = "schedule_changed"`. Every change makes `updatedAt` later than it was, whatever
   * the clock says, so that it names one version.
   */
  save(input: {
    readonly schedule: Schedule;
    readonly replaces?: string | null;
    readonly epoch: Uuid;
  }): Promise<void>;
  /**
   * Switches the schedule that is stored in this moment on or off, and changes nothing else of it. One
   * transaction, so it neither undoes the edit of another tab nor brings a deleted schedule back.
   * INVALID_INPUT with `details.reason = "unknown_schedule"` if there is none.
   */
  setActive(input: {
    readonly id: Uuid;
    readonly isActive: boolean;
    readonly epoch: Uuid;
  }): Promise<void>;
  /** Also forgets its decided times. The runs that it led to stay. */
  delete(input: DeleteInput): Promise<void>;
  /**
   * One transaction: reads the stored schedule and workflow, refuses what `isOpenDecision` does not
   * accept, stores the decision and for `started` the run, and moves `openAfter` to `dueAt`.
   * INVALID_INPUT with `details.reason = "already_decided"` if the time is not open any more.
   */
  decide(input: {
    readonly occurrence: Occurrence;
    readonly run?: WorkflowRun;
    readonly epoch: Uuid;
  }): Promise<void>;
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
  /** Absent if this client cannot store files. The interface then offers no upload. */
  readonly files?: FileStore;
  /** Absent if this client cannot do it yet. The interface then does not offer it. */
  readonly instructions?: InstructionStore;
  readonly workflows?: WorkflowStore;
  readonly temporaryChat?: TemporaryChatStore;
  readonly schedules?: ScheduleStore;
  /** Suggests a model and starts nothing. Absent if this client has no suggestions yet. */
  suggestModel?(input: SuggestModelRequest): Promise<ModelSuggestion>;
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
  /**
   * Holds a research or browser task before its next action, and lets it go on. Both are idempotent.
   * INVALID_INPUT if the task cannot be paused or has ended. Absent if this client cannot do it.
   */
  pause?(runId: Uuid): Promise<Job>;
  resume?(runId: Uuid): Promise<Job>;
  /**
   * Answers a `tool.approval_required` event. Repeating the same decision changes nothing. A
   * different, late or unknown one throws INVALID_INPUT. Without an approval, the action never
   * happens.
   */
  decideApproval(input: ApprovalDecisionInput): Promise<Job>;
  getJob(runId: Uuid): Promise<Job>;
  loadState(): Promise<LocalState>;
  saveDraft(input: SaveDraftInput): Promise<void>;
  createProject(input: CreateProjectInput): Promise<Project>;
  /** Also deletes the notes, files and conversations of the project. */
  deleteProject(input: DeleteInput): Promise<void>;
  /** Adds the note, or replaces its text. FORBIDDEN without an active `project_memory` consent. */
  saveNote(input: SaveNoteInput): Promise<void>;
  deleteNote(input: DeleteInput): Promise<void>;
  /**
   * Ends unfinished runs of the conversation as cancelled, with reason `deleted` and without
   * a charge, also in other tabs.
   */
  deleteConversation(input: DeleteInput): Promise<void>;
  /** Withdrawing `project_memory` also deletes every note, uploaded file and instruction, in the same write. */
  setConsent(input: SetConsentInput): Promise<void>;
  /** The interface takes state only from here. The current state follows at once. */
  subscribeState(listener: StateListener): () => void;
  /**
   * Replaces the stored data with an empty state in a new epoch. Estimates, runs and request
   * IDs of older epochs are forgotten. Their unfinished runs end as cancelled, with reason
   * `reset` and without a charge.
   */
  resetState(): Promise<LocalState>;
  /** Sample files. `attachmentIds` and `artifact_ref` of the demo use their IDs. */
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
