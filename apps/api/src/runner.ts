import {
  AiHubError,
  isTerminalJobStatus,
  RunEventSchema,
  UsageSchema,
  type ErrorCode,
  type DecideActionRequest,
  type Job,
  type RunEvent,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import type { UsageOutcome } from '@ai-hub/ledger';
import {
  appendEvent,
  finishRun,
  findRun,
  listEvents,
  listUnfinishedRuns,
  markDispatched,
  requestCancel,
  setRunStatus,
  type Pool,
  type RunResult,
  type StoredRun,
} from '@ai-hub/storage';
import { setTimeout as sleep } from 'node:timers/promises';
import { errorData, Refusal } from './errors.ts';
import type {
  ActionOutcome,
  EventBody,
  ExecutionResult,
  ExecutionUsage,
  RunExecutor,
} from './executor.ts';
import { describeError, type Log } from './log.ts';

type StopCause = 'user' | 'timeout' | 'shutdown';

/** An action that waits for a person. The first outcome counts. */
interface Approval {
  readonly expiresAt: number;
  outcome: ActionOutcome | undefined;
  readonly decided: PromiseWithResolvers<ActionOutcome>;
}

interface ActiveRun {
  readonly signal: AbortSignal;
  readonly approvals: Map<Uuid, Approval>;
  readonly stop: (cause: StopCause) => void;
  readonly ended: Promise<void>;
}

export interface RunnerOptions {
  readonly app: Pool;
  readonly executor: RunExecutor;
  readonly log: Log;
  /** How long a stopped executor may take to say what it used. */
  readonly graceMs?: number;
}

export interface Runner {
  /**
   * Starts a reserved run and returns before the work begins. Calling it again changes nothing:
   * the database lets the work of a run begin once.
   */
  readonly start: (ownerId: Uuid, run: StoredRun, request: TaskRequest) => void;
  /** Idempotent. Resolves once the run has ended. */
  readonly cancel: (ownerId: Uuid, runId: Uuid) => Promise<StoredRun>;
  /**
   * Approves or denies an action that waits. The same decision again changes nothing. Another, a
   * late or an unknown one is refused.
   */
  readonly decide: (ownerId: Uuid, runId: Uuid, request: DecideActionRequest) => Promise<StoredRun>;
  /** All events after `afterSeq`, then new ones until the run ends. Null: nothing new for a while. */
  readonly follow: (
    ownerId: Uuid,
    runId: Uuid,
    afterSeq: number,
    signal: AbortSignal,
  ) => AsyncGenerator<RunEvent | null>;
  /** Ends what an earlier server has left behind. Must run before the first request. */
  readonly recover: () => Promise<void>;
  readonly shutDown: () => Promise<void>;
}

const HEARTBEAT_MS = 15_000;
const STORE_ATTEMPTS = 3;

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

export const createRunner = ({ app, executor, log, graceMs = 5_000 }: RunnerOptions): Runner => {
  const active = new Map<Uuid, ActiveRun>();
  const waiting = new Map<Uuid, Set<() => void>>();

  const wake = (runId: Uuid): void => {
    for (const resolve of waiting.get(runId) ?? []) resolve();
  };

  /** Repeating is safe, because only the first stored result counts. */
  const store = async (ownerId: Uuid, runId: Uuid, results: [RunResult, RunResult]) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const { run, isAboveReservation } = await finishRun(app, ownerId, runId, ...results);
        // Explains why new runs are paused from now on.
        if (isAboveReservation) log('run.charge_above_reservation', { runId });
        log('run.finished', { runId, code: run.errorCode ?? run.status });
        return;
      } catch (error) {
        if (attempt < STORE_ATTEMPTS) {
          await sleep(200 * attempt);
          continue;
        }
        // The credits stay reserved. The next start of the server ends the run.
        log('run.not_stored', { runId, ...describeError(error) });
        return;
      }
    }
  };

  const finish = async (
    ownerId: Uuid,
    runId: Uuid,
    result: ExecutionResult,
    options: { readonly cause?: StopCause; readonly resultRefs?: Job['resultRefs'] } = {},
  ): Promise<void> => {
    const usage = readUsage(result.usage);
    /** The database gives the last events their number, after whatever was stored before. */
    const last = (body: NewEvent): RunEvent => numbered(runId, 1, body);
    const failed = (code: ErrorCode, booked: UsageOutcome): RunResult => ({
      status: 'failed',
      usage: booked,
      errorCode: code,
      events: [
        last({
          kind: 'run.failed',
          payload: { error: errorData(code, runId) },
        }),
      ],
    });
    const decide = (): RunResult => {
      if (result.status === 'failed') return failed(result.code, usage);
      if (result.status === 'cancelled') {
        if (options.cause === 'timeout') return failed('PROVIDER_TIMEOUT', usage);
        if (options.cause !== 'user') return failed('SERVER_FAILED', usage);
        return {
          status: 'cancelled',
          usage,
          events: [last({ kind: 'run.cancelled', payload: { reason: 'user' } })],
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
    await store(ownerId, runId, [decide(), overrun]);
    wake(runId);
  };

  const work = async (
    ownerId: Uuid,
    runId: Uuid,
    request: TaskRequest,
    controller: AbortController,
    approvals: ActiveRun['approvals'],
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
    const unknown = { kind: 'unknown' } as const;
    /** Must be known before the event is sent, because the answer can follow at once. */
    const awaitDecision = (toolCallId: Uuid, expiresAt: number): void => {
      const approval: Approval = {
        expiresAt,
        outcome: undefined,
        decided: Promise.withResolvers(),
      };
      approvals.set(toolCallId, approval);
      void sleep(Math.max(0, expiresAt - Date.now()), undefined, { signal, ref: false })
        .then(() => (approval.outcome ??= 'expired'))
        // After a stop, this only lets the work end. It does not count as a decision.
        .catch(() => 'expired' as const)
        .then((outcome) => {
          if (outcome === 'expired') approval.decided.resolve(outcome);
        });
    };
    /** False if the run has ended in the meantime, or if the event is not valid. */
    const add = async (body: NewEvent): Promise<boolean> => {
      const event = RunEventSchema.safeParse(numbered(runId, seq + 1, body));
      if (!event.success || !(await appendEvent(app, ownerId, event.data))) return false;
      seq += 1;
      wake(runId);
      return true;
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
      const steps = executor.run({
        runId,
        request,
        signal,
        // Without a question that was sent, nobody can have approved.
        decision: async (toolCallId) => approvals.get(toolCallId)?.decided.promise ?? 'denied',
      });
      state.steps = steps;
      for (;;) {
        const step = await steps.next();
        if (step.done) return step.value;
        const body = withoutForeignText(step.value, runId);
        if (body.kind === 'tool.approval_required') {
          awaitDecision(body.payload.toolCallId, Date.parse(body.payload.expiresAt));
          await setRunStatus(app, ownerId, runId, 'waiting_approval');
        }
        if (!(await add(body))) {
          return { status: 'failed', code: 'PROVIDER_INVALID_RESPONSE', usage: unknown };
        }
        if (body.kind === 'tool.decided') {
          await setRunStatus(app, ownerId, runId, 'running');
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

  return {
    start: (ownerId, { id: runId, timeoutSeconds }, request) => {
      if (active.has(runId)) return;
      const controller = new AbortController();
      let cause: StopCause | undefined;
      const stop = (reason: StopCause): void => {
        cause ??= reason;
        controller.abort();
      };
      const timer = setTimeout(() => stop('timeout'), timeoutSeconds * 1_000);
      const approvals: ActiveRun['approvals'] = new Map();
      const ended = work(ownerId, runId, request, controller, approvals, () => cause)
        .catch((error: unknown) => log('run.not_stored', { runId, ...describeError(error) }))
        .finally(() => {
          clearTimeout(timer);
          active.delete(runId);
          wake(runId);
        });
      active.set(runId, { signal: controller.signal, approvals, stop, ended });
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
        await finish(ownerId, runId, { status: 'cancelled', usage }, { cause: 'user' });
      }
      return findRun(app, ownerId, runId);
    },

    decide: async (ownerId, runId, { toolCallId, decision }) => {
      // Also checks the owner, before anything is decided.
      await findRun(app, ownerId, runId);
      const wanted = decision === 'approve' ? 'approved' : 'denied';
      const found = active.get(runId);
      const approval = found?.approvals.get(toolCallId);
      let outcome = approval?.outcome;
      if (found && approval && !outcome && !found.signal.aborted) {
        if (Date.now() < approval.expiresAt) {
          // Nothing may come between the check and this, so that only one decision counts.
          outcome = approval.outcome = wanted;
          try {
            await setRunStatus(app, ownerId, runId, 'running');
          } finally {
            approval.decided.resolve(wanted);
          }
        }
      } else if (!approval) {
        // The run may have ended since, also with an earlier server.
        const events = await listEvents(app, ownerId, runId);
        outcome = events.flatMap(({ kind, payload }) =>
          kind === 'tool.decided' && payload.toolCallId === toolCallId ? [payload.outcome] : [],
        )[0];
      }
      if (outcome !== wanted) throw new Refusal('INVALID_INPUT', 409);
      return findRun(app, ownerId, runId);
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
      for (const { runId, ownerId, wasDispatched } of found) {
        await finish(
          ownerId,
          runId,
          wasDispatched
            ? { status: 'failed', code: 'UNKNOWN_USAGE', usage: { kind: 'unknown' } }
            : { status: 'cancelled', usage: { kind: 'none' } },
          { cause: 'shutdown' },
        );
      }
      if (found.length > 0) log('runs.recovered', { count: found.length });
    },

    shutDown: async () => {
      const runs = [...active.values()];
      for (const { stop } of runs) stop('shutdown');
      await Promise.all(runs.map(({ ended }) => ended));
    },
  };
};
