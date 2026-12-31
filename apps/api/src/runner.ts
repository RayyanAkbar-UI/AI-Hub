import {
  AiHubError,
  BROWSER_LIMITS,
  ArtifactPreviewSchema,
  ArtifactSchema,
  FileNameSchema,
  isTerminalJobStatus,
  RunEventSchema,
  UsageSchema,
  type Artifact,
  type ErrorCode,
  type DecideActionRequest,
  type Job,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { resolveResponseLanguage } from '@ai-hub/i18n';
import type { Pausing } from '@ai-hub/orchestrator';
import type { RealRefusal, UsageOutcome } from '@ai-hub/ledger';
import {
  appendEvent,
  decideAction,
  deleteRunContent,
  endPause,
  finishRealRun,
  finishRun,
  findArtifactEvent,
  findRealCall,
  findRun,
  forgetExpiredEstimates,
  listDueTemporaryRuns,
  listEvents,
  listUnfinishedRuns,
  markDispatched,
  markRealRun,
  pauseRun,
  requestCancel,
  requireRoomForAll,
  selectContext,
  setRunStatus,
  storeArtifacts,
  StorageError,
  type ContextPiece,
  type DecidedEvent,
  type Pool,
  type ResumedEvent,
  type RunResult,
  type StoredArtifact,
  type StoredRun,
  type UnfinishedRun,
} from '@ai-hub/storage';
import { setTimeout as sleep } from 'node:timers/promises';
import { contextNeedOf } from './context.ts';
import { errorData, Refusal, toRefusal, type FailureReason } from './errors.ts';
import type {
  CreatedFile,
  EventBody,
  ExecutionResult,
  ExecutionUsage,
  RunExecutor,
} from './executor.ts';
import { describeError, type Log } from './log.ts';
import {
  createRealCheck,
  providerFor,
  readRealCall,
  realEnding,
  type RealConnection,
  type RealOutcome,
  type RealStopCause,
} from './real.ts';

type StopCause =
  | 'user'
  | 'timeout'
  | 'pause_expired'
  | 'shutdown'
  /** Real calls are off for everybody from now on. */
  | 'budget';

/** An action that waits for a person. Undefined: the run was stopped before anybody decided. */
type Approval = PromiseWithResolvers<DecidedEvent | undefined>;

/** A pause that is stored. */
interface OpenPause {
  readonly expiresAt: number;
  readonly resumed: PromiseWithResolvers<ResumedEvent>;
}

/** What a person can hold, and only before the next action. */
interface Hold {
  /** A pause that was asked for and has not begun. Resolves with whether it did. */
  wanted?: PromiseWithResolvers<boolean> | undefined;
  /** Set while the run is paused. */
  open?: OpenPause | undefined;
  /** The run waits for a decision, or no action follows. */
  isClosed: boolean;
  /**
   * Beginning a pause, ending it and its end by time take turns. So `open` always says what the
   * database says, and nobody ends a pause that the run does not know yet, or a later one.
   */
  readonly inTurn: <T>(work: () => Promise<T>) => Promise<T>;
}

const createHold = (isClosed: boolean): Hold => {
  let last: Promise<unknown> = Promise.resolve();
  return {
    isClosed,
    inTurn: (work) => {
      const turn = last.then(work);
      last = turn.catch(() => undefined);
      return turn;
    },
  };
};

/** Must be called in turn. */
const goOn = (hold: Hold, event: ResumedEvent): void => {
  hold.open?.resumed.resolve(event);
  hold.open = undefined;
};

/** The time that a run may take. It stands still during a pause. */
interface Clock {
  readonly hold: () => void;
  readonly go: () => void;
}

interface ActiveRun {
  readonly signal: AbortSignal;
  readonly hold: Hold;
  readonly approvals: Map<Uuid, Approval>;
  readonly stop: (cause: StopCause) => void;
  readonly ended: Promise<void>;
  readonly isReal: boolean;
}

/** The end of a real run that nobody works on. The mark of its call decides about the money. */
const NOTHING_KNOWN: RealOutcome = {
  usage: { kind: 'unknown' },
  reported: null,
  end: { kind: 'failed', code: 'UNKNOWN_USAGE' },
};

export interface RunnerOptions {
  readonly app: Pool;
  readonly executor: RunExecutor;
  readonly log: Log;
  /** Without it, no real call can begin. What an earlier server has left behind ends all the same. */
  readonly real?: RealConnection | undefined;
  /** How long a stopped executor may take to say what it used. */
  readonly graceMs?: number;
  /** How long the text of a temporary run stays for a page that has not confirmed it. */
  readonly temporarySeconds?: number;
  /** How long a pause may take. */
  readonly pauseSeconds?: number;
  readonly cleanUpMs?: number;
}

export interface Runner {
  /**
   * Starts a reserved run and returns before the work begins. Calling it again changes nothing:
   * the database lets the work of a run begin once.
   */
  readonly start: (ownerId: Uuid, run: StoredRun, request: TaskRequest) => void;
  /** Stops the work of runs whose stop is already stored, and does not wait for their end. */
  readonly halt: (runIds: readonly Uuid[]) => void;
  /**
   * Sets the signal of every real call, before it returns. For whoever has stored that no other one
   * may start. So nothing is sent after the answer to a stop.
   */
  readonly stopReal: () => void;
  /** Idempotent. Resolves once the run has ended. */
  readonly cancel: (ownerId: Uuid, runId: Uuid) => Promise<StoredRun>;
  /**
   * Approves or denies an action that waits. The same decision again changes nothing. Another, a
   * late or an unknown one is refused.
   */
  readonly decide: (ownerId: Uuid, runId: Uuid, request: DecideActionRequest) => Promise<StoredRun>;
  /**
   * Holds a research or browser task before its next action. Resolves once it stands still. Refused
   * if there is no next action, or if the run waits for a decision.
   */
  readonly pause: (ownerId: Uuid, runId: Uuid) => Promise<StoredRun>;
  /** Lets it go on. Changes nothing if it is not paused. */
  readonly resume: (ownerId: Uuid, runId: Uuid) => Promise<StoredRun>;
  /** All events after `afterSeq`, then new ones until the run ends. Null: nothing new for a while. */
  readonly follow: (
    ownerId: Uuid,
    runId: Uuid,
    afterSeq: number,
    signal: AbortSignal,
  ) => AsyncGenerator<RunEvent | null>;
  /**
   * Ends what an earlier server has left behind, deletes the text of all temporary runs, and goes on
   * deleting it until `shutDown`. Must run before the first request.
   */
  readonly recover: () => Promise<void>;
  /**
   * Ends the runs that no longer work here but are still unfinished, because the database was away
   * when they ended or began. For the regular work, one call after the other.
   */
  readonly endAbandoned: () => Promise<void>;
  readonly shutDown: () => Promise<void>;
}

const toRealCause = (cause: StopCause | undefined): RealStopCause | undefined =>
  cause === 'pause_expired' ? 'timeout' : cause;

/** Tasks with actions of their own, before which they can wait (ADR-023). */
const PAUSABLE: ReadonlySet<TaskRequest['taskType']> = new Set(['research', 'agent']);
const HEARTBEAT_MS = 15_000;
const STORE_ATTEMPTS = 3;
/** Together less than the 10 minutes that ADR-019 allows, with room for one failed attempt. */
const TEMPORARY_SECONDS = 9 * 60;
const CLEAN_UP_MS = 20_000;

/** Only for what has the same effect every time. */
const repeat = async <T>(work: () => Promise<T>): Promise<T> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      // A refusal is an answer and stays the same.
      if (attempt === STORE_ATTEMPTS || error instanceof StorageError) throw error;
      await sleep(200 * attempt);
    }
  }
};

