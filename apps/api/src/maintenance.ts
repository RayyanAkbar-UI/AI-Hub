import { BETA_LIMITS, type BudgetStatus, type Uuid } from '@ai-hub/contracts';
import {
  countRealDifferences,
  deleteAccountData,
  forgetRequestIds,
  forgetStatistics,
  isCheckDue,
  listAccountsPastAccess,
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
  readonly runner: Pick<Runner, 'cancel' | 'endAbandoned' | 'stopReal'>;
  readonly log: Log;
  readonly intervalMs?: number;
}

export interface Maintenance {
  /**
   * Compares the ledger and does the regular work before the first request, and again until `stop`.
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
    // Its own check, which every real call repeats. A difference there does not pause simulated tasks.
    const real = await countRealDifferences(app);
    if (real > 0) log('real.mismatch', { count: real });
    if (count > 0 || real > 0) runner.stopReal();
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

  /**
   * As if each person had asked for it. Each account is a transaction of its own, so a crash leaves
   * it as it was or without its content, and one that fails does not keep the others.
   */
  const deleteExpiredContent = async (): Promise<void> => {
    let count = 0;
    for (const id of await listAccountsPastAccess(app, BETA_LIMITS.contentDays)) {
      await deleteAccountData(app, id, 'expired').then(
        () => {
          count += 1;
        },
        (error: unknown) => log('maintenance.failed', describeError(error)),
      );
    }
    if (count > 0) log('access.content_deleted', { count });
  };

  // What has to go is asked for each time instead of once a day. So nothing has to be remembered
  // about the last time, and a crash cannot lose it.
  const steps: readonly (() => Promise<void>)[] = [
    () => runner.endAbandoned(),
    stopWithoutAccess,
    () => forgetRequestIds(app, DAY_SECONDS),
    () => forgetStatistics(app, BETA_LIMITS.statisticDays),
    deleteExpiredContent,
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
      await work();
      later();
    },
    stopWithoutAccess,
    stopAll: (adminId) =>
      inTurn(async () => {
        // Stored first. So no task can begin after the list was read.
        await pauseRuns(app, adminId);
        runner.stopReal();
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
