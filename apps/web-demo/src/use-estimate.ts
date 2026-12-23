import { AiHubError, type AiHubClient, type ErrorCode, type Estimate } from '@ai-hub/contracts';
import type { TaskRequest, Uuid } from '@ai-hub/contracts';
import { useEffect, useRef, useState } from 'react';

export interface ShownEstimate {
  readonly estimate: Estimate | null;
  readonly error: ErrorCode | null;
}

/**
 * Asks for a new estimate whenever the task on the screen changes, one call at a time. The last
 * result stays until the next one arrives. It is only shown: a start gets its own estimate.
 */
export const useEstimate = (
  client: AiHubClient,
  epoch: Uuid | undefined,
  /** Null while a task runs. */
  request: TaskRequest | null,
): ShownEstimate | null => {
  const [shown, setShown] = useState<ShownEstimate | null>(null);
  const wanted = useRef<string | null>(null);
  const busy = useRef(false);
  // The request ID is new for every render and says nothing about the task.
  const key =
    request && epoch
      ? JSON.stringify({ epoch, request: { ...request, clientRequestId: undefined } })
      : null;

  useEffect(() => {
    wanted.current = key;
    if (key === null || busy.current) return;
    const work = async (): Promise<void> => {
      busy.current = true;
      let done: string | null = null;
      while (wanted.current !== null && wanted.current !== done) {
        done = wanted.current;
        const input = JSON.parse(done) as { epoch: Uuid; request: TaskRequest };
        const next = await client
          .estimate({
            epoch: input.epoch,
            request: { ...input.request, clientRequestId: crypto.randomUUID() },
          })
          .then(
            (estimate): ShownEstimate => ({ estimate, error: null }),
            // A storage problem is reported by the workspace itself.
            (error: unknown): ShownEstimate => ({
              estimate: null,
              error: error instanceof AiHubError ? error.data.code : null,
            }),
          );
        if (wanted.current === done) setShown(next);
      }
      busy.current = false;
    };
    void work();
  }, [client, key]);

  return shown;
};