type NewEvent = {
  [K in RunEvent['kind']]: Pick<Extract<RunEvent, { kind: K }>, 'kind' | 'payload'>;
}[RunEvent['kind']];

const isTerminal = (kind: RunEvent['kind']): boolean =>
  kind === 'run.completed' || kind === 'run.failed' || kind === 'run.cancelled';

const numbered = (runId: Uuid, seq: number, body: NewEvent): RunEvent => ({
  ...body,
  runId,
  seq,
  timestamp: new Date().toISOString(),
});

/** The message of an error can repeat the prompt, so only its code is stored. */
const withoutForeignText = (body: EventBody, runId: Uuid): EventBody =>
  body.kind === 'answer.failed'
    ? {
        ...body,
        payload: { ...body.payload, error: errorData(body.payload.error.code, runId) },
      }
    : body;

/** A stored file as the interface knows it. */
export const toArtifact = (ownerId: Uuid, stored: StoredArtifact): Artifact => {
  const { runId, createdAt, ...file } = stored;
  return {
    ...file,
    ownerId,
    jobId: runId,
    storageKey: `artifacts/${stored.id}`,
    sourceMode: 'mock',
    createdAt: createdAt.toISOString(),
  };
};

/** The only usage that can be booked: confirmed and in simulated credits. */
const readUsage = (reported: ExecutionUsage): UsageOutcome => {
  if (reported.kind !== 'confirmed') return reported;
  const usage = UsageSchema.safeParse(reported.usage);
  return usage.success &&
    usage.data.status === 'confirmed' &&
    usage.data.totalCharge.kind === 'simulated'
    ? { kind: 'confirmed', credits: usage.data.totalCharge.simulatedCredits }
    : { kind: 'unknown' };
};

/** Only a real number of HTTP gets into the log. */
const isHttpStatus = (status: number | undefined): status is number =>
  Number.isInteger(status) && Number(status) >= 100 && Number(status) <= 599;

