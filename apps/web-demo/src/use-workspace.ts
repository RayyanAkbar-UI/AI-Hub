import {
  AiHubError,
  type AiHubClient,
  type Artifact,
  type Draft,
  type ErrorCode,
  type Estimate,
  type Instruction,
  type LocalState,
  type MicroIdr,
  type Locale,
  type ModelDescriptor,
  type RunEvent,
  type SimulatedCredits,
  type StoredFile,
  type TemporaryChat,
  type Uuid,
} from '@ai-hub/contracts';
import type { PreferenceEpoch } from '@ai-hub/i18n';
import { failureOf, type Failure } from './reason-text.ts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { RunCredits, RunService, StoredSpace } from './extension.ts';
import { saveFile } from './files.ts';
import { activeConsentOf, checkRoom, CONSENT_VERSION, type UploadProblem } from './memory.ts';
import { openActionOf, type OpenAction } from './open-action.ts';
import {
  buildRealRequest,
  highestCostOf,
  realOutcomeOf,
  realReasonOf,
  type RealOutcome,
  type RealQuestion,
  type RealReason,
} from './real-answers.ts';
import { applyRunEvent, newRun, textOf, type ActiveRun } from './run-view.ts';
import {
  chosenModel,
  isSuggestionChanged,
  quoteTask,
  simulatedAmount,
  type TaskOptions,
} from './task-request.ts';
import { guardLeaving, setDraftFailed, trackSave } from './unsaved.ts';

/** The consent of the person was changed somewhere else between two steps of one action. */
class MemoryChangedError extends Error {}

export type SimpleNotice =
  | 'empty_prompt'
  | 'reset_done'
  | 'conversation_deleted'
  | 'project_created'
  | 'project_deleted'
  | 'note_saved'
  | 'note_declined'
  | 'note_deleted'
  | 'consent_withdrawn'
  | 'file_deleted'
  /** The next three are refusals of a service that stores projects itself. */
  | 'project_limit'
  | 'note_limit'
  | 'item_gone'
  | 'workflow_saved'
  | 'workflow_deleted'
  | 'workflow_limit'
  | 'workflow_unsaved'
  | 'workflow_changed'
  | 'workflow_run_limit'
  | 'schedule_saved'
  | 'schedule_deleted'
  | 'schedule_on'
  | 'schedule_off'
  | 'schedule_skipped'
  | 'schedule_unsaved'
  | 'schedule_limit'
  | 'schedule_workflow_gone'
  /** The next four are reasons why the store has refused a decision about a planned time. */
  | 'schedule_superseded'
  | 'schedule_decided'
  | 'schedule_changed'
  | 'schedule_gone'
  | 'instruction_saved'
  | 'instruction_declined'
  | 'instruction_deleted'
  | 'instruction_limit'
  | 'instruction_unsaved'
  | 'consent_kept'
  | 'temporary_ended'
  | 'exported'
  | 'export_failed'
  | 'workflow_run_deleted'
  /** The balance fell below the cost of the workflow since the person saw it. */
  | 'workflow_balance'
  /** The service did not tell the newest balance, so nothing was started. */
  | 'workflow_balance_unknown'
  /** The next three are refusals of an action that came too late for its task. */
  | 'approval_late'
  | 'pause_refused'
  | 'pause_over'
  /** The service never got the last task, which this page had begun before a reload. */
  | 'not_started';

type CancelReason = Extract<RunEvent, { kind: 'run.cancelled' }>['payload']['reason'];

/** How a run ended. `not_stored`: it was stopped, because its question could not be stored. */
export type RunEnding =
  'completed' | 'not_stored' | CancelReason | Extract<Notice, { readonly kind: 'error' }>;

/** Codes and values only. Components turn them into text in the current language. */
export type Notice =
  | { readonly kind: 'completed' | 'estimate_changed'; readonly credits: number }
  /** For a service that keeps the credits itself. Null if they cannot be read now. */
  | {
      readonly kind: 'ended';
      readonly ending: RunEnding;
      readonly credits: RunCredits | null;
      readonly openAction: OpenAction | null;
    }
  /** The end of a real answer, with its cost or why nobody knows it. Never in credits. */
  | (RealOutcome & {
      readonly kind: 'real_ended';
      /** The answer could not be stored in this browser. */
      readonly failure: Extract<Notice, { readonly kind: 'error' }> | null;
    })
  /** Nothing was sent. */
  | { readonly kind: 'real_refused'; readonly reason: RealReason }
  /** Nobody can say here whether the last real question was sent. */
  | { readonly kind: 'real_lost' }
  | { readonly kind: 'cancelled'; readonly reason: CancelReason }
  | { readonly kind: SimpleNotice }
  | { readonly kind: 'reset_elsewhere'; readonly taskStopped: boolean }
  | { readonly kind: 'downloaded'; readonly name: string }
  | { readonly kind: 'error'; readonly code: Failure | 'storage' };

export type DraftChange = Partial<Pick<Draft, 'text' | 'modelId' | 'taskType'>>;

/** The task this tab is running. Compared by identity, so late work never meets a newer task. */
interface Task {
  readonly isTemporary: boolean;
  runId: Uuid | null;
  stopRequested: boolean;
  stopping: Promise<unknown> | null;
}

