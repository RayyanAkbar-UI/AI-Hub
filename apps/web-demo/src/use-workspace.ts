import {
  AiHubError,
  type AiHubClient,
  type Artifact,
  type Charge,
  type ErrorCode,
  type LocalState,
  type LocalStatePatch,
  type Locale,
  type Message,
  type ModelDescriptor,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';

const MAX_OUTPUT_TOKENS = 512;

/** Codes and values only. Components turn them into text in the current language. */
export type Notice =
  | { readonly kind: 'completed'; readonly credits: number }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'empty_prompt' }
  | { readonly kind: 'reset_done' }
  | { readonly kind: 'downloaded'; readonly name: string }
  | { readonly kind: 'error'; readonly code: ErrorCode | 'storage' | 'unexpected' };

export interface ActiveRun {
  readonly id: Uuid | null;
  readonly text: string;
}

export interface Workspace {
  readonly state: LocalState | null;
  readonly models: readonly ModelDescriptor[];
  readonly samples: readonly Artifact[];
  readonly run: ActiveRun | null;
  readonly notice: Notice | null;
  readonly setDraft: (draft: Partial<LocalState['draft']>) => void;
  readonly start: (uiLocale: Locale) => Promise<void>;
  readonly stop: () => void;
  readonly download: (artifact: Artifact) => Promise<void>;
  readonly reset: () => Promise<boolean>;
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

export const useWorkspace = (client: AiHubClient): Workspace => {
  const [state, setState] = useState<LocalState | null>(null);
  const [models, setModels] = useState<readonly ModelDescriptor[]>([]);
  const [samples, setSamples] = useState<readonly Artifact[]>([]);
  const [run, setRun] = useState<ActiveRun | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** Latest state for callbacks that outlive a render, such as a streaming run. */
  const latest = useRef<LocalState | null>(null);
  /** True during a run or a reset. Neither may start while the other is active. */
  const busy = useRef(false);
  const resetting = useRef(false);
  const activeRunId = useRef<Uuid | null>(null);
  const stopRequested = useRef(false);

  const show = useCallback((next: LocalState) => {
    latest.current = next;
    setState(next);
  }, []);

  useEffect(() => {
    let ignore = false;
    const loadCatalog = async (): Promise<void> => {
      const [loadedModels, loadedSamples] = await Promise.all([
        client.listModels(),
        client.listSampleArtifacts(),
      ]);
      if (ignore) return;
      setModels(loadedModels);
      setSamples(loadedSamples);
    };
    const loadSavedState = async (): Promise<void> => {
      const loadedState = await client.loadState();
      if (!ignore) show(loadedState);
    };
    const report = (fallback: 'storage' | 'unexpected') => (error: unknown) => {
      if (!ignore) setNotice(errorNotice(error, fallback));
    };
    loadCatalog().catch(report('unexpected'));
    loadSavedState().catch(report('storage'));
    return () => {
      ignore = true;
    };
  }, [client, show]);

  /** Shows a change at once and stores it. The screen keeps it even if storing fails. */
  const save = useCallback(
    async (patch: LocalStatePatch): Promise<void> => {
      if (latest.current) show({ ...latest.current, ...patch } as LocalState);
      try {
        await client.saveState(patch);
      } catch (error) {
        setNotice(errorNotice(error, 'storage'));
      }
    },
    [client, show],
  );

  const setDraft = useCallback(
    (draft: Partial<LocalState['draft']>) => {
      // An edit made during a reset would be stored after it and bring old text back.
      if (!latest.current || resetting.current) return;
      void save({ draft: { ...latest.current.draft, ...draft } });
    },
    [save],
  );

  const start = useCallback(
    async (uiLocale: Locale): Promise<void> => {
      const current = latest.current;
      const model = models.find(({ id }) => id === current?.draft.modelId) ?? models[0];
      if (!current || !model || busy.current) return;
      const prompt = current.draft.text.trim();
      if (prompt === '') {
        setNotice({ kind: 'empty_prompt' });
        return;
      }

      const snapshot = (): LocalState => latest.current ?? current;
      busy.current = true;
      stopRequested.current = false;
      setNotice(null);
      setRun({ id: null, text: '' });
      try {
        const existing = current.conversations.at(-1);
        const conversationId = existing?.id ?? crypto.randomUUID();
        const request: TaskRequest = {
          clientRequestId: crypto.randomUUID(),
          conversationId,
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
        const estimate = await client.estimate(request);
        const job = await client.startRun({ request, estimateId: estimate.estimateId });
        activeRunId.current = job.id;
        setRun({ id: job.id, text: '' });
        // A stop pressed while the run was still being created applies now.
        if (stopRequested.current as boolean) await client.cancel(job.id);

        const sentAt = new Date().toISOString();
        const userMessage: Message = {
          id: crypto.randomUUID(),
          conversationId,
          role: 'user',
          contentParts: [{ type: 'text', text: prompt }],
          createdAt: sentAt,
          parentId: current.messages.at(-1)?.id ?? null,
          modelId: null,
          mode: client.mode,
        };
        await save({
          conversations: existing
            ? current.conversations.map((item) =>
                item.id === existing.id ? { ...item, updatedAt: sentAt } : item,
              )
            : [
                {
                  id: conversationId,
                  projectId: null,
                  title: prompt.slice(0, 80),
                  mode: client.mode,
                  createdAt: sentAt,
                  updatedAt: sentAt,
                },
              ],
          messages: [...current.messages, userMessage],
          draft: { ...snapshot().draft, text: '' },
        });

        let text = '';
        let messageId: Uuid | null = null;
        let charged = 0;
        let outcome: Notice = { kind: 'error', code: 'unexpected' };
        for await (const event of client.subscribe(job.id)) {
          if (event.kind === 'text.delta') {
            text += event.payload.text;
            messageId = event.payload.messageId;
            setRun({ id: job.id, text });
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
        if (messageId) {
          await save({
            messages: [
              ...snapshot().messages,
              {
                id: messageId,
                conversationId,
                role: 'assistant',
                contentParts: [{ type: 'text', text }],
                createdAt: new Date().toISOString(),
                parentId: userMessage.id,
                modelId: model.id,
                mode: client.mode,
              },
            ],
          });
        }
        // Only the service changes the balance, so read it back.
        const { simulatedCreditBalance } = await client.loadState();
        show({ ...snapshot(), simulatedCreditBalance });
        setNotice(outcome);
      } catch (error) {
        setNotice(errorNotice(error, 'unexpected'));
      } finally {
        busy.current = false;
        activeRunId.current = null;
        setRun(null);
      }
    },
    [client, models, save, show],
  );

  const stop = useCallback(() => {
    if (!busy.current) return;
    stopRequested.current = true;
    if (activeRunId.current) void client.cancel(activeRunId.current);
  }, [client]);

  const download = useCallback(
    async (artifact: Artifact): Promise<void> => {
      try {
        const file = await client.downloadSampleArtifact(artifact.id);
        saveFile(file.artifact.displayName, file.artifact.mime, file.bytes);
        setNotice({ kind: 'downloaded', name: file.artifact.displayName });
      } catch (error) {
        setNotice(errorNotice(error, 'unexpected'));
      }
    },
    [client],
  );

  const reset = useCallback(async (): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    resetting.current = true;
    try {
      show(await client.resetState());
      setNotice({ kind: 'reset_done' });
      return true;
    } catch (error) {
      setNotice(errorNotice(error, 'storage'));
      return false;
    } finally {
      busy.current = false;
      resetting.current = false;
    }
  }, [client, show]);

  return { state, models, samples, run, notice, setDraft, start, stop, download, reset };
};
