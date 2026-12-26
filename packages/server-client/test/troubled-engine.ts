import type { RunEvent } from '@ai-hub/contracts';
import { createMockProvider } from '@ai-hub/providers';
import { createEngine } from '../../../apps/api/src/engine.ts';
import type { RunExecutor } from '../../../apps/api/src/executor.ts';
import { createFakeBrowser, stuckAfterDecision } from '../../../apps/api/test/support.ts';

/**
 * The engine of the server, whose simulated models get into trouble if a prompt asks for it.
 * `no-usage`: the model never says what it used. `hang`: it stops writing until it is stopped.
 * `hang@review`: only the review does. `silent@review`: the review does not even begin to write.
 * `stuck`: nothing happens after the decision about an action. `slow-form`: the page never answers
 * after the form was sent.
 */
export const createTroubledEngine = (pauseMs: number): RunExecutor => {
  const mock = createMockProvider({
    pause: () => new Promise((resolve) => setTimeout(resolve, pauseMs)),
  });
  const options = {
    pauseMs,
    provider: {
      ...mock,
      stream: async function* (request, signal, call): AsyncGenerator<RunEvent> {
        let seq = 0;
        const hang = (): Promise<void> =>
          new Promise((resolve) => {
            if (signal.aborted) resolve();
            signal.addEventListener('abort', () => resolve(), { once: true });
          });
        if (request.prompt.includes('silent@review') && call?.stage === 'review') {
          await hang();
          return;
        }
        for await (const event of mock.stream(request, signal, call)) {
          if (request.prompt.includes('no-usage') && event.kind === 'usage.reported') continue;
          seq += 1;
          yield { ...event, seq };
          const isHanging =
            request.prompt.includes('hang') &&
            (!request.prompt.includes('hang@review') || call?.stage === 'review');
          if (isHanging && event.kind === 'text.delta') {
            await hang();
            return;
          }
        }
      },
    },
  } satisfies Partial<Parameters<typeof createEngine>[0]>;
  const engine = createEngine({ ...options, browser: createFakeBrowser() });
  const slowForm = createEngine({
    ...options,
    browser: createFakeBrowser((type) => (type === 'send' ? new Promise(() => {}) : undefined)),
  });
  const stuck = stuckAfterDecision(engine);
  return {
    ...engine,
    run: (input) => {
      const { prompt } = input.request;
      if (prompt.includes('slow-form')) return slowForm.run(input);
      return (prompt.includes('stuck') ? stuck : engine).run(input);
    },
  };
};