export interface StartInput {
  readonly options: TaskOptions;
  readonly uiLocale: Locale;
  /** The last cost on the screen, which a start accepts. Null if there was none. */
  readonly accepted: SimulatedCredits | null;
  /** Called with the cost of exactly this task. If it is higher, the task does not start. */
  readonly onQuoted: (estimate: Estimate) => void;
  /** Asked instead of the draft, which is then not touched. */
  readonly prompt?: string;
  /** Answers this stored question, whose text is `prompt`, again. */
  readonly questionId?: Uuid;
  /** The message that a new question follows. Null for the first one of a conversation. */
  readonly parentId?: Uuid | null;
  /** Called once the task is accepted, with the conversation and question that were really used. */
  readonly onAccepted: (conversationId: Uuid, questionId: Uuid | null) => void;
  /** Called if AI Hub suggests another model by now. The task did not start. */
  readonly onSuggestionChanged?: () => void;
}

export interface RealStartInput {
  readonly question: RealQuestion;
  readonly uiLocale: Locale;
  /** Called once the question is accepted, with the new conversation that it began. */
  readonly onAccepted: (conversationId: Uuid, questionId: Uuid | null) => void;
}

export interface NoteInput {
  /** The same one for every try, so that a lost answer never makes two notes. */
  readonly id: Uuid;
  readonly projectId: Uuid;
  readonly text: string;
  /** Set if the person has just agreed in this language. */
  readonly consentLocale?: Locale | undefined;
  /** The one on the screen, like in every action below. A newer one is known here before it shows. */
  readonly memoryRevision: number;
}

export interface InstructionInput extends Pick<Instruction, 'id' | 'title' | 'text' | 'isDefault'> {
  /** As for a note. */
  readonly consentLocale?: Locale | undefined;
  readonly memoryRevision: number;
}

/** The temporary chat of this page. It is in the memory of the page and nowhere else. */
export interface TemporaryWorkspace {
  /** Null until its first question. */
  readonly chat: TemporaryChat | null;
  readonly draft: Draft;
  /** Never stores the text, unlike the draft of the other conversations. */
  readonly setDraft: (change: DraftChange) => void;
  /** Forgets it and stops its task. */
  readonly end: () => Promise<void>;
}

export interface UploadInput {
  readonly id: Uuid;
  readonly projectId: Uuid;
  readonly name: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** The one on the screen when the person chose the file. */
  readonly memoryRevision: number;
}

/** Makes one change of the stored state, and returns whether it was stored. */
export type ChangeState = (
  action: (epoch: Uuid) => Promise<unknown>,
  done: SimpleNotice | null,
  /** Refusals that mean something else here than in general. */
  refusals?: Partial<Record<ErrorCode, SimpleNotice | ((error: AiHubError) => SimpleNotice)>>,
) => Promise<boolean>;

export interface Workspace {
  /** The service keeps projects, notes and files itself, so this page offers uploads. */
  readonly canStoreFiles: boolean;
  readonly state: LocalState | null;
  /** The text on this screen. Another tab may have stored a different draft. */
  readonly draft: Draft | null;
  readonly models: readonly ModelDescriptor[];
  /** Reads the list of models again. */
  readonly reloadModels: () => Promise<readonly ModelDescriptor[]>;
  readonly samples: readonly Artifact[];
  readonly run: ActiveRun | null;
  readonly notice: Notice | null;
  readonly clearNotice: () => void;
  readonly setDraft: (change: DraftChange) => void;
  readonly start: (input: StartInput) => Promise<void>;
  /** What a real question costs at most. Fails if it may not be asked. */
  readonly quoteReal: (question: RealQuestion, uiLocale: Locale) => Promise<MicroIdr>;
  /** Sends one real question. Only after the person has accepted its highest cost. */
  readonly startReal: (input: RealStartInput) => Promise<void>;
  readonly stop: () => void;
  /** Absent if the running task cannot be paused, or if there is none. */
  readonly pausing?:
    | {
        /** The service has been asked and the task still ends its step. */
        readonly isAsked: boolean;
        readonly pause: () => Promise<void>;
        readonly resume: () => Promise<void>;
      }
    | undefined;
  readonly decide: (decision: 'approve' | 'deny') => Promise<void>;
  readonly download: (artifact: Artifact) => Promise<void>;
  readonly reset: () => Promise<void>;
  /** Shows the result of any other change of the stored state. */
  readonly change: ChangeState;
  /** The next calls return whether the change was stored. A failure is shown as a notice. */
  readonly deleteConversation: (id: Uuid) => Promise<boolean>;
  readonly createProject: (id: Uuid, title: string) => Promise<boolean>;
  /** Returns whether the project is gone from the screen. */
  readonly deleteProject: (id: Uuid) => Promise<boolean>;
  readonly saveNote: (input: NoteInput) => Promise<boolean>;
  /** Nothing is sent. If the person agreed to an earlier text, that consent stays. */
  readonly declineConsent: (declined: 'note_declined' | 'instruction_declined') => void;
  readonly deleteNote: (id: Uuid) => Promise<boolean>;
  readonly saveInstruction: (input: InstructionInput) => Promise<boolean>;
  readonly deleteInstruction: (id: Uuid) => Promise<boolean>;
  /** Tells a result that did not come from a change of the stored state. */
  readonly tell: (notice: SimpleNotice) => void;
  /** Null if this client has none. */
  readonly temporary: TemporaryWorkspace | null;
  readonly withdrawConsent: (uiLocale: Locale, memoryRevision: number) => Promise<boolean>;
  /** Stores the consent. Returns the revision that belongs to it, or null after a failure. */
  readonly allowMemory: (uiLocale: Locale, memoryRevision: number) => Promise<number | null>;
  /** Null if the file is stored. */
  readonly uploadFile: (input: UploadInput) => Promise<UploadProblem | null>;
  readonly downloadStored: (file: StoredFile) => Promise<void>;
  readonly deleteFile: (id: Uuid) => Promise<boolean>;
  /** Null if the service stores no files, or has not told it yet. */
  readonly space: StoredSpace | null;
  /** Notes and files that were deleted. Null if whatever is absent was deleted. */
  readonly gone: ReadonlySet<Uuid> | null;
  readonly downloadCreated: (artifact: Artifact) => Promise<void>;
  readonly deleteCreated: (id: Uuid) => Promise<boolean>;
}

