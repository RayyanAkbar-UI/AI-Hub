import type { BudgetStatus, Uuid } from '@ai-hub/contracts';
import {
  forgetRequestIds,
  isCheckDue,
  listRunsWithoutAccess,
  listUnfinishedRuns,
  pauseRuns,
  readBudget,
  reconcile,
  resumeRuns,
  type Pool,
} from '@ai-hub/storage';
import { Refusal } from './errors.ts';
import { describeError, type Log } from './log.ts';
import type { Runner } from './runner.ts';

export interface MaintenanceOptions {
  readonly app: Pool;
  readonly runner: Pick<Runner, 'cancel'>;
  readonly log: Log;
  readonly intervalMs?: number;
}

export interface Maintenance {
  /**
   * Compares the ledger before the first request, and then does the regular work until `stop`.
   * Throws if the ledger cannot be compared, because the server must not take tasks then.
   */
  readonly start: () => Promise<void>;
  /**
   * Stops the tasks of everybody whose access has ended. Resolves only if the end of each of them
   * is stored. Otherwise it throws, and can be repeated.
   */
  readonly stopWithoutAccess: () => Promise<void>;
  /**
   * Pauses new tasks and stops all others. Resolves only if none is left unfinished. Otherwise it
   * throws, the pause stays, and it can be repeated.
   */
  readonly stopAll: (adminId: Uuid) => Promise<BudgetStatus>;
  /** Ends a pause, but never in the middle of `stopAll`. */
  readonly resumeAll: (adminId: Uuid) => Promise<void>;
  readonly stop: () => Promise<void>;
}

const INTERVAL_MS = 20_000;
const DAY_SECONDS = 24 * 60 * 60;

/** Work that no request asks for (ADR-026). Whatever fails is still due the next time. */
export const createMaintenance = (options: MaintenanceOptions): Maintenance => {
  const { app, runner, log, intervalMs = INTERVAL_MS } = options;
  let timer: NodeJS.Timeout | undefined;
  let working: Promise<void> = Promise.resolve();

  const compareLedger = async (): Promise<void> => {
    const count = await reconcile(app);
    if (count > 0) log('ledger.mismatch', { count });
  };

  /**
   * Tries all of them, also if one fails. A runner that could not store the end of a task says so in
   * the log only, so the list is read again: whatever is still on it has not ended.
   */
  const stopListed = async (
    list: () => Promise<readonly { readonly ownerId: Uuid; readonly runId: Uuid }[]>,
  ): Promise<void> => {
    const found = await list();
    const stopped = await Promise.allSettled(
      found.map(({ ownerId, runId }) => runner.cancel(ownerId, runId)),
    );
    for (const result of stopped) {
      if (result.status === 'rejected') log('maintenance.failed', describeError(result.reason));
    }
    const left = new Set((await list()).map(({ runId }) => runId));
    if (found.some(({ runId }) => left.has(runId))) throw new Refusal('SERVER_FAILED');
  };
  const stopWithoutAccess = () => stopListed(() => listRunsWithoutAccess(app));

  // Only one server works on a database, so its memory is enough for the order. If it ends in the
  // middle, the pause is stored, and the next start ends all tasks.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(change: () => Promise<T>): Promise<T> => {
    const turn = last.then(change);
    last = turn.catch(() => undefined);
    return turn;
  };

  const steps: readonly (() => Promise<void>)[] = [
    stopWithoutAccess,
    () => forgetRequestIds(app, DAY_SECONDS),
    async () => {
      if (await isCheckDue(app, DAY_SECONDS)) await compareLedger();
    },
  ];
  const work = async (): Promise<void> => {
    for (const step of steps) {
      await step().catch((error: unknown) => log('maintenance.failed', describeError(error)));
    }
  };
  const later = (): void => {
    timer = setTimeout(() => {
      working = work().then(() => {
        if (timer) later();
      });
    }, intervalMs);
    timer.unref();
  };

  return {
    start: async () => {
      await compareLedger();
      later();
    },
    stopWithoutAccess,
    stopAll: (adminId) =>
      inTurn(async () => {
        // Stored first. So no task can begin after the list was read.
        await pauseRuns(app, adminId);
        await stopListed(() => listUnfinishedRuns(app));
        return readBudget(app, adminId);
      }),
    resumeAll: (adminId) => inTurn(() => resumeRuns(app, adminId)),
    stop: async () => {
      clearTimeout(timer);
      timer = undefined;
      await working;
    },
  };
};
