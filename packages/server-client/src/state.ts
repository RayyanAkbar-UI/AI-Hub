import {
  LocalStateSchema,
  TaskRequestSchema,
  UuidSchema,
  type Library,
  type LocalState,
  type RunEvent,
  type Uuid,
} from '@ai-hub/contracts';
import { withoutConversations } from '@ai-hub/mock-client/local-state';
import { z } from 'zod';

/**
 * A task that was handed to the server and whose answers are not stored in this browser yet. It
 * is kept until they are, so that a closed page or a lost answer never hides a run that costs
 * credits.
 */
export const OpenRunSchema = z.strictObject({
  /** Its `clientRequestId` finds the run on the server, also if its answer was lost. */
  request: TaskRequestSchema,
  /** Null until the server has confirmed the run. The question is not stored before that. */
  runId: UuidSchema.nullable(),
  questionId: UuidSchema,
  /** The one of the question, once it is stored. */
  conversationId: UuidSchema,
  draftEditId: UuidSchema,
  /** A step of a workflow. If its run is deleted, nothing of it may be stored any more. */
  isStep: z.literal(true).optional(),
});
export type OpenRun = z.infer<typeof OpenRunSchema>;

/**
 * A project that the person has deleted. It is noted before the server is asked, and kept until the
 * server has confirmed it and its conversations are gone from this browser. So a closed page or a
 * lost answer never leaves one half behind.
 */
const ProjectDeletionSchema = z.strictObject({ projectId: UuidSchema });
export type ProjectDeletion = z.infer<typeof ProjectDeletionSchema>;

/**
 * What this client stores in one record: the state of the demo, the open runs and the unfinished
 * deletions. The lists of the demo that now belong to the server may hold data of an older version
 * of this page. They are never shown or sent (see `withLibrary`).
 */
const ServerStateSchema = LocalStateSchema.extend({
  runs: z.array(OpenRunSchema),
  /** Absent in data that was stored before Phase 3. */
  deletions: z.array(ProjectDeletionSchema).default([]),
});

export interface ServerState extends LocalState {
  readonly runs: readonly OpenRun[];
  readonly deletions: readonly ProjectDeletion[];
}

/**
 * The deletions in a stored record of any epoch. A record that cannot be read otherwise may still
 * name them.
 */
export const deletionsIn = (value: unknown): readonly ProjectDeletion[] =>
  z.object({ deletions: z.array(ProjectDeletionSchema) }).safeParse(value).data?.deletions ?? [];

export const parseServerState = (value: unknown): ServerState | undefined =>
  ServerStateSchema.safeParse(value).data;

export const withOpenRun = (state: ServerState, run: OpenRun): ServerState => ({
  ...state,
  runs: [...withoutOpenRun(state, run).runs, run],
});

export const withoutOpenRun = (state: ServerState, { request }: OpenRun): ServerState => {
  const isOther = (run: OpenRun): boolean =>
    run.request.clientRequestId !== request.clientRequestId;
  return state.runs.every(isOther) ? state : { ...state, runs: state.runs.filter(isOther) };
};

export const isDeleting = ({ deletions }: ServerState, id: Uuid | null): boolean =>
  deletions.some(({ projectId }) => projectId === id);

export const withDeletion = (state: ServerState, projectId: Uuid): ServerState =>
  isDeleting(state, projectId)
    ? state
    : { ...state, deletions: [...state.deletions, { projectId }] };

export const withoutDeletion = (state: ServerState, projectId: Uuid): ServerState =>
  isDeleting(state, projectId)
    ? { ...state, deletions: state.deletions.filter((one) => one.projectId !== projectId) }
    : state;

/** The server has deleted this project. Its conversations and the note about it go together. */
export const withDeletedProject = (state: ServerState, projectId: Uuid): ServerState =>
  isDeleting(state, projectId)
    ? withoutDeletion(
        withoutConversations(state, (conversation) => conversation.projectId === projectId),
        projectId,
      )
    : state;

const contextOf = (events: readonly RunEvent[]) =>
  events.find((event) => event.kind === 'context.used');

/** Adds what the task was given to the stored answers of this run. */
export const withUsedContext = (
  state: ServerState,
  runId: Uuid,
  events: readonly RunEvent[],
): ServerState => {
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

/** The notes and files that a run was given. */
export const usedIn = (events: readonly RunEvent[]): readonly Uuid[] =>
  contextOf(events)?.payload.items.map(({ sourceId }) => sourceId) ?? [];

/** Every note and file that the stored messages name. */
export const mentionedIn = ({ messages }: ServerState): readonly Uuid[] =>
  messages.flatMap(({ contentParts, usedContext }) => [
    ...contentParts.flatMap((part) => {
      if (part.type === 'artifact_ref') return [part.artifactId];
      return part.type === 'attachment_ref' ? [part.fileId] : [];
    }),
    ...(usedContext ?? []).map(({ sourceId }) => sourceId),
  ]);

/**
 * One state for the interface: conversations and the draft from this browser, everything else from
 * one library of the server.
 *
 * A project whose deletion has begun is hidden together with its conversations. If a project was
 * deleted in another browser, its conversations stay here without a project, because nobody has
 * asked to delete them.
 */
export const withLibrary = (state: ServerState, library: Library): ServerState => {
  const isShown = ({ projectId }: { readonly projectId: Uuid | null }): boolean =>
    !isDeleting(state, projectId);
  const projects = library.projects.filter(({ id }) => !isDeleting(state, id));
  const known = new Set(projects.map(({ id }) => id));
  const hidden = new Set(
    state.conversations.filter((conversation) => !isShown(conversation)).map(({ id }) => id),
  );
  return {
    ...state,
    projects,
    conversations: state.conversations
      .filter(isShown)
      .map((conversation) =>
        conversation.projectId === null || known.has(conversation.projectId)
          ? conversation
          : { ...conversation, projectId: null },
      ),
    messages:
      hidden.size === 0
        ? state.messages
        : state.messages.filter(({ conversationId }) => !hidden.has(conversationId)),
    notes: library.notes.filter(isShown),
    files: library.files.filter(isShown),
    artifacts: library.artifacts,
    consents: [
      ...state.consents.filter(({ purpose }) => purpose !== 'project_memory'),
      ...library.memoryConsents,
    ],
    memoryRevision: library.memoryRevision,
  };
};
