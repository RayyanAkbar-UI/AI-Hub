import type { Uuid } from '@ai-hub/contracts';
import type { WorkflowRunnerOptions } from '@ai-hub/workflow';

type Locks = WorkflowRunnerOptions['locks'];

const PREFIX = 'ai-hub-workflow-';

/**
 * Tells which runs this tab carries on. The runner does so only while it holds the lock of a run,
 * and only one tab can hold it. A tab that waits for the lock carries nothing on. The short lock of
 * a stop asks with `ifAvailable` and is not told.
 */
export const watchLocks = (
  locks: Locks,
  onChange: (runId: Uuid, isHeld: boolean) => void,
): Locks => ({
  request: (async (name: string, options: LockOptions, work: LockGrantedCallback<unknown>) =>
    locks.request(name, options, async (lock) => {
      if (!lock || options.ifAvailable || !name.startsWith(PREFIX)) return work(lock);
      const runId = name.slice(PREFIX.length);
      onChange(runId, true);
      try {
        return await work(lock);
      } finally {
        onChange(runId, false);
      }
    })) as Locks['request'],
});
