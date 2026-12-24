import {
  AiHubError,
  type AiHubClient,
  type Artifact,
  type Draft,
  type ErrorCode,
  type Estimate,
  type LocalState,
  type Locale,
  type ModelDescriptor,
  type RunEvent,
  type SimulatedCredits,
  type Uuid,
} from '@ai-hub/contracts';
import type { PreferenceEpoch } from '@ai-hub/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { RunCredits, RunService } from './extension.ts';
import { saveFile } from './files.ts';
import { applyRunEvent, newRun, textOf, type ActiveRun } from './run-view.ts';
import { chosenModel, quoteTask, simulatedAmount, type TaskOptions } from './task-request.ts';
import { guardLeaving, setDraftFailed, trackSave } from './unsaved.ts';

/** Stored with a consent. Change it whenever the meaning of the consent text changes. */
const CONSENT_VERSION = 'project-memory-1';

type SimpleNotice =
  | 'empty_prompt'
  | 'reset_done'
  | 'conversation_deleted'
  | 'project_created'
  | 'project_deleted'
  | 'note_saved'
  | 'note_declined'
  | 'note_deleted'
  | 'consent_withdrawn'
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
      /** The person approved an action, but the run ended before it happened. */
      readonly hasMissedAction: boolean;
    }
  | { readonly kind: 'cancelled'; readonly reason: CancelReason }
  | { readonly kind: SimpleNotice }
  | { readonly kind: 'reset_elsewhere'; readonly taskStopped: boolean }
  | { readonly kind: 'downloaded'; readonly name: string }
  | { readonly kind: 'error'; readonly code: ErrorCode | 'storage' | 'unexpected' };

export type DraftChange = Partial<Pick<Draft, 'text' | 'modelId' | 'taskType'>>;

/** The task this tab is running. Compared by identity, so late work never meets a newer task. */
interface Task {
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
}

export interface Workspace {
  readonly state: LocalState | null;
  /** The text on this screen. Another tab may have stored a different draft. */
  readonly draft: Draft | null;
  readonly models: readonly ModelDescriptor[];
  readonly samples: readonly Artifact[];
  readonly run: ActiveRun | null;
  readonly notice: Notice | null;
  readonly clearNotice: () => void;
  readonly setDraft: (change: DraftChange) => void;
  readonly start: (input: StartInput) => Promise<void>;
  readonly stop: () => void;
  readonly decide: (decision: 'approve' | 'deny') => Promise<void>;
  readonly download: (artifact: Artifact) => Promise<void>;
  readonly reset: () => Promise<void>;
  /** The next calls return whether the change was stored. A failure is shown as a notice. */
  readonly deleteConversation: (id: Uuid) => Promise<boolean>;
  readonly createProject: (id: Uuid, title: string) => Promise<boolean>;
  readonly deleteProject: (id: Uuid) => Promise<boolean>;
  /** `consentLocale` is set if the person has just agreed in this language. */
  readonly saveNote: (projectId: Uuid, text: string, consentLocale?: Locale) => Promise<boolean>;
  readonly declineNote: () => void;
  readonly deleteNote: (id: Uuid) => Promise<boolean>;
  readonly withdrawConsent: (uiLocale: Locale) => Promise<boolean>;
}

const errorNotice = (
  error: unknown,
  fallback: 'storage' | 'unexpected',
): Extract<Notice, { readonly kind: 'error' }> => ({
  kind: 'error',
  code: error instanceof AiHubError ? error.data.code : fallback,
});