export const createRunner = (options: RunnerOptions): Runner => {
  const { app, executor, log, graceMs = 5_000 } = options;
  const { temporarySeconds = TEMPORARY_SECONDS, cleanUpMs = CLEAN_UP_MS } = options;
  const { pauseSeconds = BROWSER_LIMITS.pauseSeconds } = options;
  const active = new Map<Uuid, ActiveRun>();
  const waiting = new Map<Uuid, Set<() => void>>();
  /** Ends that could not be stored. What they used is known, so it is not lost with them. */
  const unstored = new Map<Uuid, () => Promise<void>>();
  /** Unfinished runs without work here, as the last call of `endAbandoned` saw them. */
  let idle: ReadonlySet<Uuid> = new Set();

  const wake = (runId: Uuid): void => {
    for (const resolve of waiting.get(runId) ?? []) resolve();
  };

  const stopReal = (): void => {
    for (const { isReal, stop } of active.values()) if (isReal) stop('budget');
  };

  const storeSimulated = async (ownerId: Uuid, runId: Uuid, results: [RunResult, RunResult]) => {
    const { run, isAboveReservation } = await finishRun(app, ownerId, runId, ...results);
    if (isAboveReservation) {
      // Explains why new runs are paused from now on. The pause is for everybody.
      log('run.charge_above_reservation', { runId });
      stopReal();
    }
    log('run.finished', { runId, code: run.errorCode ?? run.status });
  };
  /** Repeating is safe, because only the first stored result counts. */
  const store = async (runId: Uuid, storeOnce: () => Promise<void>) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await storeOnce();
        unstored.delete(runId);
        return;
      } catch (error) {
        if (attempt < STORE_ATTEMPTS) {
          await sleep(200 * attempt);
          continue;
        }
        // Everything stays reserved until `endAbandoned` or the next start of the server.
        log('run.not_stored', { runId, ...describeError(error) });
        unstored.set(runId, storeOnce);
        return;
      }
    }
  };

  const finish = async (
    ownerId: Uuid,
    runId: Uuid,
    result: ExecutionResult,
    options: {
      readonly cause?: StopCause;
      readonly resultRefs?: Job['resultRefs'];
      /** Tries once, and only if the work has not begun. */
      readonly onlyUnstarted?: boolean;
    } = {},
  ): Promise<boolean> => {
    const usage = readUsage(result.usage);
    /** The database gives the last events their number, after whatever was stored before. */
    const last = (body: NewEvent): RunEvent => numbered(runId, 1, body);
    const failed = (
      cause: ErrorCode,
      booked: UsageOutcome,
      causeReason?: FailureReason,
    ): RunResult => {
      // The person has to learn why credits stay reserved, whatever else went wrong.
      const code = booked.kind === 'unknown' ? 'UNKNOWN_USAGE' : cause;
      const reason = code === cause ? causeReason : undefined;
      return {
        status: 'failed',
        usage: booked,
        errorCode: code,
        events: [last({ kind: 'run.failed', payload: { error: errorData(code, runId, reason) } })],
      };
    };
    const failedBy = (cause: ErrorCode, reason?: FailureReason): RunResult => {
      if (usage.kind === 'unknown' && cause !== 'UNKNOWN_USAGE') {
        log('run.usage_unknown', { runId, code: cause });
      }
      return failed(cause, usage, reason);
    };
    const decide = (): RunResult => {
      if (result.status === 'failed') return failedBy(result.code, result.reason);
      if (result.status === 'cancelled') {
        if (options.cause === 'timeout') return failedBy('PROVIDER_TIMEOUT');
        if (options.cause === 'shutdown' || options.cause === undefined) {
          return failedBy('SERVER_FAILED');
        }
        const reason = options.cause === 'user' ? 'user' : 'timeout';
        return {
          status: 'cancelled',
          usage,
          events: [last({ kind: 'run.cancelled', payload: { reason } })],
        };
      }
      // Without a confirmed usage, an answer is not a success.
      if (usage.kind !== 'confirmed' || result.usage.kind !== 'confirmed') {
        return failed('UNKNOWN_USAGE', { kind: 'unknown' });
      }
      return {
        status: 'completed',
        usage,
        resultRefs: options.resultRefs ?? [],
        events: [
          last({
            kind: 'usage.reported',
            payload: { usage: result.usage.usage },
          }),
          last({
            kind: 'run.completed',
            payload: { messageId: result.messageId },
          }),
        ],
      };
    };
    const overrun = failed('PROVIDER_INVALID_RESPONSE', { kind: 'unknown' });
    const { onlyUnstarted = false } = options;
    if (onlyUnstarted) {
      // Never kept for later, because the work could have begun by then.
      const end = await finishRun(app, ownerId, runId, decide(), overrun, { onlyUnstarted });
      if (!end.isFirst) return false;
      log('run.finished', { runId, code: end.run.errorCode ?? end.run.status });
    } else {
      const results: [RunResult, RunResult] = [decide(), overrun];
      await store(runId, () => storeSimulated(ownerId, runId, results));
    }
    wake(runId);
    return true;
  };

  const storeReal = async (
    ownerId: Uuid,
    runId: Uuid,
    outcome: RealOutcome,
    how: Parameters<typeof realEnding>[2],
    options: { readonly onlyUnstarted?: boolean } = {},
  ): Promise<boolean> => {
    const { usage, reported } = outcome;
    const endingFor = realEnding(runId, outcome, how);
    const result = { usage, reported, endingFor };
    const end = await finishRealRun(app, ownerId, runId, result, options);
    if (!end.isFirst) return false;
    const { booking, run } = end;
    // Explains why real calls are off from now on.
    if (booking?.kind === 'settled' && booking.isAbove) log('real.above_reservation', { runId });
    if (booking?.kind === 'held') {
      const { end: ending } = outcome;
      const code = ending.kind === 'failed' ? ending.code : 'UNKNOWN_USAGE';
      log('run.usage_unknown', { runId, code });
    }
    log('run.finished', { runId, code: run.errorCode ?? run.status });
    return true;
  };
  /** False if the work has begun, and only that was not wanted. */
  const finishReal = async (
    ownerId: Uuid,
    runId: Uuid,
    outcome: RealOutcome,
    {
      onlyUnstarted = false,
      ...how
    }: Parameters<typeof realEnding>[2] & { readonly onlyUnstarted?: boolean } = {},
  ): Promise<boolean> => {
    let isFirst = true;
    if (onlyUnstarted) {
      isFirst = await storeReal(ownerId, runId, outcome, how, { onlyUnstarted });
    } else {
      await store(runId, async () => {
        await storeReal(ownerId, runId, outcome, how);
      });
    }
    wake(runId);
    return isFirst;
  };

  /** One question to a real provider. It has no tools, no files and no pause. */
  const workReal = async (
    ownerId: Uuid,
    runId: Uuid,
    request: TaskRequest,
    controller: AbortController,
    stop: ActiveRun['stop'],
    readCause: () => StopCause | undefined,
  ): Promise<void> => {
    const { signal } = controller;
    const begun = performance.now();
    let seq = 0;
    const refused: { reason?: RealRefusal | undefined; isStopped: boolean } = { isStopped: false };
    const add = async (body: NewEvent): Promise<void> => {
      const event = RunEventSchema.parse(numbered(runId, seq + 1, body));
      // The run has ended, so nobody waits for this call any more.
      if (await appendEvent(app, ownerId, event)) seq += 1;
      else stop('user');
      wake(runId);
    };
    let providerStatus: number | undefined;
    const call = async (): Promise<RealOutcome> => {
      if (!options.real || signal.aborted) return NOTHING_KNOWN;
      const check = createRealCheck(options.real);
      const { modelId, maxOutputTokens } = request;
      const found = await findRealCall(app, ownerId, runId, options.real.provider);
      const { amount: amountMicroIdr, inputs } = found;
      const provider = providerFor(options.real, inputs, (status) => (providerStatus = status));
      await add({ kind: 'run.started', payload: { modelId, mode: 'live' } });
      const mark = async (): Promise<boolean> => {
        if (signal.aborted) return false;
        const wanted = { maxOutputTokens, inputsId: inputs?.id };
        const marked = await markRealRun(app, ownerId, runId, wanted, check);
        if (!marked.isMarked) {
          refused.reason = marked.reason;
          refused.isStopped = marked.reason === undefined;
        }
        return marked.isMarked;
      };
      return readRealCall(
        () =>
          // What was reserved is all that this call may cost, also if the person agreed to more.
          provider.stream(
            { ...request, maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr } },
            signal,
            {
              locale: resolveResponseLanguage(request.prompt, request.language),
              stage: null,
              mark,
            },
          ),
        signal,
        (messageId, text) => add({ kind: 'text.delta', payload: { messageId, text } }),
      );
    };
    const outcome = await call().catch((error: unknown): RealOutcome => {
      log('run.executor_failed', { runId, ...describeError(error) });
      return { ...NOTHING_KNOWN, end: { kind: 'failed', code: 'SERVER_FAILED' } };
    });
    const cause = toRealCause(readCause());
    // After something that does not fit, the adapter may still be working.
    controller.abort();
    const milliseconds = Math.round(performance.now() - begun);
    log('real.call_ended', {
      runId,
      code: outcome.usage.kind,
      milliseconds,
      ...(isHttpStatus(providerStatus) && { providerStatus }),
    });
    await finishReal(ownerId, runId, outcome, {
      cause,
      refusal: refused.reason,
      wasRefused: refused.isStopped,
    });
  };

  const work = async (
    ownerId: Uuid,
    runId: Uuid,
    request: TaskRequest,
    controller: AbortController,
    { approvals, hold, stop }: Pick<ActiveRun, 'approvals' | 'hold' | 'stop'>,
    clock: Clock,
    readCause: () => StopCause | undefined,
  ): Promise<void> => {
    const { signal } = controller;
    let seq = 0;
    const state: {
      wasRefused: boolean;
      wasGivenUp: boolean;
      steps?: ReturnType<RunExecutor['run']>;
    } = { wasRefused: false, wasGivenUp: false };
    const results = new Map<Uuid, Job['resultRefs'][number]>();
    const storedFiles = new Set<Uuid>();
    const unknown = { kind: 'unknown' } as const;
    /** Ends the wait for a person, at the time the event names or at a stop. */
    const expire = async (toolCallId: Uuid, expiresAt: number): Promise<void> => {
      const approval = approvals.get(toolCallId);
      try {
        await sleep(Math.max(0, expiresAt - Date.now()), undefined, { signal, ref: false });
      } catch {
        // This only lets the work end. It does not count as a decision.
        approval?.resolve(undefined);
        return;
      }
      for (let attempt = 1; ; attempt += 1) {
        try {
          // Returns the decision of the person if one was stored, also if nobody heard of it.
          const decided = await decideAction(app, ownerId, runId, toolCallId, 'expired');
          approval?.resolve(decided);
          // A stop was stored, but a fault kept it from getting here.
          if (!decided) stop('user');
          wake(runId);
          return;
        } catch (error) {
          if (attempt === STORE_ATTEMPTS) {
            approval?.reject(error);
            return;
          }
          await sleep(200 * attempt);
        }
      }
    };
    /** False if the run has ended in the meantime, or if the event is not valid. */
    const add = async (body: NewEvent): Promise<boolean> => {
      const event = RunEventSchema.safeParse(numbered(runId, seq + 1, body));
      if (!event.success || !(await appendEvent(app, ownerId, event.data))) return false;
      seq += 1;
      wake(runId);
      return true;
    };

    /** A function, because this can change while its caller waits for something else. */
    const isGivenUp = (): boolean => state.wasGivenUp;
    /** True if nothing may be stored for this run any more. Then it is stopped as well. */
    const isRevoked = async (): Promise<boolean> => {
      const { isContextRevoked } = await findRun(app, ownerId, runId);
      if (isContextRevoked) stop('user');
      return isContextRevoked;
    };

    const refuse = (code: ErrorCode, reason?: FailureReason): AiHubError =>
      new AiHubError(errorData(code, runId, reason));
    /** Known to the storage, so nothing was stored. */
    const refuseFor = (error: unknown): AiHubError =>
      refuse(
        toRefusal(error).code,
        error instanceof StorageError && error.refusal === 'store_full' ? 'store_full' : undefined,
      );

    const checkRoom = async (...files: readonly CreatedFile[]): Promise<void> => {
      const sized = files.map(({ content, preview }) => ({
        content: Buffer.from(content),
        preview,
      }));
      await requireRoomForAll(app, ownerId, sized).catch((error: unknown) => {
        throw refuseFor(error);
      });
    };

    /** After a fault of the connection, the file may have been stored all the same. */
    const recoverStored = async (
      id: Uuid,
    ): Promise<{ readonly artifact: Artifact; readonly seq: number }> => {
      for (let attempt = 1; ; attempt += 1) {
        try {
          const found = await findArtifactEvent(app, ownerId, runId, id);
          if (found) return { artifact: found.payload.artifact, seq: found.seq };
          break;
        } catch (error) {
          if (attempt === STORE_ATTEMPTS) {
            log('run.not_stored', { runId, ...describeError(error) });
            throw refuse('UNKNOWN_USAGE');
          }
          await sleep(200 * attempt);
        }
      }
      throw refuse('SERVER_FAILED');
    };

    const requireValid = (file: CreatedFile): void => {
      const isValid = (artifact: Artifact): boolean =>
        ArtifactSchema.safeParse(artifact).success &&
        FileNameSchema.safeParse(artifact.displayName).success &&
        artifact.displayName.endsWith(`.${artifact.extension}`) &&
        artifact.sizeBytes > 0;
      const { id, displayName, mime, extension } = file;
      const draft = { id, displayName, mime, extension, runId, createdAt: new Date() };
      const described = { ...draft, sha256: '0'.repeat(64), sizeBytes: file.content.length };
      const isFit =
        isValid(toArtifact(ownerId, described)) &&
        ArtifactPreviewSchema.safeParse(file.preview).success;
      if (!isFit) throw refuse('VALIDATION_FAILED');
    };

    const storeFiles = async (files: readonly CreatedFile[]): Promise<readonly Artifact[]> => {
      if (signal.aborted) throw refuse('JOB_CANCELLED');
      for (const file of files) requireValid(file);
      const contents = files.map((file) => ({ ...file, content: Buffer.from(file.content) }));
      const stored = await storeArtifacts(app, ownerId, runId, contents, (artifact) => ({
        kind: 'artifact.ready',
        payload: { artifact: toArtifact(ownerId, artifact) },
      })).then(
        (result) =>
          result && {
            seq: result.seq,
            artifacts: result.artifacts.map((artifact) => toArtifact(ownerId, artifact)),
          },
        async (error: unknown) => {
          if (error instanceof StorageError) throw refuseFor(error);
          log('run.file_failed', { runId, ...describeError(error) });
          // They were stored together, so either all of them are found or none.
          const found: Awaited<ReturnType<typeof recoverStored>>[] = [];
          for (const { id } of files) found.push(await recoverStored(id));
          return {
            seq: Math.max(...found.map((one) => one.seq)),
            artifacts: found.map(({ artifact }) => artifact),
          };
        },
      );
      if (!stored) {
        // The stop is stored, and may not have reached this run yet.
        stop('user');
        throw refuse('JOB_CANCELLED');
      }
      ({ seq } = stored);
      for (const { id } of stored.artifacts) {
        storedFiles.add(id);
        results.set(id, { type: 'artifact', artifactId: id });
      }
      wake(runId);
      return stored.artifacts;
    };
    const storeFile = async (file: CreatedFile): Promise<Artifact> => {
      const [artifact] = await storeFiles([file]);
      if (!artifact) throw refuse('SERVER_FAILED');
      return artifact;
    };

    /**
     * Chooses the notes and files for the task and reports them, before any answer. No model was
     * called yet, so a refusal or a fault costs nothing.
     */
    const readContext = async (): Promise<readonly ContextPiece[] | ExecutionResult> => {
      try {
        const need = contextNeedOf(request);
        if (!need) return [];
        const selected = await selectContext(app, ownerId, runId, need, request.prompt);
        if (!selected) {
          // The person's stop is stored, and may not have reached this run yet.
          state.wasRefused = true;
          return { status: 'cancelled', usage: { kind: 'none' } };
        }
        ({ seq } = selected);
        wake(runId);
        return selected.pieces;
      } catch (error) {
        const { code } = toRefusal(error);
        if (code === 'SERVER_FAILED') log('run.context_failed', { runId, ...describeError(error) });
        return { status: 'failed', code, usage: { kind: 'none' } };
      }
    };

    const refusePause = (): void => {
      hold.wanted?.resolve(false);
      hold.wanted = undefined;
    };
    /** Ends this pause at its time, unless the person was faster. A later one has its own time. */
    const expirePause = async (pause: OpenPause, ends: AbortSignal): Promise<void> => {
      const left = Math.max(0, pause.expiresAt - Date.now());
      try {
        await sleep(left, undefined, { signal: ends, ref: false });
      } catch {
        return;
      }
      await hold.inTurn(async () => {
        if (hold.open !== pause) return;
        try {
          const end = await repeat(() => endPause(app, ownerId, runId, { isTimeOver: true }));
          // It was stored before, but nobody here heard of it.
          if (end.kind === 'resumed') goOn(hold, end.event);
          else stop(end.kind === 'expired' ? 'pause_expired' : 'user');
        } catch (error) {
          log('run.pause_failed', { runId, ...describeError(error) });
          stop('pause_expired');
        }
      });
    };
    /** Stores the pause that is wanted. Undefined if there is none, or if it did not begin. */
    const beginPause = async (): Promise<OpenPause | undefined> => {
      // It can have been taken back while this waited for its turn.
      const { wanted } = hold;
      if (!wanted || signal.aborted) return undefined;
      try {
        const paused = await pauseRun(app, ownerId, runId, pauseSeconds);
        if (!paused) {
          refusePause();
          return undefined;
        }
        ({ seq } = paused);
        const expiresAt = Date.parse(paused.payload.expiresAt);
        const open: OpenPause = { expiresAt, resumed: Promise.withResolvers() };
        hold.open = open;
        hold.wanted = undefined;
        wanted.resolve(true);
        return open;
      } catch (error) {
        // It may have been stored all the same, so nothing goes on without knowing.
        log('run.pause_failed', { runId, ...describeError(error) });
        hold.wanted = undefined;
        wanted.reject(error);
        const end = await repeat(() => endPause(app, ownerId, runId, { isTimeOver: false }));
        if (end.kind === 'resumed') ({ seq } = end.event);
        return undefined;
      }
    };
    const pausing: Pausing = {
      next: async () => {
        if (!hold.wanted || signal.aborted) return;
        const pause = await hold.inTurn(beginPause);
        if (!pause) return;
        clock.hold();
        const ended = new AbortController();
        const stopped = new Promise<undefined>((resolve) => {
          if (signal.aborted) resolve(undefined);
          signal.addEventListener('abort', () => resolve(undefined), { once: true });
        });
        wake(runId);
        void expirePause(pause, AbortSignal.any([signal, ended.signal]));
        try {
          const event = await Promise.race([pause.resumed.promise, stopped]);
          if (event) ({ seq } = event);
        } finally {
          ended.abort();
          clock.go();
        }
      },
      last: () => {
        hold.isClosed = true;
        refusePause();
      },
    };

    const execute = async (): Promise<ExecutionResult> => {
      const cancelled = { status: 'cancelled', usage: { kind: 'none' } } as const;
      if (signal.aborted) return cancelled;
      if (!(await markDispatched(app, ownerId, runId))) {
        state.wasRefused = true;
        return cancelled;
      }
      const { modelId } = request;
      const isOpen = await add({ kind: 'run.started', payload: { modelId, mode: 'mock' } });
      if (!isOpen || state.wasGivenUp) return cancelled;
      const context = await readContext();
      if ('status' in context) return context;
      if (isGivenUp()) return cancelled;
      const steps = executor.run({
        runId,
        request,
        signal,
        context,
        storeFile,
        storeFiles,
        checkRoom,
        pausing,
        // Settles only after the decision was stored, so nothing happens without a record of it.
        decision: async (toolCallId) =>
          (await approvals.get(toolCallId)?.promise)?.payload.outcome ?? 'expired',
      });
      state.steps = steps;
      for (;;) {
        const step = await steps.next();
        // If something that the run was given is deleted, `finishRun` does not let it complete.
        if (step.done) return step.value;
        const body = withoutForeignText(step.value, runId);
        const invalid = {
          status: 'failed',
          code: 'PROVIDER_INVALID_RESPONSE',
          usage: unknown,
        } as const;
        if (body.kind === 'tool.decided') {
          // Stored when it was decided. The executor only repeats it.
          const stored = await approvals.get(body.payload.toolCallId)?.promise;
          if (stored?.payload.outcome !== body.payload.outcome) return invalid;
          seq = stored.seq;
          hold.isClosed = false;
          continue;
        }
        // Stored together with its bytes. The executor only repeats it.
        if (body.kind === 'artifact.ready' && storedFiles.has(body.payload.artifact.id)) continue;
        if (body.kind === 'tool.approval_required') {
          hold.isClosed = true;
          refusePause();
          // Must be known before the event is sent, because the answer can follow at once.
          const approval: Approval = Promise.withResolvers();
          // Whoever waits for it gets the error. Without this, nobody waiting would be a crash.
          approval.promise.catch(() => undefined);
          approvals.set(body.payload.toolCallId, approval);
          await setRunStatus(app, ownerId, runId, 'waiting_approval');
        }
        if (!(await add(body))) {
          if (!(await isRevoked())) return invalid;
          if (body.kind === 'tool.approval_required') {
            approvals.get(body.payload.toolCallId)?.resolve(undefined);
          }
          // The executor learns of the stop from the signal, and says what it used until then.
          continue;
        }
        if (body.kind === 'tool.approval_required') {
          void expire(body.payload.toolCallId, Date.parse(body.payload.expiresAt));
        } else if (body.kind === 'text.delta') {
          const { messageId } = body.payload;
          results.set(messageId, { type: 'message', messageId });
        } else if (body.kind === 'artifact.ready') {
          const artifactId = body.payload.artifact.id;
          results.set(artifactId, { type: 'artifact', artifactId });
        }
      }
    };

    /** An executor that ignores the stop does not keep the run open. What it used is unknown. */
    const giveUp = async (): Promise<ExecutionResult> => {
      const { promise, resolve } = Promise.withResolvers<undefined>();
      if (signal.aborted) resolve(undefined);
      signal.addEventListener('abort', () => resolve(undefined), { once: true });
      await promise;
      await sleep(graceMs, undefined, { ref: false });
      state.wasGivenUp = true;
      return { status: 'cancelled', usage: unknown };
    };

    /** Lets the executor clean up, which it can only do once it is no longer waiting itself. */
    const close = async (): Promise<void> => {
      try {
        await state.steps?.return({ status: 'cancelled', usage: unknown });
      } catch (error) {
        log('run.executor_failed', { runId, ...describeError(error) });
      }
    };

    const result = await Promise.race([execute(), giveUp()]).catch(
      (error: unknown): ExecutionResult => {
        log('run.executor_failed', { runId, ...describeError(error) });
        const code = error instanceof AiHubError ? error.data.code : 'PROVIDER_FAILED';
        return { status: 'failed', code, usage: unknown };
      },
    );
    const cause = readCause() ?? (state.wasRefused ? 'user' : undefined);
    // After an error, the executor may still be working.
    controller.abort();
    const closed = close();
    await finish(ownerId, runId, result, {
      ...(cause && { cause }),
      resultRefs: [...results.values()],
    });
    // The result is stored and does not depend on this. Whoever was given up had its time.
    if (!state.wasGivenUp) await Promise.race([closed, sleep(graceMs, undefined, { ref: false })]);
  };

  /** Deletes what is due. Whatever fails is still due the next time. */
  const cleanUp = async (ageSeconds: number): Promise<void> => {
    try {
      await forgetExpiredEstimates(app);
      for (const { ownerId, runId } of await listDueTemporaryRuns(app, ageSeconds)) {
        await deleteRunContent(app, ownerId, runId).catch((error: unknown) =>
          log('run.content_not_deleted', { runId, ...describeError(error) }),
        );
      }
    } catch (error) {
      log('run.content_not_deleted', describeError(error));
    }
  };
  /**
   * What is left of a run that nobody works on. Only what never began is known to be free. False if
   * its work has begun in the meantime.
   */
  const endLeftBehind = (
    { ownerId, runId, mode, wasDispatched }: UnfinishedRun,
    options: { readonly onlyUnstarted?: boolean } = {},
  ): Promise<boolean> =>
    mode === 'live'
      ? finishReal(ownerId, runId, NOTHING_KNOWN, { cause: 'shutdown', ...options })
      : finish(
          ownerId,
          runId,
          wasDispatched
            ? { status: 'failed', code: 'UNKNOWN_USAGE', usage: { kind: 'unknown' } }
            : { status: 'cancelled', usage: { kind: 'none' } },
          { cause: 'shutdown', ...options },
        );
  let cleaning: Promise<void> = Promise.resolve();
  let cleanUpTimer: NodeJS.Timeout | undefined;
  const cleanUpLater = (): void => {
    cleanUpTimer = setTimeout(() => {
      cleaning = cleanUp(temporarySeconds).then(() => {
        if (cleanUpTimer) cleanUpLater();
      });
    }, cleanUpMs);
    cleanUpTimer.unref();
  };

  return {
    stopReal,

    start: (ownerId, { id: runId, mode, timeoutSeconds }, request) => {
      if (active.has(runId)) return;
      const controller = new AbortController();
      let cause: StopCause | undefined;
      const stop = (reason: StopCause): void => {
        cause ??= reason;
        controller.abort();
      };
      let remainingMs = timeoutSeconds * 1_000;
      let since = Date.now();
      let timer: NodeJS.Timeout | undefined;
      const clock: Clock = {
        go: () => {
          since = Date.now();
          timer = setTimeout(() => stop('timeout'), remainingMs);
        },
        hold: () => {
          clearTimeout(timer);
          remainingMs = Math.max(0, remainingMs - (Date.now() - since));
        },
      };
      clock.go();
      const approvals: ActiveRun['approvals'] = new Map();
      const hold = createHold(!PAUSABLE.has(request.taskType));
      const parts = { approvals, hold, stop };
      const isReal = mode === 'live';
      const readCause = (): StopCause | undefined => cause;
      const ended = (
        isReal
          ? workReal(ownerId, runId, request, controller, stop, readCause)
          : work(ownerId, runId, request, controller, parts, clock, readCause)
      )
        .catch((error: unknown) => log('run.not_stored', { runId, ...describeError(error) }))
        .finally(() => {
          clearTimeout(timer);
          active.delete(runId);
          wake(runId);
        });
      active.set(runId, { signal: controller.signal, ...parts, ended, isReal });
    },

    halt: (runIds) => {
      for (const runId of runIds) active.get(runId)?.stop('user');
    },

    cancel: async (ownerId, runId) => {
      // Also checks the owner, before anything is stopped.
      const run = await requestCancel(app, ownerId, runId);
      if (isTerminalJobStatus(run.status)) return run;
      const found = active.get(runId);
      if (found) {
        found.stop('user');
        await found.ended;
      } else {
        // A fault kept this run from starting, or its end from being stored.
        const usage = { kind: run.status === 'queued' ? 'none' : 'unknown' } as const;
        const known = unstored.get(runId);
        if (known) {
          await store(runId, known);
          wake(runId);
        } else if (run.mode === 'live') {
          await finishReal(ownerId, runId, NOTHING_KNOWN, { cause: 'user' });
        } else await finish(ownerId, runId, { status: 'cancelled', usage }, { cause: 'user' });
      }
      return findRun(app, ownerId, runId);
    },

    decide: async (ownerId, runId, { toolCallId, decision }) => {
      // Also checks the owner, before anything is decided.
      await findRun(app, ownerId, runId);
      const wanted = decision === 'approve' ? 'approved' : 'denied';
      const found = active.get(runId);
      let decided: DecidedEvent | undefined;
      if (found && !found.signal.aborted) {
        // If this fails, nothing is confirmed and nothing happens. The person can repeat it.
        decided = await decideAction(app, ownerId, runId, toolCallId, wanted);
        if (decided) found.approvals.get(toolCallId)?.resolve(decided);
        wake(runId);
      } else {
        // Nothing can happen any more, but an earlier decision is still known.
        decided = (await listEvents(app, ownerId, runId)).find(
          (event): event is DecidedEvent =>
            event.kind === 'tool.decided' && event.payload.toolCallId === toolCallId,
        );
      }
      if (decided?.payload.outcome !== wanted) throw new Refusal('INVALID_INPUT', 409);
      return findRun(app, ownerId, runId);
    },

    pause: async (ownerId, runId) => {
      // Also checks the owner.
      const { status } = await findRun(app, ownerId, runId);
      const found = active.get(runId);
      const refuse = (): Refusal => new Refusal('INVALID_INPUT', 409);
      if (!found || found.signal.aborted) throw refuse();
      const { hold } = found;
      if (!hold.open) {
        // The answer to the approval may have been stored a moment ago, so the run itself counts.
        if (hold.isClosed || isTerminalJobStatus(status)) throw refuse();
        hold.wanted ??= Promise.withResolvers();
        const hasBegun = await Promise.race([hold.wanted.promise, found.ended.then(() => false)]);
        if (!hasBegun) throw refuse();
      }
      return findRun(app, ownerId, runId);
    },

    resume: async (ownerId, runId) => {
      const run = await findRun(app, ownerId, runId);
      const found = active.get(runId);
      if (!found || found.signal.aborted || !PAUSABLE.has(run.taskType)) {
        throw new Refusal('INVALID_INPUT', 409);
      }
      const { hold } = found;
      const { wanted } = hold;
      const end = await hold.inTurn(async () => {
        // A pause that has not begun yet is no longer wanted. One that was asked for later is.
        if (wanted && hold.wanted === wanted) {
          hold.wanted = undefined;
          wanted.resolve(false);
        }
        const person = { isTimeOver: false, isPerson: true };
        const ended = await repeat(() => endPause(app, ownerId, runId, person));
        if (ended.kind === 'resumed') goOn(hold, ended.event);
        return ended;
      });
      if (end.kind === 'expired') {
        found.stop('pause_expired');
        throw new Refusal('INVALID_INPUT', 409);
      }
      wake(runId);
      const current = await findRun(app, ownerId, runId);
      // The end of the time or a stop was first, so nothing goes on.
      if (end.kind === 'none' && (current.cancelRequested || isTerminalJobStatus(current.status))) {
        throw new Refusal('INVALID_INPUT', 409);
      }
      return current;
    },

    follow: async function* (ownerId, runId, afterSeq, signal) {
      let seq = afterSeq;
      const { status } = await findRun(app, ownerId, runId);
      let isOver = isTerminalJobStatus(status);
      while (!signal.aborted) {
        // Waits from before the query, so that an event stored during it is not missed.
        const { promise, resolve } = Promise.withResolvers<boolean>();
        const wakeUp = (): void => resolve(true);
        const others = waiting.get(runId) ?? new Set();
        waiting.set(runId, others.add(wakeUp));
        signal.addEventListener('abort', wakeUp, { once: true });
        const timer = setTimeout(() => resolve(false), HEARTBEAT_MS);
        try {
          const events = await listEvents(app, ownerId, runId, seq);
          for (const event of events) {
            seq = event.seq;
            yield event;
            isOver ||= isTerminal(event.kind);
          }
          if (isOver) return;
          if (events.length === 0 && !(await promise)) yield null;
        } finally {
          clearTimeout(timer);
          signal.removeEventListener('abort', wakeUp);
          others.delete(wakeUp);
          if (others.size === 0 && waiting.get(runId) === others) waiting.delete(runId);
        }
      }
    },

    recover: async () => {
      const found = await listUnfinishedRuns(app);
      for (const run of found) await endLeftBehind(run);
      if (found.length > 0) log('runs.recovered', { count: found.length });
      await cleanUp(0);
      cleanUpLater();
    },

    endAbandoned: async () => {
      for (const [runId, storeOnce] of unstored) {
        try {
          await storeOnce();
        } catch (error) {
          // A refusal means that the run is gone with its account. Any other fault does not keep
          // the other runs, and the next call tries again.
          if (!(error instanceof StorageError)) {
            log('run.not_stored', { runId, ...describeError(error) });
            continue;
          }
        }
        unstored.delete(runId);
        wake(runId);
      }
      // A run is stored a moment before its work begins, so one sighting is not enough.
      const seenBefore = idle;
      const found = (await listUnfinishedRuns(app)).filter(
        ({ runId }) => !active.has(runId) && !unstored.has(runId),
      );
      idle = new Set(found.map(({ runId }) => runId));
      let count = 0;
      for (const run of found) {
        if (!seenBefore.has(run.runId)) continue;
        // A repeated request can still start a run that never began. Whether it has begun is checked
        // in the transaction that ends it, so there is no moment between the two.
        if (await endLeftBehind(run, { onlyUnstarted: !run.wasDispatched })) count += 1;
      }
      if (count > 0) log('runs.recovered', { count });
    },

    shutDown: async () => {
      clearTimeout(cleanUpTimer);
      cleanUpTimer = undefined;
      await cleaning;
      const runs = [...active.values()];
      for (const { stop } of runs) stop('shutdown');
      await Promise.all(runs.map(({ ended }) => ended));
    },
  };
};
