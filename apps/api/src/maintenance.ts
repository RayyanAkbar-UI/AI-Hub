import {
  forgetRequestIds,
  isCheckDue,
  listRunsWithoutAccess,
  reconcile,
  type Pool,
} from '@ai-hub/storage';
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
  /** Stops the tasks of everybody whose access has ended. Resolves once they have ended. */
  readonly stopWithoutAccess: () => Promise<void>;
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

  const stopWithoutAccess = async (): Promise<void> => {
    const found = await listRunsWithoutAccess(app);
    // All of them, also if one fails, whose failure is then reported.
    const stopped = await Promise.allSettled(
      found.map(({ ownerId, runId }) => runner.cancel(ownerId, runId)),
    );
    for (const result of stopped) if (result.status === 'rejected') throw result.reason;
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
    stop: async () => {
      clearTimeout(timer);
      timer = undefined;
      await working;
    },
  };
};