export const useWorkspace = (
  client: AiHubClient,
  /** Switches language, theme and introduction to the choices that belong to the new state. */
  adoptEpoch: (epoch: PreferenceEpoch) => void,
  service?: RunService,
): Workspace => {
  const [state, setState] = useState<LocalState | null>(null);
  const [draft, showDraft] = useState<Draft | null>(null);
  const [models, setModels] = useState<readonly ModelDescriptor[]>([]);
  const [samples, setSamples] = useState<readonly Artifact[]>([]);
  const [run, setRun] = useState<ActiveRun | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** What is on the screen, for callbacks that outlive a render. */
  const screen = useRef<{ readonly state: LocalState; readonly draft: Draft } | null>(null);
  const activeTask = useRef<Task | null>(null);
  const resetting = useRef(false);
  /** Shown because the Windows app could not close safely. Goes once the draft is stored. */
  const closeRefused = useRef<Notice | null>(null);
  /** Set while the stored state cannot be read. Nothing may start from an old screen. */
  const readError = useRef<Notice | null>(null);

  const onState = useCallback(
    (next: LocalState): void => {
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
      // One step, so nothing of the old state is ever shown next to the new one.
      flushSync(() => {
        adoptEpoch(next);
        setState(next);
        showDraft(next.draft);
        setRun(null);
        if (resetting.current) setNotice({ kind: 'reset_done' });
        else setNotice(previous ? { kind: 'reset_elsewhere', taskStopped } : null);
      });
    },
    [adoptEpoch],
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

  useEffect(
    () =>
      guardLeaving(() => {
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
    async (runId: Uuid, ending: RunEnding, hasMissedAction: boolean): Promise<Notice> => ({
      kind: 'ended',
      ending,
      credits: (await service?.creditsOf(runId)) ?? null,
      hasMissedAction,
    }),
    [service],
  );

  /** Shows a run until it ends, and then tells how it did. */
  const follow = useCallback(
    async (task: Task, begun: ActiveRun & { readonly runId: Uuid }): Promise<void> => {
      const isCurrent = (): boolean => activeTask.current === task;
      let live: ActiveRun = begun;
      let charged = 0;
      let approved: Uuid | null = null;
      let ending: Exclude<RunEnding, 'not_stored'> = { kind: 'error', code: 'unexpected' };
      for await (const event of client.subscribe(begun.runId)) {
        if (!isCurrent()) return;
        live = applyRunEvent(live, event);
        setRun(live);
        switch (event.kind) {
          case 'usage.reported':
            charged = simulatedAmount(event.payload.usage.totalCharge);
            break;
          case 'tool.decided':
            if (event.payload.outcome === 'approved') approved = event.payload.toolCallId;
            break;
          case 'tool.progress': {
            const { toolCallId, completedSteps, totalSteps } = event.payload;
            const isDone = completedSteps !== null && completedSteps === totalSteps;
            if (isDone && toolCallId === approved) approved = null;
            break;
          }
          case 'run.completed':
            ending = 'completed';
            break;
          case 'run.cancelled':
            ending = event.payload.reason;
            break;
          case 'run.failed':
            ending = { kind: 'error', code: event.payload.error.code };
            break;
        }
      }
      try {
        // Fails if the partial answer could not be stored.
        await task.stopping;
      } catch (error) {
        ending = errorNotice(error, 'storage');
      }
      let outcome: Notice;
      if (service) outcome = await withCredits(begun.runId, ending, approved !== null);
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
      const { run: found, hasLostStart } = await service.restore();
      if (ignore) return;
      if (hasLostStart) setNotice({ kind: 'not_started' });
      // The person was faster. The run still goes on, and its answer appears when it is stored.
      if (!found || activeTask.current) return;
      const { job, modelId, questionId } = found;
      const task: Task = { runId: job.id, stopRequested: false, stopping: null };
      activeTask.current = task;
      const conversationId = job.conversationId ?? null;
      const live = { ...newRun(modelId), runId: job.id, conversationId, questionId };
      setRun(live);
      try {
        await follow(task, live);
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
    }: StartInput): Promise<void> => {
      if (activeTask.current || resetting.current) return;
      if (readError.current) {
        setNotice(readError.current);
        // If this read succeeds, the next attempt can start.
        client.loadState().catch(() => undefined);
        return;
      }
      if (!screen.current) return;
      const { state: current, draft: submitted } = screen.current;
      const { epoch } = current;
      const { model } = chosenModel(models, submitted.modelId);
      if (!model) return;
      const prompt = (given ?? submitted.text).trim();
      if (prompt === '') {
        setNotice({ kind: 'empty_prompt' });
        return;
      }

      const task: Task = { runId: null, stopRequested: false, stopping: null };
      const isCurrent = (): boolean => activeTask.current === task;
      activeTask.current = task;
      setNotice(null);
      setRun(newRun(model.id));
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
        if (given === undefined && screen.current.draft.editId === submitted.editId) {
          changeDraft({ ...screen.current.draft, text: '' });
        }
        const conversationId = job.conversationId ?? null;
        // The service has stored the question and shown the new state before it accepts a start.
        const known = new Set(current.messages.map(({ id }) => id));
        const asked = screen.current.state.messages.findLast(
          (message) =>
            message.role === 'user' &&
            message.conversationId === conversationId &&
            !known.has(message.id) &&
            textOf(message) === prompt,
        );
        const questionId = storedId ?? asked?.id ?? null;
        const live = { ...newRun(model.id), runId: job.id, conversationId, questionId };
        setRun(live);
        if (conversationId) onAccepted(conversationId, questionId);
        // A stop pressed while the run was still being created applies now.
        if (task.stopRequested) cancelTask(task);

        await follow(task, live);
      } catch (error) {
        const runId = service?.runBehind(error) ?? null;
        const outcome =
          runId !== null
            ? await withCredits(runId, 'not_stored', false)
            : errorNotice(error, 'storage');
        if (isCurrent()) setNotice(outcome);
      } finally {
        if (isCurrent()) {
          activeTask.current = null;
          setRun(null);
        }
      }
    },
    [client, service, models, cancelTask, changeDraft, follow, withCredits],
  );

  const stop = useCallback((): void => {
    if (!activeTask.current) return;
    activeTask.current.stopRequested = true;
    cancelTask(activeTask.current);
  }, [cancelTask]);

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
        noticeFor(epoch, errorNotice(error, 'unexpected'));
      }
    },
    [client, approval, noticeFor],
  );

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
  const change = useCallback(
    async (action: (epoch: Uuid) => Promise<unknown>, done: SimpleNotice): Promise<boolean> => {
      if (!screen.current || resetting.current) return false;
      const { epoch } = screen.current.state;
      setNotice(readError.current);
      try {
        const saving = action(epoch);
        trackSave(saving);
        await saving;
        if (screen.current.state.epoch === epoch) {
          // If the change also ended a running task, that message says more.
          setNotice((current) =>
            current?.kind === 'cancelled' || current?.kind === 'ended' ? current : { kind: done },
          );
        }
        return true;
      } catch (error) {
        noticeFor(epoch, errorNotice(error, 'storage'));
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
  const createProject = useCallback(
    (id: Uuid, title: string) =>
      change((epoch) => client.createProject({ id, title, epoch }), 'project_created'),
    [client, change],
  );
  const deleteProject = useCallback(
    (id: Uuid) => change((epoch) => client.deleteProject({ id, epoch }), 'project_deleted'),
    [client, change],
  );
  const saveNote = useCallback(
    (projectId: Uuid, text: string, consentLocale?: Locale) =>
      change(async (epoch) => {
        if (consentLocale) {
          await client.setConsent({
            purpose: 'project_memory',
            granted: true,
            consentVersion: CONSENT_VERSION,
            displayedLocale: consentLocale,
            epoch,
          });
        }
        await client.saveNote({ id: crypto.randomUUID(), projectId, text, epoch });
      }, 'note_saved'),
    [client, change],
  );
  const declineNote = useCallback((): void => setNotice({ kind: 'note_declined' }), []);
  const deleteNote = useCallback(
    (id: Uuid) => change((epoch) => client.deleteNote({ id, epoch }), 'note_deleted'),
    [client, change],
  );
  const withdrawConsent = useCallback(
    (uiLocale: Locale) =>
      change(
        (epoch) =>
          client.setConsent({
            purpose: 'project_memory',
            granted: false,
            consentVersion: CONSENT_VERSION,
            displayedLocale: uiLocale,
            epoch,
          }),
        'consent_withdrawn',
      ),
    [client, change],
  );

  return {
    state,
    draft,
    models,
    samples,
    run,
    notice,
    clearNotice,
    setDraft,
    start,
    stop,
    decide,
    download,
    reset,
    deleteConversation,
    createProject,
    deleteProject,
    saveNote,
    declineNote,
    deleteNote,
    withdrawConsent,
  };
};
