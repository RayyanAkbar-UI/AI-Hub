import {
  AiHubError,
  ArtifactSchema,
  idempotencyPayload,
  isTerminalEvent,
  isTerminalJobStatus,
  LOCAL_STATE_VERSION,
  LocalStatePatchSchema,
  LocalStateSchema,
  subtractSimulatedCredits,
  TaskRequestSchema,
  type AiHubClient,
  type Artifact,
  type Charge,
  type ErrorCode,
  type Estimate,
  type Job,
  type JobStatus,
  type LocalState,
  type RunEvent,
  type SimulatedCredits,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { resolveResponseLanguage } from '@ai-hub/i18n';
import {
  INITIAL_SIMULATED_CREDITS,
  MOCK_PRICE_VERSION,
  MOCK_RUN_COST,
  mockAnswer,
  mockModels,
  SAMPLE_ARTIFACT,
} from './fixtures.ts';
import type { StateStore } from './state-store.ts';

const ESTIMATE_TTL_MS = 5 * 60_000;

export interface MockClientOptions {
  readonly store: StateStore;
  readonly now?: () => Date;
  readonly newId?: () => Uuid;
  /** Pause before each text chunk. Tests pass a function they control. */
  readonly pause?: (signal: AbortSignal) => Promise<void>;
}

type EventBody = {
  [K in RunEvent['kind']]: Pick<Extract<RunEvent, { kind: K }>, 'kind' | 'payload'>;
}[RunEvent['kind']];

interface Run {
  job: Job;
  readonly request: TaskRequest;
  readonly payload: string;
  readonly events: RunEvent[];
  readonly abort: AbortController;
  /** Resolved and replaced whenever an event is added. */
  changed: PromiseWithResolvers<void>;
}

const defaultPause = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, 120);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

const initialState = (): LocalState => ({
  schemaVersion: LOCAL_STATE_VERSION,
  projects: [],
  conversations: [],
  messages: [],
  draft: { text: '', taskType: 'ask', modelId: null },
  simulatedCreditBalance: INITIAL_SIMULATED_CREDITS,
});

/**
 * In-process demo service. It returns fixed text, opens no connections and has no
 * code path to a provider.
 */
