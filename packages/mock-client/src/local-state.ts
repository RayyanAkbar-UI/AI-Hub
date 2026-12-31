import {
  AiHubError,
  DraftSchema,
  InstructionSchema,
  LOCAL_STATE_VERSION,
  MAX_INSTRUCTIONS,
  NoteSchema,
  ProjectSchema,
  simulatedCredits,
  StoredConsentSchema,
  type AiHubClient,
  type ErrorCode,
  type InstructionStore,
  type LocalState,
  type Message,
  type RunEvent,
  type RunMode,
  type StateListener,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { findSample, loadSampleBytes, sampleArtifacts } from '@ai-hub/fixtures';
import type { RecordedAnswer, TaskRecord } from '@ai-hub/orchestrator';
import { NewerDatabaseError, type StateStore } from './state-store.ts';
import type { TabSignal } from './tab-signal.ts';
import { withoutRunsOf } from './workflow-store.ts';

export * from './schedule-store.ts';
export * from './state-store.ts';
export * from './tab-signal.ts';
export * from './workflow-store.ts';

/** The part of a client that only concerns data in the browser. */
export type LocalMethods = Pick<
  AiHubClient,
  | 'loadState'
  | 'saveDraft'
  | 'createProject'
  | 'deleteProject'
  | 'saveNote'
  | 'deleteNote'
  | 'deleteConversation'
  | 'setConsent'
  | 'subscribeState'
  | 'resetState'
>;

export interface LocalStateOptions<S extends LocalState> {
  readonly store: StateStore;
  /** Connects clients that share a store. Without it, nothing goes wrong, only later. */
  readonly signal?: TabSignal | undefined;
  readonly now: () => Date;
  readonly newId: () => Uuid;
  /** Undefined if the stored data is not readable. */
  readonly parse: (value: unknown) => S | undefined;
  readonly createEmpty: () => S;
  /** Called after the listeners for every state that was read or written, in order. */
  readonly onPublish: (state: S) => void;
}

export interface LocalStateService<S extends LocalState> {
  readonly methods: LocalMethods;
  /** For the client that keeps instructions in the browser. */
  readonly instructions: InstructionStore;
  readonly fail: (code: ErrorCode, humanMessage: string, retryable?: boolean) => AiHubError;
  readonly timestamp: () => string;
  /** Reads and writes run one at a time, so a slow read cannot overtake a newer state. */
  readonly enqueue: <T>(operation: () => Promise<T>) => Promise<T>;
  /** Only inside the queue. For calls that write nothing. A write compares the epoch itself. */
  readonly requireEpoch: (epoch: Uuid) => Promise<S>;
  /**
   * Only inside the queue. One transaction. `change` returns the state it was given if there is
   * nothing to write.
   */
  readonly commit: (epoch: Uuid, change: (state: S) => S) => Promise<void>;
  /** Reads the state again and publishes it. */
  readonly refresh: () => void;
  /** Stops listening to other tabs. */
  readonly close: () => void;
}

export const isStateReset = (error: unknown): boolean =>
  error instanceof AiHubError && error.data.code === 'STATE_RESET';

export const createEmptyState = (newId: () => Uuid): LocalState => ({
  schemaVersion: LOCAL_STATE_VERSION,
  epoch: newId(),
  origin: 'new',
  projects: [],
  conversations: [],
  messages: [],
  notes: [],
  citations: [],
  consents: [],
  files: [],
  artifacts: [],
  memoryRevision: 0,
  instructions: [],
  workflows: [],
  workflowRuns: [],
  schedules: [],
  occurrences: [],
  draft: { text: '', taskType: 'ask', modelId: null, editId: newId() },
  simulatedCreditBalance: simulatedCredits(0),
});

const textOf = ({ contentParts }: Message): string =>
  contentParts.map((part) => (part.type === 'text' ? part.text : '')).join('');

/** Also removes citations that no other message uses, and the workflow runs that asked there. */
export const withoutConversations = <S extends LocalState>(
  state: S,
  isDeleted: (conversation: LocalState['conversations'][number]) => boolean,
): S => {
  const deleted = new Set(state.conversations.filter(isDeleted).map(({ id }) => id));
  const messages = state.messages.filter((message) => !deleted.has(message.conversationId));
  const cited = new Set(
    messages.flatMap(({ contentParts }) =>
      contentParts.map((part) => (part.type === 'citation_ref' ? part.citationId : null)),
    ),
  );
  return {
    ...state,
    conversations: state.conversations.filter(({ id }) => !deleted.has(id)),
    messages,
    citations: state.citations.filter(({ id }) => cited.has(id)),
    workflowRuns: withoutRunsOf(state, deleted),
  };
};

/** A `clientRequestId` names one task for ever, so another one with the same ID is refused. */
export const changedRequest = (fail: LocalStateService<LocalState>['fail']): AiHubError =>
  new AiHubError({
    ...fail('INVALID_INPUT', 'clientRequestId was reused with a different payload').data,
    details: { reason: 'request_changed' },
  });

/** For notes and instructions. */
const hasMemoryConsent = ({ consents }: LocalState): boolean =>
  consents.some((c) => c.purpose === 'project_memory' && c.revokedAt === null);

const NO_MEMORY_CONSENT = 'The person has not agreed to notes and instructions';

/** Rules that need the stored state. Runs once for the estimate and again for the start. */
export const requireContext = (
  request: TaskRequest,
  state: LocalState,
  fail: LocalStateService<LocalState>['fail'],
): void => {
  const { questionId, parentId, conversationId, projectId, memoryScope, instructionId } = request;
  if (projectId && !state.projects.some(({ id }) => id === projectId)) {
    throw fail('INVALID_INPUT', 'Unknown project');
  }
  const conversation = state.conversations.find(({ id }) => id === conversationId);
  if (conversation && conversation.projectId !== (projectId ?? null)) {
    throw fail('INVALID_INPUT', 'The conversation does not belong to this project');
  }
  if (memoryScope === 'project') {
    if (!projectId) throw fail('INVALID_INPUT', 'Project memory needs a project');
    if (!hasMemoryConsent(state)) throw fail('FORBIDDEN', NO_MEMORY_CONSENT);
  }
  if (instructionId) {
    if (!hasMemoryConsent(state)) throw fail('FORBIDDEN', NO_MEMORY_CONSENT);
    if (!state.instructions.some(({ id }) => id === instructionId)) {
      throw fail('INVALID_INPUT', 'Unknown instructions');
    }
  }
  const isParent = (message: Message): boolean =>
    message.id === parentId && message.conversationId === conversationId;
  // If the whole conversation is gone, the question starts a new one, as without a parent.
  if (parentId && conversation && !state.messages.some(isParent)) {
    throw fail('INVALID_INPUT', 'The question follows a message that is not in its conversation');
  }
  if (!questionId) return;
  const question = state.messages.find(({ id }) => id === questionId);
  if (
    question?.role !== 'user' ||
    question.conversationId !== conversationId ||
    textOf(question) !== request.prompt
  ) {
    throw fail('INVALID_INPUT', 'The prompt is not the text of the stored question');
  }
};

/** Adds the question and its conversation, and clears the draft it came from. */
export const withQuestion = <S extends LocalState>(
  state: S,
  {
    questionId,
    conversationId,
    request,
    draftEditId,
    at,
  }: {
    readonly questionId: Uuid;
    readonly conversationId: Uuid;
    readonly request: TaskRequest;
    readonly draftEditId: Uuid;
    readonly at: string;
  },
): S => {
  const known = state.conversations.some(({ id }) => id === conversationId);
  const newest = state.messages.findLast((message) => message.conversationId === conversationId);
  return {
    ...state,
    conversations: known
      ? state.conversations.map((item) =>
          item.id === conversationId ? { ...item, updatedAt: at } : item,
        )
      : [
          ...state.conversations,
          {
            id: conversationId,
            projectId: request.projectId ?? null,
            title: request.prompt.slice(0, 80),
            mode: request.mode,
            createdAt: at,
            updatedAt: at,
          },
        ],
    messages: [
      ...state.messages,
      {
        id: questionId,
        conversationId,
        role: 'user',
        contentParts: [
          { type: 'text', text: request.prompt },
          ...request.attachmentIds.map((fileId) => ({ type: 'attachment_ref' as const, fileId })),
        ],
        createdAt: at,
        parentId: known && request.parentId !== undefined ? request.parentId : (newest?.id ?? null),
        modelId: null,
        mode: request.mode,
      },
    ],
    draft: state.draft.editId === draftEditId ? { ...state.draft, text: '' } : state.draft,
  };
};

/** What there is to store of a run. Only the answer of a real model can be cut off. */
export interface AnswerRecord extends Pick<TaskRecord, 'citations'> {
  answers(): readonly (RecordedAnswer & Pick<Message, 'cutOff'>)[];
}

/** Where the answers of a run belong. */
export interface AnswerPlace {
  readonly runId: Uuid;
  readonly questionId: Uuid;
  readonly conversationId: Uuid;
}

export const isAsked = ({ questionId }: AnswerPlace, { messages }: LocalState): boolean =>
  messages.some(({ id }) => id === questionId);

export const hasAnswer = (state: LocalState, { runId }: AnswerPlace): boolean =>
  state.messages.some((message) => message.runId === runId);

/**
 * Stores all answers of a run, with their sources. They go directly after the question and
 * the earlier answers to it, even if another tab added messages in between. Changes nothing
 * if there is nothing to store, if they are stored already, or if the question is gone.
 */
export const withAnswers = <S extends LocalState>(
  state: S,
  place: AnswerPlace,
  record: AnswerRecord,
  createdAt: string,
  mode: RunMode = 'mock',
): S => {
  const { questionId, runId, conversationId } = place;
  const answers = record.answers();
  if (answers.length === 0 || hasAnswer(state, place) || !isAsked(place, state)) return state;
  const last = state.messages.findLastIndex(
    ({ id, role, parentId }) =>
      id === questionId || (role === 'assistant' && parentId === questionId),
  );
  const messages = answers.map(
    ({ id, modelId, stage, contentParts, ending, charge, cutOff }): Message => ({
      id,
      conversationId,
      role: 'assistant',
      contentParts: [...contentParts],
      createdAt,
      parentId: questionId,
      modelId,
      mode,
      runId,
      ...(stage && { stage }),
      ...(ending && { ending }),
      ...(charge && { charge }),
      ...(cutOff && { cutOff }),
    }),
  );
  // The same sample source can belong to several answers.
  const added = record
    .citations()
    .filter(({ id }) => !state.citations.some((citation) => citation.id === id));
  return {
    ...state,
    messages: state.messages.toSpliced(last + 1, 0, ...messages),
    citations: [...state.citations, ...added],
  };
};

const contextOf = (events: readonly RunEvent[]) =>
  events.find((event) => event.kind === 'context.used');

/** Adds what the task was given to the stored answers of this run. */
export const withUsedContext = <S extends LocalState>(
  state: S,
  runId: Uuid,
  events: readonly RunEvent[],
): S => {
  const used = contextOf(events);
  if (!used) return state;
  const { items } = used.payload;
  return {
    ...state,
    messages: state.messages.map((message) =>
      message.runId === runId ? { ...message, usedContext: items } : message,
    ),
  };
};

/** The notes, files and instructions that a run was given. */
export const usedIn = (events: readonly RunEvent[]): readonly Uuid[] =>
  contextOf(events)?.payload.items.map(({ sourceId }) => sourceId) ?? [];

/**
 * The stored state of one browser, for every client that keeps it there. Several tabs may each
 * have one on the same store. ADR-009 describes the rules: every write is one transaction that
 * first compares the stored epoch, and the order of the commits decides every race.
 */
export const createLocalState = <S extends LocalState>(
  options: LocalStateOptions<S>,
): LocalStateService<S> => {
  const { signal: tabs, now, newId } = options;
  const listeners = new Set<StateListener>();

  const timestamp = (): string => now().toISOString();

  const fail = (code: ErrorCode, humanMessage: string, retryable = false): AiHubError =>
    new AiHubError({ code, humanMessage, requestId: newId(), retryable, details: {} });

  const translated = (error: unknown): never => {
    throw error instanceof NewerDatabaseError ? fail('APP_OUTDATED', error.message) : error;
  };
  const store: StateStore = {
    read: () => options.store.read().catch(translated),
    update: (change) => options.store.update(change).catch(translated),
  };

  const parseState = (value: unknown): S => {
    const parsed = options.parse(value);
    // Unreadable data is reported, not replaced, so nothing is lost without consent.
    if (!parsed) throw fail('VALIDATION_FAILED', 'Stored demo state is not readable');
    return parsed;
  };

  /** Everything below runs inside the queue, so states are published in the order they are read. */
  const publish = (state: S): void => {
    for (const listener of [...listeners]) listener.onState(state);
    options.onPublish(state);
  };

  let lastOperation: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = lastOperation.then(operation);
    lastOperation = result.catch(() => undefined);
    return result;
  };

  const readState = async (): Promise<S> => {
    let value = await store.read();
    if (value === undefined) {
      // The first visit, or the site data was cleared. Another tab may have been faster.
      await store.update((current) => {
        value = current ?? options.createEmpty();
        return value;
      });
      tabs?.post();
    }
    const state = parseState(value);
    publish(state);
    return state;
  };

  const requireEpoch = async (epoch: Uuid): Promise<S> => {
    const state = await readState();
    if (state.epoch !== epoch) throw fail('STATE_RESET', 'The demo data was reset');
    return state;
  };

  const commit = async (epoch: Uuid, change: (state: S) => S): Promise<void> => {
    const written: S[] = [];
    try {
      await store.update((current) => {
        const state = current === undefined ? undefined : parseState(current);
        if (state?.epoch !== epoch) throw fail('STATE_RESET', 'The demo data was reset');
        const next = change(state);
        written.push(next);
        return next === state ? current : next;
      });
    } catch (error) {
      // Shows the new state at once, even if no signal from the other tab arrived.
      if (isStateReset(error)) await readState().catch(reportReadError);
      throw error;
    }
    tabs?.post();
    for (const state of written) publish(state);
  };

  const reportReadError = (error: unknown): void => {
    for (const listener of [...listeners]) listener.onError(error);
  };

  let refreshQueued = false;
  const refresh = (): void => {
    if (refreshQueued) return;
    refreshQueued = true;
    enqueue(() => {
      refreshQueued = false;
      return readState();
    }).catch(reportReadError);
  };
  // One subscription for the life of the page, because runs need it as well as the screen.
  const unsubscribe = tabs?.subscribe(refresh);

  const methods: LocalMethods = {
    loadState: () => enqueue(readState),

    saveDraft: async ({ draft, epoch }) => {
      const parsed = DraftSchema.safeParse(draft);
      if (!parsed.success) throw fail('INVALID_INPUT', 'The draft is not valid');
      await enqueue(() => commit(epoch, (state) => ({ ...state, draft: parsed.data })));
    },

    createProject: async ({ id, title, epoch }) => {
      const at = timestamp();
      const parsed = ProjectSchema.safeParse({
        id,
        title: title.trim(),
        createdAt: at,
        updatedAt: at,
      });
      if (!parsed.success) throw fail('INVALID_INPUT', 'The project is not valid');
      let project = parsed.data;
      await enqueue(() =>
        commit(epoch, (state) => {
          const existing = state.projects.find((item) => item.id === id);
          if (!existing) return { ...state, projects: [...state.projects, project] };
          if (existing.title !== project.title) {
            throw fail('INVALID_INPUT', 'The project ID was reused with a different title');
          }
          project = existing;
          return state;
        }),
      );
      return project;
    },

    deleteProject: ({ id, epoch }) =>
      enqueue(() =>
        commit(epoch, (state) => {
          if (!state.projects.some((project) => project.id === id)) return state;
          return {
            ...withoutConversations(state, ({ projectId }) => projectId === id),
            projects: state.projects.filter((project) => project.id !== id),
            notes: state.notes.filter(({ projectId }) => projectId !== id),
          };
        }),
      ),

    saveNote: async ({ id, projectId, text, epoch }) => {
      const at = timestamp();
      const parsed = NoteSchema.safeParse({ id, projectId, text, createdAt: at, updatedAt: at });
      if (!parsed.success) throw fail('INVALID_INPUT', 'The note is not valid');
      const note = parsed.data;
      await enqueue(() =>
        commit(epoch, (state) => {
          if (!state.projects.some((project) => project.id === projectId)) {
            throw fail('INVALID_INPUT', 'Unknown project');
          }
          if (!hasMemoryConsent(state)) throw fail('FORBIDDEN', NO_MEMORY_CONSENT);
          const existing = state.notes.find((item) => item.id === id);
          if (!existing) return { ...state, notes: [...state.notes, note] };
          if (existing.projectId !== projectId) {
            throw fail('INVALID_INPUT', 'The note belongs to another project');
          }
          if (existing.text === note.text) return state;
          const changed = { ...note, createdAt: existing.createdAt };
          return {
            ...state,
            notes: state.notes.map((item) => (item === existing ? changed : item)),
          };
        }),
      );
    },

    deleteNote: ({ id, epoch }) =>
      enqueue(() =>
        commit(epoch, (state) =>
          state.notes.some((note) => note.id === id)
            ? { ...state, notes: state.notes.filter((note) => note.id !== id) }
            : state,
        ),
      ),

    deleteConversation: ({ id, epoch }) =>
      enqueue(() =>
        commit(epoch, (state) =>
          state.conversations.some((conversation) => conversation.id === id)
            ? withoutConversations(state, (conversation) => conversation.id === id)
            : state,
        ),
      ),

    setConsent: async ({ purpose, granted, consentVersion, displayedLocale, epoch }) => {
      const at = timestamp();
      const parsed = StoredConsentSchema.safeParse({
        purpose,
        consentVersion,
        displayedLocale,
        grantedAt: at,
        revokedAt: null,
      });
      if (!parsed.success) throw fail('INVALID_INPUT', 'The consent is not valid');
      await enqueue(() =>
        commit(epoch, (state) => {
          const active = state.consents.find(
            (consent) => consent.purpose === purpose && consent.revokedAt === null,
          );
          if (granted ? active?.consentVersion === consentVersion : !active) return state;
          const earlier = state.consents.map((consent) =>
            consent === active ? { ...consent, revokedAt: at } : consent,
          );
          if (granted) return { ...state, consents: [...earlier, parsed.data] };
          if (purpose !== 'project_memory') return { ...state, consents: earlier };
          return { ...state, consents: earlier, notes: [], instructions: [] };
        }),
      );
    },

    subscribeState: (listener) => {
      listeners.add(listener);
      refresh();
      return () => listeners.delete(listener);
    },

    resetState: () =>
      enqueue(async () => {
        const fresh = options.createEmpty();
        // The new epoch makes everything older invalid, so this one write is the whole reset.
        await store.update(() => fresh);
        tabs?.post();
        publish(fresh);
        return fresh;
      }),
  };

  const instructions: InstructionStore = {
    save: async ({ id, title, text, isDefault, epoch }) => {
      const at = timestamp();
      const parsed = InstructionSchema.safeParse({
        id,
        title,
        text,
        isDefault,
        createdAt: at,
        updatedAt: at,
      });
      if (!parsed.success) throw fail('INVALID_INPUT', 'The instructions are not valid');
      const saved = parsed.data;
      await enqueue(() =>
        commit(epoch, (state) => {
          if (!hasMemoryConsent(state)) throw fail('FORBIDDEN', NO_MEMORY_CONSENT);
          const existing = state.instructions.find((item) => item.id === id);
          if (!existing && state.instructions.length >= MAX_INSTRUCTIONS) {
            throw fail('QUOTA_EXCEEDED', 'There is no room for more instructions');
          }
          if (
            existing?.title === saved.title &&
            existing.text === saved.text &&
            existing.isDefault === isDefault
          ) {
            return state;
          }
          // A new default ends the old one in the same write.
          const others = state.instructions.map((item) =>
            isDefault && item.isDefault ? { ...item, isDefault: false, updatedAt: at } : item,
          );
          return {
            ...state,
            instructions: existing
              ? others.map((item) =>
                  item.id === id ? { ...saved, createdAt: existing.createdAt } : item,
                )
              : [...others, saved],
          };
        }),
      );
    },

    delete: ({ id, epoch }) =>
      enqueue(() =>
        commit(epoch, (state) =>
          state.instructions.some((item) => item.id === id)
            ? { ...state, instructions: state.instructions.filter((item) => item.id !== id) }
            : state,
        ),
      ),
  };

  return {
    methods,
    instructions,
    fail,
    timestamp,
    enqueue,
    requireEpoch,
    commit,
    refresh,
    close: () => {
      unsubscribe?.();
      listeners.clear();
    },
  };
};

/** The files of the demo, which are part of the page itself. */
export const createSampleFiles = (
  fail: LocalStateService<LocalState>['fail'],
): Pick<AiHubClient, 'listSampleArtifacts' | 'downloadSampleArtifact'> => ({
  listSampleArtifacts: async () => sampleArtifacts,

  // Also finds previews, which the list leaves out because they belong to another file.
  downloadSampleArtifact: async (artifactId) => {
    const artifact = findSample(artifactId);
    const bytes = artifact && (await loadSampleBytes(artifactId));
    if (!artifact || !bytes) throw fail('INVALID_INPUT', 'Unknown sample file');
    return { artifact, bytes };
  },
});
