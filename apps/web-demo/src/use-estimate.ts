import {
  AiHubError,
  type AiHubClient,
  type ErrorCode,
  type Estimate,
  type SimulatedCredits,
  type TaskRequest,
  type Uuid,
} from '@ai-hub/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isBrowserMissing, isSuggestionChanged, simulatedAmount } from './task-request.ts';

export interface ShownEstimate {
  readonly estimate: Estimate | null;
  readonly error: ErrorCode | null;
  /** The task names a suggestion that is not the current one. */
  readonly isSuggestionChanged?: boolean;
  readonly isBrowserMissing?: boolean;
}

/**
 * The estimate of the task on the screen, or null until there is one for exactly this model,
 * these options, this balance and this stored state. An estimate of an earlier choice is never
 * shown for another task. `lastCost` remembers it, because it is the most the person has seen.
 *
 * Calls run one at a time, and only for a new choice. Typing asks for nothing, because the text
 * is left out here: every start gets an estimate with its text and is held back if that costs more.
 */
export const useEstimate = (
  client: AiHubClient,
  epoch: Uuid | undefined,
  /** Null while a task runs. The last estimate then stays. */
  request: TaskRequest | null,
  /** Whatever else the answer depends on. */
  circumstances?: string,
): {
  readonly shown: ShownEstimate | null;
  /** The last cost on the screen, also of an earlier choice. */
  readonly lastCost: SimulatedCredits | null;
  /** Shows the estimate that a start of this task has received. */
  readonly replace: (estimate: Estimate) => void;
} => {
  const [last, setLast] = useState<{ readonly key: string; readonly result: ShownEstimate }>();
  const wanted = useRef<string | null>(null);
  const busy = useRef(false);
  // The request ID is new for every render and says nothing about the task.
  const key =
    request && epoch
      ? JSON.stringify({
          epoch,
          request: { ...request, clientRequestId: undefined },
          circumstances,
        })
      : null;

  useEffect(() => {
    wanted.current = key;
    if (key === null || busy.current) return;
    const work = async (): Promise<void> => {
      busy.current = true;
      let done: string | null = null;
      while (wanted.current !== null && wanted.current !== done) {
        const current: string = wanted.current;
        done = current;
        const input = JSON.parse(current) as { epoch: Uuid; request: TaskRequest };
        const result = await client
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
              isSuggestionChanged: isSuggestionChanged(error),
              isBrowserMissing: isBrowserMissing(error),
            }),
          );
        if (wanted.current === current) setLast({ key: current, result });
      }
      busy.current = false;
    };
    void work();
  }, [client, key]);

  const replace = useCallback(
    (estimate: Estimate): void => {
      if (key !== null) setLast({ key, result: { estimate, error: null } });
    },
    [key],
  );

  const estimate = last?.result.estimate;
  return {
    shown: last && (key === null || last.key === key) ? last.result : null,
    lastCost: estimate ? simulatedAmount(estimate.worstCaseCharge) : null,
    replace,
  };
};