export const createMockClient = (options: MockClientOptions): AiHubClient => {
  const { store } = options;
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? (() => crypto.randomUUID());
  const pause = options.pause ?? defaultPause;

  const estimates = new Map<Uuid, { readonly estimate: Estimate; readonly payload: string }>();
  const runs = new Map<Uuid, Run>();
  const runIdByRequestId = new Map<Uuid, Uuid>();
  let reservedCredits = 0;
  /** Goes up on every reset. Work that began under an older number may not store or charge. */
  let generation = 0;

  const timestamp = (): string => now().toISOString();
  const charge: Charge = { kind: 'simulated', simulatedCredits: MOCK_RUN_COST };

  const fail = (code: ErrorCode, humanMessage: string, retryable = false): AiHubError =>
    new AiHubError({ code, humanMessage, requestId: newId(), retryable, details: {} });

  const parseState = (value: unknown): LocalState => {
    if (value === undefined) return initialState();
    const parsed = LocalStateSchema.safeParse(value);
    // Unreadable data is reported, not replaced, so nothing is lost without consent.
    if (!parsed.success) throw fail('VALIDATION_FAILED', 'Stored demo state is not readable');
    return parsed.data;
  };

  /** Writes run one at a time, so the last edit is also the last one stored. */
  let lastWrite: Promise<unknown> = Promise.resolve();
  const write = (change: (current: unknown) => LocalState): Promise<LocalState> => {
    const result = lastWrite.then(async () => {
      const written: LocalState[] = [];
      await store.update((current) => {
        const next = change(current);
        written.push(next);
        return next;
      });
      return written.at(-1) ?? initialState();
    });
    lastWrite = result.catch(() => undefined);
    return result;
  };
  const updateState = (change: (state: LocalState) => LocalState): Promise<LocalState> =>
    write((current) => change(parseState(current)));

  const parseRequest = (input: TaskRequest): TaskRequest => {
    const parsed = TaskRequestSchema.safeParse(input);
    if (!parsed.success) throw fail('INVALID_INPUT', 'The task request is not valid');
    const request = parsed.data;
    if (request.mode !== 'mock') throw fail('MODE_DISABLED', 'Only mock mode exists here');
    if (request.taskType !== 'ask' || !mockModels.some((model) => model.id === request.modelId)) {
      throw fail('CAPABILITY_UNAVAILABLE', 'The mock service does not support this task or model');
    }
    return request;
  };

  const requireRun = (runId: Uuid): Run => {
    const run = runs.get(runId);
    if (!run) throw fail('INVALID_INPUT', 'Unknown run');
    return run;
  };

  const requireCurrent = (startedIn: number): void => {
    if (startedIn !== generation) throw fail('JOB_CANCELLED', 'The demo data was reset');
  };

  const readBalance = async (): Promise<SimulatedCredits> =>
    parseState(await store.read()).simulatedCreditBalance;

  const requireCredits = (request: TaskRequest, balance: SimulatedCredits): void => {
    const accepted = request.maxCharge;
    if (
      balance - reservedCredits < MOCK_RUN_COST ||
      (accepted.kind === 'simulated' && accepted.simulatedCredits < MOCK_RUN_COST)
    ) {
      throw fail('QUOTA_EXCEEDED', 'Not enough simulated credits');
    }
  };

  const emit = (run: Run, body: EventBody): void => {
    run.events.push({
      ...body,
      runId: run.job.id,
      seq: run.events.length + 1,
      timestamp: timestamp(),
    });
    const { resolve } = run.changed;
    run.changed = Promise.withResolvers();
    resolve();
  };

  const setStatus = (run: Run, status: JobStatus, extra: Partial<Job> = {}): void => {
    const at = timestamp();
    run.job = {
      ...run.job,
      ...extra,
      status,
      updatedAt: at,
      finishedAt: isTerminalJobStatus(status) ? at : null,
    };
  };

  const finishCancelled = (run: Run): void => {
    setStatus(run, 'cancelled');
    emit(run, { kind: 'run.cancelled', payload: { reason: 'user' } });
  };

  const execute = async (run: Run): Promise<void> => {
    const { request, abort } = run;
    const startedIn = generation;
    const messageId = newId();
    try {
      setStatus(run, 'running');
      emit(run, { kind: 'run.started', payload: { modelId: request.modelId, mode: 'mock' } });

      const locale = resolveResponseLanguage(request.prompt, request.language);
      for (const text of mockAnswer[locale]) {
        await pause(abort.signal);
        if (abort.signal.aborted) {
          finishCancelled(run);
          return;
        }
        emit(run, { kind: 'text.delta', payload: { messageId, text } });
      }

      // From here the run is charged, so a late cancel no longer applies.
      await updateState((state) => {
        // Checked when the write runs, because a reset may have been requested since.
        requireCurrent(startedIn);
        return {
          ...state,
          simulatedCreditBalance: subtractSimulatedCredits(
            state.simulatedCreditBalance,
            MOCK_RUN_COST,
          ),
        };
      });
      // A reset during the write replaces the charge, so this run must not complete.
      requireCurrent(startedIn);
      emit(run, {
        kind: 'usage.reported',
        payload: {
          usage: {
            providerRequestId: null,
            reportedAt: timestamp(),
            inputTokens: null,
            outputTokens: null,
            reasoningTokens: null,
            cachedInputTokens: null,
            toolCharge: null,
            totalCharge: charge,
            priceVersion: MOCK_PRICE_VERSION,
            status: 'confirmed',
          },
        },
      });
      setStatus(run, 'completed', { resultRefs: [{ type: 'message', messageId }] });
      emit(run, { kind: 'run.completed', payload: { messageId } });
    } catch (cause) {
      if (startedIn !== generation) {
        finishCancelled(run);
        return;
      }
      const error =
        cause instanceof AiHubError
          ? cause.data
          : fail('UNKNOWN_USAGE', 'The simulated charge could not be saved', true).data;
      setStatus(run, 'failed', { error });
      emit(run, { kind: 'run.failed', payload: { error } });
    } finally {
      // A reset already cleared older reservations.
      if (startedIn === generation) reservedCredits -= MOCK_RUN_COST;
    }
  };

  let sampleArtifact: Promise<Artifact> | undefined;
  const sampleBytes = (): Uint8Array<ArrayBuffer> => new TextEncoder().encode(SAMPLE_ARTIFACT.text);
  const describeSample = async (): Promise<Artifact> => {
    const bytes = sampleBytes();
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const { text: _text, ...descriptor } = SAMPLE_ARTIFACT;
    return ArtifactSchema.parse({
      ...descriptor,
      ownerId: null,
      jobId: null,
      sha256: Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join(''),
      sizeBytes: bytes.length,
      sourceMode: 'mock',
    });
  };
  const getSample = (): Promise<Artifact> => (sampleArtifact ??= describeSample());

  return {
    mode: 'mock',

    listModels: async () => mockModels,

    estimate: async (input) => {
      const request = parseRequest(input);
      const startedIn = generation;
      const balance = await readBalance();
      requireCurrent(startedIn);
      requireCredits(request, balance);
      const estimate: Estimate = {
        estimateId: newId(),
        mode: 'mock',
        priceVersion: MOCK_PRICE_VERSION,
        worstCaseCharge: charge,
        expiresAt: new Date(now().getTime() + ESTIMATE_TTL_MS).toISOString(),
        limits: { maxOutputTokens: request.maxOutputTokens, maxSteps: 1, timeoutSeconds: 30 },
        featureFlags: [],
        breakdown: [{ item: 'model_output', charge }],
        warnings: ['simulated'],
      };
      estimates.set(estimate.estimateId, { estimate, payload: idempotencyPayload(request) });
      return estimate;
    },

    startRun: async ({ request: input, estimateId }) => {
      const request = parseRequest(input);
      const payload = idempotencyPayload(request);

      const findExisting = (): Job | undefined => {
        const runId = runIdByRequestId.get(request.clientRequestId);
        if (runId === undefined) return undefined;
        const run = requireRun(runId);
        if (run.payload !== payload) {
          throw fail('INVALID_INPUT', 'clientRequestId was reused with a different payload');
        }
        return run.job;
      };
      const existing = findExisting();
      if (existing) return existing;

      const quoted = estimates.get(estimateId);
      if (!quoted || quoted.payload !== payload) {
        throw fail('INVALID_INPUT', 'The estimate does not belong to this request');
      }
      if (now().getTime() >= Date.parse(quoted.estimate.expiresAt)) {
        throw fail('ESTIMATE_EXPIRED', 'The estimate has expired', true);
      }

      const startedIn = generation;
      const balance = await readBalance();
      requireCurrent(startedIn);
      // No await from here on: checking and reserving must happen in one step, and a
      // duplicate call may have started the run while the balance was being read.
      const duplicate = findExisting();
      if (duplicate) return duplicate;
      requireCredits(request, balance);

      const at = timestamp();
      const run: Run = {
        job: {
          id: newId(),
          ownerId: null,
          type: request.taskType,
          mode: 'mock',
          status: 'queued',
          createdAt: at,
          updatedAt: at,
          finishedAt: null,
          estimateId,
          resultRefs: [],
          cancelRequested: false,
        },
        request,
        payload,
        events: [],
        abort: new AbortController(),
        changed: Promise.withResolvers(),
      };
      reservedCredits += MOCK_RUN_COST;
      estimates.delete(estimateId);
      runs.set(run.job.id, run);
      runIdByRequestId.set(request.clientRequestId, run.job.id);
      const queued = run.job;
      void execute(run);
      return queued;
    },

    subscribe: async function* (runId, { afterSeq = 0, signal } = {}) {
      const run = requireRun(runId);
      const aborted = Promise.withResolvers<undefined>();
      const onAbort = (): void => aborted.resolve(undefined);
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        let index = afterSeq;
        while (!signal?.aborted) {
          const event = run.events[index];
          if (event) {
            index += 1;
            yield event;
            if (isTerminalEvent(event)) return;
          } else if (isTerminalJobStatus(run.job.status)) {
            return;
          } else {
            await Promise.race([run.changed.promise, aborted.promise]);
          }
        }
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
    },

    cancel: async (runId) => {
      const run = requireRun(runId);
      if (!isTerminalJobStatus(run.job.status)) {
        run.job = { ...run.job, cancelRequested: true, updatedAt: timestamp() };
        run.abort.abort();
      }
      return run.job;
    },

    getJob: async (runId) => requireRun(runId).job,

    loadState: async () => parseState(await store.read()),

    saveState: (patch) => {
      const parsed = LocalStatePatchSchema.safeParse(patch);
      if (!parsed.success) {
        return Promise.reject(fail('INVALID_INPUT', 'The state patch is not valid'));
      }
      // Built from defined values only, so an absent field never erases a stored one.
      const changes = Object.fromEntries(
        Object.entries(parsed.data).filter(([, value]) => value !== undefined),
      ) as Partial<LocalState>;
      return updateState((state) => ({ ...state, ...changes }));
    },

    resetState: () => {
      // Memory is cleared at once, before the write, so nothing older can slip between.
      generation += 1;
      for (const run of runs.values()) run.abort.abort();
      estimates.clear();
      runs.clear();
      runIdByRequestId.clear();
      reservedCredits = 0;
      return write(initialState);
    },

    listSampleArtifacts: async () => [await getSample()],

    downloadSampleArtifact: async (artifactId) => {
      const artifact = await getSample();
      if (artifact.id !== artifactId) throw fail('INVALID_INPUT', 'Unknown sample file');
      return { artifact, bytes: sampleBytes() };
    },
  };
};
