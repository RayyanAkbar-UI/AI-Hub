import {
  AiHubError,
  type AiHubClient,
  type Artifact,
  type Charge,
  type Draft,
  type ErrorCode,
  type LocalState,
  type Locale,
  type ModelDescriptor,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import type { PreferenceEpoch } from '@ai-hub/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

const MAX_OUTPUT_TOKENS = 512;

/** Codes and values only. Components turn them into text in the current language. */
export type Notice =
  | { readonly kind: 'completed'; readonly credits: number }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'empty_prompt' }
  | { readonly kind: 'reset_done' }
  | { readonly kind: 'reset_elsewhere'; readonly taskStopped: boolean }
  | { readonly kind: 'downloaded'; readonly name: string }
  | { readonly kind: 'error'; readonly code: ErrorCode | 'storage' | 'unexpected' };

export interface ActiveRun {
  /** ID of the answer that is being written. Null until its first text arrives. */
  readonly messageId: Uuid | null;
  readonly text: string;
}

export type DraftChange = Partial<Pick<Draft, 'text' | 'modelId'>>;

/** The task this tab is running. Compared by identity, so late work never meets a newer task. */
interface Task {
  runId: Uuid | null;
  stopRequested: boolean;
  stopping: Promise<unknown> | null;
}

export interface Workspace {
  readonly state: LocalState | null;
  /** The text on this screen. Another tab may have stored a different draft. */
  readonly draft: Draft | null;
  readonly models: readonly ModelDescriptor[];
  readonly samples: readonly Artifact[];
  readonly run: ActiveRun | null;
  readonly notice: Notice | null;
  readonly setDraft: (change: DraftChange) => void;
  readonly start: (uiLocale: Locale) => Promise<void>;
  readonly stop: () => void;
  readonly download: (artifact: Artifact) => Promise<void>;
  readonly reset: () => Promise<void>;
}

const errorNotice = (error: unknown, fallback: 'storage' | 'unexpected'): Notice => ({
  kind: 'error',
  code: error instanceof AiHubError ? error.data.code : fallback,
});

const simulatedAmount = (charge: Charge): number =>
  charge.kind === 'simulated' ? charge.simulatedCredits : 0;

const saveFile = (name: string, mime: string, bytes: Uint8Array<ArrayBuffer>): void => {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // The browser reads the blob after this task, so release it later.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

export const useWorkspace = (
  client: AiHubClient,
  /** Switches language and theme to the choices that belong to the new state. */
  adoptEpoch: (epoch: PreferenceEpoch) => void,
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

  /** Shows a notice only if the screen still belongs to the state the work began with. */
  const noticeFor = useCallback((epoch: Uuid | undefined, next: Notice): void => {
    if (screen.current?.state.epoch === epoch) setNotice(next);
  }, []);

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
      client.saveDraft({ draft: next, epoch }).catch((error: unknown) => {
        noticeFor(epoch, errorNotice(error, 'storage'));
      });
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

  const start = useCallback(
    async (uiLocale: Locale): Promise<void> => {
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
      const model = models.find(({ id }) => id === submitted.modelId) ?? models[0];
      if (!model) return;
      const prompt = submitted.text.trim();
      if (prompt === '') {
        setNotice({ kind: 'empty_prompt' });
        return;
      }

      const task: Task = { runId: null, stopRequested: false, stopping: null };
      const isCurrent = (): boolean => activeTask.current === task;
      activeTask.current = task;
      setNotice(null);
      setRun({ messageId: null, text: '' });
      try {
        const request: TaskRequest = {
          clientRequestId: crypto.randomUUID(),
          conversationId: current.conversations.at(-1)?.id ?? crypto.randomUUID(),
          modelId: model.id,
          mode: client.mode,
          taskType: 'ask',
          prompt,
          attachmentIds: [],
          memoryScope: 'none',
          maxCharge: {
            kind: 'simulated',
            simulatedCredits: current.simulatedCreditBalance,
          },
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          toolPolicy: { allowedCapabilities: [], requireApproval: true },
          language: { uiLocale, responseLanguage: 'auto' },
        };
        const { estimateId } = await client.estimate({ request, epoch });
        const job = await client.startRun({
          request,
          estimateId,
          epoch,
          draftEditId: submitted.editId,
        });
        if (!isCurrent()) return;
        task.runId = job.id;
        // Text typed since the start has another edit ID and stays.
        if (screen.current.draft.editId === submitted.editId) {
          changeDraft({ ...screen.current.draft, text: '' });
        }
        // A stop pressed while the run was still being created applies now.
        if (task.stopRequested) cancelTask(task);

        let text = '';
        let charged = 0;
        let outcome: Notice = { kind: 'error', code: 'unexpected' };
        for await (const event of client.subscribe(job.id)) {
          if (!isCurrent()) return;
          if (event.kind === 'text.delta') {
            text += event.payload.text;
            setRun({ messageId: event.payload.messageId, text });
          } else if (event.kind === 'usage.reported') {
            charged = simulatedAmount(event.payload.usage.totalCharge);
          } else if (event.kind === 'run.completed') {
            outcome = { kind: 'completed', credits: charged };
          } else if (event.kind === 'run.cancelled') {
            outcome = { kind: 'cancelled' };
          } else if (event.kind === 'run.failed') {
            outcome = { kind: 'error', code: event.payload.error.code };
          }
        }
        try {
          // Fails if the partial answer could not be stored.
          await task.stopping;
        } catch (error) {
          outcome = errorNotice(error, 'storage');
        }
        if (isCurrent()) setNotice(outcome);
      } catch (error) {
        if (isCurrent()) setNotice(errorNotice(error, 'storage'));
      } finally {
        if (isCurrent()) {
          activeTask.current = null;
          setRun(null);
        }
      }
    },
    [client, models, cancelTask, changeDraft],
  );

  const stop = useCallback((): void => {
    if (!activeTask.current) return;
    activeTask.current.stopRequested = true;
    cancelTask(activeTask.current);
  }, [cancelTask]);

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
      await client.resetState();
    } catch (error) {
      setNotice(errorNotice(error, 'storage'));
    } finally {
      resetting.current = false;
    }
  }, [client]);

  return { state, draft, models, samples, run, notice, setDraft, start, stop, download, reset };
};