const errorNotice = (
  error: unknown,
  fallback: 'storage' | 'unexpected',
): Extract<Notice, { readonly kind: 'error' }> => ({
  kind: 'error',
  code:
    error instanceof AiHubError
      ? failureOf(error)
      : error instanceof MemoryChangedError
        ? 'FORBIDDEN'
        : fallback,
});

/** The service refuses what comes too late as invalid. */
const lateNotice = (
  error: unknown,
  late: 'approval_late' | 'pause_refused' | 'pause_over',
): Notice =>
  error instanceof AiHubError && error.data.code === 'INVALID_INPUT'
    ? { kind: late }
    : errorNotice(error, 'unexpected');

const emptyDraft = (): Draft => ({
  editId: crypto.randomUUID(),
  text: '',
  modelId: null,
  taskType: 'ask',
});

/** What a task of the temporary chat may know: its own questions, and nothing that is stored. */
export const temporaryStateOf = (state: LocalState, chat: TemporaryChat | null): LocalState => ({
  ...state,
  conversations: chat ? [chat.conversation] : [],
  messages: chat ? [...chat.messages] : [],
  citations: chat ? [...chat.citations] : [],
  projects: [],
  notes: [],
  files: [],
  instructions: [],
  workflowRuns: [],
});

export const useWorkspace = (
  client: AiHubClient,
  /** Switches language, theme and introduction to the choices that belong to the new state. */
  adoptEpoch: (epoch: PreferenceEpoch) => void,
  service?: RunService,
): Workspace => {
  const [state, setState] = useState<LocalState | null>(null);
  const [space, setSpace] = useState<StoredSpace | null>(null);
  const [gone, setGone] = useState<ReadonlySet<Uuid> | null>(null);
  const [draft, showDraft] = useState<Draft | null>(null);
  const [models, setModels] = useState<readonly ModelDescriptor[]>([]);
  const [samples, setSamples] = useState<readonly Artifact[]>([]);
  const [run, setRun] = useState<ActiveRun | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** What is on the screen, for callbacks that outlive a render. */
  const screen = useRef<{ readonly state: LocalState; readonly draft: Draft } | null>(null);
  const activeTask = useRef<Task | null>(null);
  const [chat, setChat] = useState<TemporaryChat | null>(null);
  const [temporaryDraft, showTemporaryDraft] = useState(emptyDraft);
  /** Like `screen`, for the temporary chat. */
  const temporaryScreen = useRef<{ chat: TemporaryChat | null; draft: Draft }>({
    chat: null,
    draft: temporaryDraft,
  });
  const resetting = useRef(false);
  /** False once the workspace has left the screen, for example because the session ended. */
  const isOnScreen = useRef(false);
  /** Shown because the Windows app could not close safely. Goes once the draft is stored. */
  const closeRefused = useRef<Notice | null>(null);
  /** Set while the stored state cannot be read. Nothing may start from an old screen. */
  const readError = useRef<Notice | null>(null);

  const onState = useCallback(
    (next: LocalState): void => {
      // Together with the state, so that all on the screen is from the same library.
      setSpace(service?.space.get() ?? null);
      setGone(service?.gone.get() ?? null);
      const previous = screen.current;
      const earlierError = readError.current;
      readError.current = null;
      if (previous?.state.epoch === next.epoch) {
        screen.current = { state: next, draft: previous.draft };
        setState(next);
        setNotice((current) => (current === earlierError ? null : current));
        return;
      }

      // What was written for the old state is gone on purpose.
      setDraftFailed(false);
      const taskStopped = activeTask.current !== null;
      activeTask.current = null;
      screen.current = { state: next, draft: next.draft };
      temporaryScreen.current.draft = emptyDraft();
      // One step, so nothing of the old state is ever shown next to the new one.
      flushSync(() => {
        adoptEpoch(next);
        setState(next);
        showDraft(next.draft);
        showTemporaryDraft(temporaryScreen.current.draft);
        setRun(null);
        if (resetting.current) setNotice({ kind: 'reset_done' });
        else setNotice(previous ? { kind: 'reset_elsewhere', taskStopped } : null);
      });
    },
    [adoptEpoch, service],
  );

  useEffect(
    () =>
      client.subscribeState({
        onState,
        onError: (error) => {
          readError.current = errorNotice(error, 'storage');
          setNotice(readError.current);
        },
      }),
    [client, onState],
  );

  useEffect(() => {
    isOnScreen.current = true;
    return () => {
      isOnScreen.current = false;
    };
  }, []);

  useEffect(() => {
    let ignore = false;
    Promise.all([client.listModels(), client.listSampleArtifacts()]).then(
      ([loadedModels, loadedSamples]) => {
        if (ignore) return;
        setModels(loadedModels);
        setSamples(loadedSamples);
      },
      (error: unknown) => {
        if (!ignore) setNotice(errorNotice(error, 'unexpected'));
      },
    );
    return () => {
      ignore = true;
    };
  }, [client]);

  const temporaryChat = client.temporaryChat;
  useEffect(
    () =>
      temporaryChat?.subscribe((next) => {
        temporaryScreen.current.chat = next;
        setChat(next);
      }),
    [temporaryChat],
  );
  const changeTemporaryDraft = useCallback((next: Draft): void => {
    temporaryScreen.current.draft = next;
    showTemporaryDraft(next);
  }, []);
  const setTemporaryDraft = useCallback(
    (change: DraftChange): void =>
      changeTemporaryDraft({
        ...temporaryScreen.current.draft,
        ...change,
        editId: crypto.randomUUID(),
      }),
    [changeTemporaryDraft],
  );

  const reloadModels = useCallback(async () => {
    const loaded = await client.listModels();
    setModels(loaded);
    return loaded;
  }, [client]);

  useEffect(
    () =>
      guardLeaving((editor) => {
        if (editor) {
          setNotice({ kind: `${editor}_unsaved` });
          return;
        }
        closeRefused.current = { kind: 'error', code: 'storage' };
        setNotice(closeRefused.current);
      }),
    [],
  );

  /** Shows a notice only if the screen still belongs to the state the work began with. */
  const noticeFor = useCallback((epoch: Uuid | undefined, next: Notice): void => {
    if (screen.current?.state.epoch === epoch) setNotice(next);
  }, []);

  /** A problem with the stored data stays until it is solved. */
  const clearNotice = useCallback((): void => setNotice(readError.current), []);

  const changeDraft = useCallback((next: Draft): void => {
    if (!screen.current) return;
    screen.current = { ...screen.current, draft: next };
    showDraft(next);
  }, []);

  /** Shows an edit at once and stores it. The screen keeps it even if storing fails. */
  const setDraft = useCallback(
    (change: DraftChange): void => {
      // An edit made during this tab's own reset would be refused, so do not show it either.
      if (!screen.current || resetting.current) return;
      const { epoch } = screen.current.state;
      const next: Draft = { ...screen.current.draft, ...change, editId: crypto.randomUUID() };
      changeDraft(next);
      const isLatest = () => screen.current?.draft.editId === next.editId;
      const saving = client.saveDraft({ draft: next, epoch }).then(
        () => {
          if (!isLatest()) return;
          setDraftFailed(false);
          setNotice((current) => (current === closeRefused.current ? null : current));
        },
        (error: unknown) => {
          if (isLatest()) setDraftFailed(true);
          noticeFor(epoch, errorNotice(error, 'storage'));
        },
      );
      trackSave(saving);
    },
    [client, changeDraft, noticeFor],
  );

  const cancelTask = useCallback(
    (task: Task): void => {
      if (!task.runId || task.stopping) return;
      task.stopping = client.cancel(task.runId);
      // Reported when the task ends, so that it is not replaced by the normal notice.
      task.stopping.catch(() => undefined);
    },
    [client],
  );

  const withCredits = useCallback(
    async (runId: Uuid, ending: RunEnding, openAction: OpenAction | null): Promise<Notice> => ({
      kind: 'ended',
      ending,
      credits: (await service?.creditsOf(runId)) ?? null,
      openAction,
    }),
    [service],
  );

  /** Shows a run until it ends, and then tells how it did. */
  const follow = useCallback(
    async (
      task: Task,
      begun: ActiveRun & { readonly runId: Uuid },
      /** What was reserved for a real answer. Null for a simulated one. */
      highest: MicroIdr | null = null,
    ): Promise<void> => {
      const isCurrent = (): boolean => activeTask.current === task;
      let live: ActiveRun = begun;
      let charged = 0;
      const events: RunEvent[] = [];
      let ending: Exclude<RunEnding, 'not_stored'> = { kind: 'error', code: 'unexpected' };
      let failure: Extract<Notice, { readonly kind: 'error' }> | null = null;
      try {
        for await (const event of client.subscribe(begun.runId)) {
          if (!isCurrent()) return;
          events.push(event);
          live = applyRunEvent(live, event);
          setRun(live);
          switch (event.kind) {
            case 'usage.reported':
              charged = simulatedAmount(event.payload.usage.totalCharge);
              break;
            case 'run.completed':
              ending = 'completed';
              break;
            case 'run.cancelled':
              ending = event.payload.reason;
              break;
            case 'run.failed':
              ending = errorNotice(new AiHubError(event.payload.error), 'unexpected');
              break;
          }
        }
      } catch (error) {
        // A real answer that this browser could not store has a cost all the same.
        if (highest === null || events.length === 0) throw error;
        failure = errorNotice(error, 'storage');
      }
      try {
        // Fails if the partial answer could not be stored.
        await task.stopping;
      } catch (error) {
        failure = errorNotice(error, 'storage');
        ending = failure;
      }
      if (highest !== null) {
        const outcome = realOutcomeOf(events, { highest, wasStopped: task.stopRequested });
        if (isCurrent()) setNotice({ kind: 'real_ended', ...outcome, failure });
        return;
      }
      let outcome: Notice;
      if (service) outcome = await withCredits(begun.runId, ending, openActionOf(events));
      else if (ending === 'completed') outcome = { kind: 'completed', credits: charged };
      else if (typeof ending === 'object') outcome = ending;
      else outcome = { kind: 'cancelled', reason: ending };
      if (isCurrent()) setNotice(outcome);
    },
    [client, service, withCredits],
  );

  // Once, after the first state is on the screen.
  const isLoaded = state !== null;
  useEffect(() => {
    if (!service || !isLoaded) return;
    let ignore = false;
    const resume = async (): Promise<void> => {
      const { run: found, hasLostStart, hasLostReal } = await service.restore();
      if (ignore) return;
      if (hasLostReal) setNotice({ kind: 'real_lost' });
      else if (hasLostStart) setNotice({ kind: 'not_started' });
      // The person was faster. The run still goes on, and its answer appears when it is stored.
      if (!found || activeTask.current) return;
      const { job, modelId, questionId, highest } = found;
      const task: Task = {
        isTemporary: false,
        runId: job.id,
        stopRequested: false,
        stopping: null,
      };
      activeTask.current = task;
      const conversationId = job.conversationId ?? null;
      const mode = highest === null ? 'mock' : 'live';
      const live = {
        ...newRun(modelId, job.type, mode),
        runId: job.id,
        conversationId,
        questionId,
      };
      setRun(live);
      try {
        await follow(task, live, highest);
      } finally {
        if (activeTask.current === task) {
          activeTask.current = null;
          setRun(null);
        }
      }
    };
    resume().catch((error: unknown) => {
      if (!ignore) setNotice(errorNotice(error, 'storage'));
    });
    return () => {
      ignore = true;
    };
  }, [service, isLoaded, follow]);

  const start = useCallback(
    async ({
      options,
      uiLocale,
      accepted,
      onQuoted,
      prompt: given,
      questionId: storedId,
      parentId,
      onAccepted,
      onSuggestionChanged,
    }: StartInput): Promise<void> => {
      if (activeTask.current || resetting.current) return;
      if (readError.current) {
        setNotice(readError.current);
        // If this read succeeds, the next attempt can start.
        client.loadState().catch(() => undefined);
        return;
      }
      const isTemporary = options.isTemporary === true;
      /** The chat may have grown, or ended, since the last render. */
      const readScreen = (): { readonly state: LocalState; readonly draft: Draft } | null =>
        screen.current && isTemporary
          ? {
              state: temporaryStateOf(screen.current.state, temporaryScreen.current.chat),
              draft: temporaryScreen.current.draft,
            }
          : screen.current;
      const before = readScreen();
      if (!before) return;
      const { state: current, draft: submitted } = before;
      const { epoch } = current;
      const { model } = chosenModel(models, options.suggested?.modelId ?? submitted.modelId);
      if (!model) return;
      const prompt = (given ?? submitted.text).trim();
      if (prompt === '') {
        setNotice({ kind: 'empty_prompt' });
        return;
      }

      const task: Task = { isTemporary, runId: null, stopRequested: false, stopping: null };
      const isCurrent = (): boolean => activeTask.current === task;
      activeTask.current = task;
      setNotice(null);
      setRun(newRun(model.id, options.taskType));
      try {
        const { request, estimate, isAccepted } = await quoteTask(client, {
          epoch,
          accepted,
          task: {
            mode: client.mode,
            prompt,
            model,
            options,
            state: current,
            uiLocale,
            ...(storedId !== undefined && { questionId: storedId }),
            ...(parentId !== undefined && { parentId }),
          },
        });
        if (!isCurrent()) return;
        onQuoted(estimate);
        if (!isAccepted) {
          const credits = simulatedAmount(estimate.worstCaseCharge);
          setNotice({ kind: 'estimate_changed', credits });
          return;
        }
        const { estimateId } = estimate;
        const job = await client.startRun({
          request,
          estimateId,
          epoch,
          // An ID that no draft has, so that the unsent text stays.
          draftEditId: given === undefined ? submitted.editId : crypto.randomUUID(),
        });
        if (!isCurrent()) return;
        task.runId = job.id;
        // Text typed since the start has another edit ID and stays.
        const now = readScreen() ?? before;
        if (given === undefined && now.draft.editId === submitted.editId) {
          (isTemporary ? changeTemporaryDraft : changeDraft)({ ...now.draft, text: '' });
        }
        const conversationId = job.conversationId ?? null;
        // The service has stored the question and shown the new state before it accepts a start.
        const known = new Set(current.messages.map(({ id }) => id));
        const asked = now.state.messages.findLast(
          (message) =>
            message.role === 'user' &&
            message.conversationId === conversationId &&
            !known.has(message.id) &&
            textOf(message) === prompt,
        );
        const questionId = storedId ?? asked?.id ?? null;
        const live = {
          ...newRun(model.id, options.taskType),
          runId: job.id,
          conversationId,
          questionId,
        };
        setRun(live);
        if (conversationId) onAccepted(conversationId, questionId);
        // A stop pressed while the run was still being created applies now.
        if (task.stopRequested) cancelTask(task);

        await follow(task, live);
      } catch (error) {
        const runId = service?.runBehind(error) ?? null;
        const outcome =
          runId !== null
            ? await withCredits(runId, 'not_stored', null)
            : errorNotice(error, 'storage');
        if (isCurrent()) {
          setNotice(outcome);
          if (isSuggestionChanged(error)) onSuggestionChanged?.();
        }
      } finally {
        if (isCurrent()) {
          activeTask.current = null;
          setRun(null);
        }
      }
    },
    [client, service, models, cancelTask, changeDraft, changeTemporaryDraft, follow, withCredits],
  );

  const quoteReal = useCallback(
    async (question: RealQuestion, uiLocale: Locale): Promise<MicroIdr> => {
      const epoch = screen.current?.state.epoch;
      if (!service || epoch === undefined) throw new Error('There is nothing to ask');
      const request = buildRealRequest(question, uiLocale);
      const highest = highestCostOf(await service.real.estimate({ request, epoch }));
      if (highest === null) throw new Error('The estimate is not in real money');
      return highest;
    },
    [service],
  );

  const startReal = useCallback(
    async ({ question, uiLocale, onAccepted }: RealStartInput): Promise<void> => {
      if (!service || activeTask.current || resetting.current) return;
      if (readError.current) {
        setNotice(readError.current);
        client.loadState().catch(() => undefined);
        return;
      }
      if (!screen.current) return;
      const { state: current, draft: submitted } = screen.current;
      const { epoch } = current;
      const { prompt, modelId, accepted } = question;
      const task: Task = {
        isTemporary: false,
        runId: null,
        stopRequested: false,
        stopping: null,
      };
      const isCurrent = (): boolean => activeTask.current === task;
      activeTask.current = task;
      setNotice(null);
      const hasStopped = (): boolean => task.stopRequested;
      setRun(newRun(modelId, 'ask', 'live'));
      let isSent = false;
      try {
        let request = buildRealRequest(question, uiLocale);
        let estimate = await service.real.estimate({ request, epoch });
        let highest = highestCostOf(estimate);
        if (highest !== null && highest < accepted) {
          // Less than the person has accepted. The request names what is really reserved, so that
          // this amount is known even after the page was closed.
          request = buildRealRequest({ ...question, accepted: highest }, uiLocale);
          estimate = await service.real.estimate({ request, epoch });
          highest = highestCostOf(estimate);
        }
        if (!isCurrent()) return;
        // The service has checked this too. Without an amount in real money, nobody has accepted it.
        if (highest === null || highest > accepted) {
          setNotice({ kind: 'real_refused', reason: 'above_accepted' });
          return;
        }
        if (hasStopped()) {
          setNotice({
            kind: 'real_ended',
            ending: 'stopped',
            cost: { kind: 'none' },
            failure: null,
          });
          return;
        }
        isSent = true;
        const isDraft = submitted.text.trim() === prompt;
        const job = await service.real.start({
          request,
          estimateId: estimate.estimateId,
          epoch,
          draftEditId: isDraft ? submitted.editId : crypto.randomUUID(),
        });
        if (!isCurrent()) return;
        task.runId = job.id;
        const { state: next, draft: shown } = screen.current;
        if (isDraft && shown.editId === submitted.editId) changeDraft({ ...shown, text: '' });
        const conversationId = job.conversationId ?? null;
        // A real question is the first one of its conversation.
        const questionId =
          next.messages.find(
            (message) => message.role === 'user' && message.conversationId === conversationId,
          )?.id ?? null;
        const live = {
          ...newRun(modelId, 'ask', 'live'),
          runId: job.id,
          conversationId,
          questionId,
        };
        setRun(live);
        if (conversationId) onAccepted(conversationId, questionId);
        if (task.stopRequested) cancelTask(task);
        await follow(task, live, highest);
      } catch (error) {
        if (!isCurrent()) return;
        const reason = realReasonOf(error);
        const hasNoAnswer = error instanceof AiHubError && error.data.code === 'SERVER_FAILED';
        if (service.runBehind(error) !== null) {
          const cost = { kind: 'unclear' } as const;
          setNotice({ kind: 'real_ended', ending: 'not_stored', cost, failure: null });
        } else if (reason) setNotice({ kind: 'real_refused', reason });
        else
          setNotice(isSent && hasNoAnswer ? { kind: 'real_lost' } : errorNotice(error, 'storage'));
      } finally {
        if (isCurrent()) {
          activeTask.current = null;
          setRun(null);
        }
      }
    },
    [client, service, cancelTask, changeDraft, follow],
  );

  const stop = useCallback((): void => {
    if (!activeTask.current) return;
    activeTask.current.stopRequested = true;
    cancelTask(activeTask.current);
  }, [cancelTask]);

  const endTemporary = useCallback(async (): Promise<void> => {
    // Its task reports nothing any more. The service stops it.
    if (activeTask.current?.isTemporary) {
      activeTask.current = null;
      setRun(null);
    }
    changeTemporaryDraft(emptyDraft());
    const epoch = screen.current?.state.epoch;
    const ending = temporaryChat?.end();
    // The chat is gone from this page at once, whatever the service answers later.
    setNotice(readError.current ?? { kind: 'temporary_ended' });
    try {
      await ending;
    } catch (error) {
      noticeFor(epoch, errorNotice(error, 'unexpected'));
    }
  }, [temporaryChat, changeTemporaryDraft, noticeFor]);
  const temporary = useMemo(
    (): TemporaryWorkspace | null =>
      temporaryChat
        ? { chat, draft: temporaryDraft, setDraft: setTemporaryDraft, end: endTemporary }
        : null,
    [temporaryChat, chat, temporaryDraft, setTemporaryDraft, endTemporary],
  );

  const approval = run?.approval ?? null;
  const decide = useCallback(
    async (decision: 'approve' | 'deny'): Promise<void> => {
      const runId = activeTask.current?.runId;
      const epoch = screen.current?.state.epoch;
      if (!runId || !approval) return;
      try {
        // The dialog closes when the service reports the decision.
        await client.decideApproval({ runId, toolCallId: approval.toolCallId, decision });
      } catch (error) {
        noticeFor(epoch, lateNotice(error, 'approval_late'));
      }
    },
    [client, approval, noticeFor],
  );

  const [askedPause, setAskedPause] = useState<Uuid | null>(null);
  const runId = run?.runId ?? null;
  const canPause =
    client.pause !== undefined &&
    client.resume !== undefined &&
    (run?.taskType === 'research' || run?.taskType === 'agent');
  const pausing = useMemo((): Workspace['pausing'] => {
    if (!canPause || runId === null) return undefined;
    const send = async (
      action: () => Promise<unknown> | undefined,
      late: 'pause_refused' | 'pause_over',
    ): Promise<void> => {
      const epoch = screen.current?.state.epoch;
      setNotice(readError.current);
      try {
        await action();
      } catch (error) {
        // A task that has ended meanwhile says so itself.
        if (activeTask.current?.runId === runId) noticeFor(epoch, lateNotice(error, late));
      }
    };
    return {
      isAsked: askedPause === runId,
      // The service answers when the task stands still.
      pause: async () => {
        setAskedPause(runId);
        await send(() => client.pause?.(runId), 'pause_refused');
        setAskedPause((current) => (current === runId ? null : current));
      },
      resume: () => send(() => client.resume?.(runId), 'pause_over'),
    };
  }, [client, canPause, runId, askedPause, noticeFor]);

  const download = useCallback(
    async (artifact: Artifact): Promise<void> => {
      const epoch = screen.current?.state.epoch;
      try {
        const file = await client.downloadSampleArtifact(artifact.id);
        saveFile(file.artifact.displayName, file.artifact.mime, file.bytes);
        noticeFor(epoch, { kind: 'downloaded', name: file.artifact.displayName });
      } catch (error) {
        noticeFor(epoch, errorNotice(error, 'unexpected'));
      }
    },
    [client, noticeFor],
  );

  const reset = useCallback(async (): Promise<void> => {
    if (activeTask.current || resetting.current) return;
    resetting.current = true;
    try {
      // The new state arrives through the subscription, like every other change.
      const saving = client.resetState();
      // Whoever closes the page before the data is gone would find it again on the next start.
      trackSave(saving);
      await saving;
    } catch (error) {
      setNotice(errorNotice(error, 'storage'));
    } finally {
      resetting.current = false;
    }
  }, [client]);

  /** One change of the stored state, bound to the state on the screen. */
  const change = useCallback<ChangeState>(
    async (action, done, refusals = {}) => {
      if (!screen.current || resetting.current) return false;
      const { epoch } = screen.current.state;
      setNotice(readError.current);
      try {
        const saving = action(epoch);
        trackSave(saving);
        await saving;
        if (done && screen.current.state.epoch === epoch) {
          // If the change also ended a running task, that message says more.
          setNotice((current) =>
            current?.kind === 'cancelled' ||
            current?.kind === 'ended' ||
            current?.kind === 'real_ended'
              ? current
              : { kind: done },
          );
        }
        return true;
      } catch (error) {
        const known = error instanceof AiHubError ? refusals[error.data.code] : undefined;
        const refusal =
          typeof known === 'function' && error instanceof AiHubError ? known(error) : known;
        noticeFor(
          epoch,
          typeof refusal === 'string' ? { kind: refusal } : errorNotice(error, 'storage'),
        );
        return false;
      }
    },
    [noticeFor],
  );

  const deleteConversation = useCallback(
    (id: Uuid) =>
      change((epoch) => client.deleteConversation({ id, epoch }), 'conversation_deleted'),
    [client, change],
  );
  const files = client.files;
  const canStoreFiles = files !== undefined;
  const createProject = useCallback(
    (id: Uuid, title: string) =>
      change(
        (epoch) => client.createProject({ id, title, epoch }),
        'project_created',
        canStoreFiles ? { QUOTA_EXCEEDED: 'project_limit' } : {},
      ),
    [client, change, canStoreFiles],
  );
  const deleteProject = useCallback(
    async (id: Uuid): Promise<boolean> => {
      const isDeleted = await change(
        (epoch) => client.deleteProject({ id, epoch }),
        'project_deleted',
      );
      if (isDeleted) return true;
      const isGone = screen.current?.state.projects.every((project) => project.id !== id) ?? false;
      // The service goes on with it, and the banner says so.
      if (isGone && canStoreFiles) {
        setNotice((current) =>
          current?.kind === 'error' && current.code === 'SERVER_FAILED' ? null : current,
        );
      }
      return isGone;
    },
    [client, change, canStoreFiles],
  );
  /** Only inside `change`. Returns the revision of the consent that was just stored. */
  const storeConsent = useCallback(
    async (
      epoch: Uuid,
      granted: boolean,
      displayedLocale: Locale,
      before: number,
    ): Promise<number> => {
      await client.setConsent({
        purpose: 'project_memory',
        granted,
        consentVersion: CONSENT_VERSION[canStoreFiles ? 'server' : 'demo'],
        displayedLocale,
        memoryRevision: before,
        epoch,
      });
      // The service has shown the new state before it answers. If somebody has decided again since
      // then, what follows would belong to a consent that the person has not seen.
      const after = screen.current?.state.memoryRevision ?? 0;
      if (granted && canStoreFiles && after !== before + 1) throw new MemoryChangedError();
      return after;
    },
    [client, canStoreFiles],
  );
  const saveNote = useCallback(
    ({ id, projectId, text, consentLocale, memoryRevision: shown }: NoteInput) =>
      change(
        async (epoch) => {
          const memoryRevision = consentLocale
            ? await storeConsent(epoch, true, consentLocale, shown)
            : shown;
          await client.saveNote({ id, projectId, text, memoryRevision, epoch });
        },
        'note_saved',
        canStoreFiles ? { QUOTA_EXCEEDED: 'note_limit', INVALID_INPUT: 'item_gone' } : {},
      ),
    [client, change, storeConsent, canStoreFiles],
  );
  const declineConsent = useCallback((declined: 'note_declined' | 'instruction_declined'): void => {
    const isKept = screen.current && activeConsentOf(screen.current.state);
    setNotice({ kind: isKept ? 'consent_kept' : declined });
  }, []);
  const deleteNote = useCallback(
    (id: Uuid) =>
      change(
        (epoch) => client.deleteNote({ id, epoch }),
        'note_deleted',
        canStoreFiles ? { INVALID_INPUT: 'item_gone' } : {},
      ),
    [client, change, canStoreFiles],
  );
  const withdrawConsent = useCallback(
    (uiLocale: Locale, memoryRevision: number) =>
      change((epoch) => storeConsent(epoch, false, uiLocale, memoryRevision), 'consent_withdrawn'),
    [change, storeConsent],
  );
  const saveInstruction = useCallback(
    ({ id, title, text, isDefault, consentLocale, memoryRevision: shown }: InstructionInput) =>
      change(
        async (epoch) => {
          const memoryRevision = consentLocale
            ? await storeConsent(epoch, true, consentLocale, shown)
            : shown;
          await client.instructions?.save({ id, title, text, isDefault, memoryRevision, epoch });
        },
        'instruction_saved',
        { QUOTA_EXCEEDED: 'instruction_limit', INVALID_INPUT: 'item_gone' },
      ),
    [client, change, storeConsent],
  );
  const deleteInstruction = useCallback(
    (id: Uuid) =>
      change(async (epoch) => client.instructions?.delete({ id, epoch }), 'instruction_deleted'),
    [client, change],
  );
  const tell = useCallback((kind: SimpleNotice): void => setNotice({ kind }), []);
  const allowMemory = useCallback(
    async (uiLocale: Locale, memoryRevision: number): Promise<number | null> => {
      let revision: number | null = null;
      await change(async (epoch) => {
        revision = await storeConsent(epoch, true, uiLocale, memoryRevision);
      }, null);
      return revision;
    },
    [change, storeConsent],
  );
  const uploadFile = useCallback(
    async (input: UploadInput): Promise<UploadProblem | null> => {
      if (!files || !screen.current || resetting.current) return 'unexpected';
      const { state: current } = screen.current;
      const roomFor = (state: LocalState): UploadProblem | null =>
        checkRoom(state, input.projectId, input.bytes.length, service?.space.get() ?? null);
      const problem = roomFor(current);
      if (problem) return problem;
      try {
        const saving = files.upload({ ...input, epoch: current.epoch });
        trackSave(saving);
        await saving;
        return null;
      } catch (error) {
        if (!(error instanceof AiHubError)) return 'unexpected';
        const { code } = error.data;
        if (code !== 'QUOTA_EXCEEDED') return failureOf(error);
        // Filled from somewhere else. The state on the screen is the one after the refusal.
        return roomFor(screen.current.state) ?? 'room';
      }
    },
    [files, service],
  );
  /** Hands an upload or a created file to the browser. */
  const deliver = useCallback(
    async (
      displayName: string,
      load: () => Promise<{ readonly bytes: Uint8Array<ArrayBuffer> }>,
    ): Promise<void> => {
      const epoch = screen.current?.state.epoch;
      try {
        const { bytes } = await load();
        // Nobody gets a file after the workspace has left the screen or was emptied.
        if (!isOnScreen.current || screen.current?.state.epoch !== epoch) return;
        // A type that no browser opens by itself, whatever is in the file.
        saveFile(displayName, 'application/octet-stream', bytes);
        noticeFor(epoch, { kind: 'downloaded', name: displayName });
      } catch (error) {
        const isGone = error instanceof AiHubError && error.data.code === 'INVALID_INPUT';
        noticeFor(epoch, isGone ? { kind: 'item_gone' } : errorNotice(error, 'unexpected'));
      }
    },
    [noticeFor],
  );
  const downloadStored = useCallback(
    async ({ id, displayName }: StoredFile): Promise<void> => {
      if (files) await deliver(displayName, () => files.download(id));
    },
    [files, deliver],
  );
  const downloadCreated = useCallback(
    async ({ id, displayName }: Artifact): Promise<void> => {
      if (files) await deliver(displayName, () => files.downloadArtifact(id));
    },
    [files, deliver],
  );
  const deleteCreated = useCallback(
    (id: Uuid) =>
      change(async (epoch) => files?.deleteArtifact({ id, epoch }), 'file_deleted', {
        INVALID_INPUT: 'item_gone',
      }),
    [files, change],
  );
  const deleteFile = useCallback(
    (id: Uuid) =>
      change(async (epoch) => files?.delete({ id, epoch }), 'file_deleted', {
        INVALID_INPUT: 'item_gone',
      }),
    [files, change],
  );

  return {
    canStoreFiles,
    state,
    draft,
    models,
    reloadModels,
    samples,
    run,
    notice,
    clearNotice,
    setDraft,
    start,
    quoteReal,
    startReal,
    stop,
    pausing,
    decide,
    download,
    reset,
    change,
    deleteConversation,
    createProject,
    deleteProject,
    saveNote,
    declineConsent,
    deleteNote,
    saveInstruction,
    deleteInstruction,
    tell,
    temporary,
    withdrawConsent,
    allowMemory,
    uploadFile,
    downloadStored,
    deleteFile,
    space,
    gone,
    downloadCreated,
    deleteCreated,
  };
};
