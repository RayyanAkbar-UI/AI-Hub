import type { RunEvent } from '@ai-hub/contracts';
import { createMockProvider } from '@ai-hub/providers';
import { createEngine } from '../../../apps/api/src/engine.ts';
import type { RunExecutor } from '../../../apps/api/src/executor.ts';
import { stuckAfterDecision } from '../../../apps/api/test/support.ts';

/**
 * The engine of the server, whose simulated models get into trouble if a prompt asks for it.
 * `no-usage`: the model never says what it used. `hang`: it stops writing until it is stopped.
 * `hang@review`: only the review does.
 * `stuck`: nothing happens after the decision about an action.
 */
export const createTroubledEngine = (pauseMs: number): RunExecutor => {
  const mock = createMockProvider({
    pause: () => new Promise((resolve) => setTimeout(resolve, pauseMs)),
  });
  const engine = createEngine({
    pauseMs,
    provider: {
      ...mock,
      stream: async function* (request, signal, call): AsyncGenerator<RunEvent> {
        let seq = 0;
        for await (const event of mock.stream(request, signal, call)) {
          if (request.prompt.includes('no-usage') && event.kind === 'usage.reported') continue;
          seq += 1;
          yield { ...event, seq };
          const isHanging =
            request.prompt.includes('hang') &&
            (!request.prompt.includes('hang@review') || call?.stage === 'review');
          if (isHanging && event.kind === 'text.delta') {
            await new Promise((resolve) => {
              if (signal.aborted) resolve(undefined);
              signal.addEventListener('abort', resolve, { once: true });
            });
            return;
          }
        }
      },
    },
  });
  const stuck = stuckAfterDecision(engine);
  return {
    ...engine,
    run: (input) => (input.request.prompt.includes('stuck') ? stuck : engine).run(input),
  };
};
