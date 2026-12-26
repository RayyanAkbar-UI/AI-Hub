import { AiHubError, type AiHubClient, type LocalState, type Uuid } from '@ai-hub/contracts';
import { dueTimes } from './schedule-times.ts';

const CHECK_MS = 15_000;

/** A planned time that has come and that the person can answer now. */
export interface OpenTime {
  readonly scheduleId: Uuid;
  readonly dueAt: string;
}

export interface ScheduleWatchOptions {
  readonly client: AiHubClient;
  /** Of the browser, so that only one tab records what was missed. */
  readonly locks: Pick<LockManager, 'request'>;
  readonly now: () => Date;
  /**
   * Since when AI Hub is open, the present if absent. A time from before counts as missed. A page
   * that keeps this value over a reload can still ask about a time that came before it.
   */
  readonly openSince?: string;
  /** Called with every change, first with the times that are open at the beginning. */
  readonly onOpen: (times: readonly OpenTime[]) => void;
}

export interface ScheduleWatch {
  readonly close: () => void;
}

/**
 * Watches the clock while AI Hub is open. It says which times the person can decide now and records
 * the missed ones. **It never starts a run**: for that, the page calls `create` of the runner after
 * the person has accepted the cost.
 *
 * Several tabs may watch. Only the one that has the lock records, so a tab that opens late does not
 * take a question away from the tab that is asking it. Failures of the storage are reported by
 * `subscribeState` of the client. What could not be recorded is tried again with the next check.
 */
export const watchSchedules = (options: ScheduleWatchOptions): ScheduleWatch => {
  const { client, locks, now, onOpen } = options;
  const { schedules: store } = client;
  if (!store) throw new Error('This service stores no schedules');

  let openSince = options.openSince ?? now().toISOString();
  let state: LocalState | undefined;
  let shown: string | undefined;
  let isRecording = false;
  let isClosed = false;
  /** Of the data that this tab watches. A reset begins new data. */
  let watch: { readonly epoch: Uuid; readonly end: AbortController; isLeader: boolean } | undefined;

  const record = async (times: readonly OpenTime[], epoch: Uuid): Promise<void> => {
    isRecording = true;
    try {
      for (const { scheduleId, dueAt } of times) {
        if (isClosed) return;
        const occurrence = {
          scheduleId,
          dueAt,
          outcome: 'missed' as const,
          workflowRunId: null,
          maxCharge: null,
          decidedAt: now().toISOString(),
        };
        await store.decide({ occurrence, epoch }).catch((error: unknown) => {
          // Decided or changed in another tab. The other schedules can still be recorded.
          if (!(error instanceof AiHubError) || error.data.code !== 'INVALID_INPUT') throw error;
        });
      }
    } catch {
      // The next check tries again.
    } finally {
      isRecording = false;
    }
  };

  const check = (): void => {
    if (!state || isClosed) return;
    const at = now().toISOString();
    // The clock was set back. Times from now on come while AI Hub is open.
    if (Date.parse(at) < Date.parse(openSince)) openSince = at;
    const open: OpenTime[] = [];
    const missed: OpenTime[] = [];
    for (const schedule of state.schedules) {
      const due = dueTimes(schedule, { now: at, openSince });
      const { id: scheduleId } = schedule;
      if (due.open !== null) open.push({ scheduleId, dueAt: due.open });
      // The store records the earlier ones in the same write.
      const last = due.missed.at(-1);
      if (last !== undefined) missed.push({ scheduleId, dueAt: last });
    }
    if (watch?.isLeader && !isRecording && missed.length > 0) void record(missed, watch.epoch);
    const next = JSON.stringify(open);
    if (next === shown) return;
    shown = next;
    onOpen(open);
  };

  const follow = (epoch: Uuid): void => {
    if (watch?.epoch === epoch) return;
    watch?.end.abort();
    const own = { epoch, end: new AbortController(), isLeader: false };
    watch = own;
    const { signal } = own.end;
    locks
      .request(`ai-hub-schedules-${epoch}`, { signal }, () => {
        if (signal.aborted) return undefined;
        own.isLeader = true;
        check();
        // Holds the lock until this tab stops watching.
        return new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => resolve(), { once: true });
        });
      })
      .catch(() => undefined);
  };

  const unsubscribe = client.subscribeState({
    onState: (next) => {
      state = next;
      follow(next.epoch);
      check();
    },
    onError: () => undefined,
  });
  const timer = setInterval(check, CHECK_MS);

  return {
    close: () => {
      isClosed = true;
      clearInterval(timer);
      unsubscribe();
      watch?.end.abort();
    },
  };
};
