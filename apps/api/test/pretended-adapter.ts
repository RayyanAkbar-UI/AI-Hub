import { microIdr, type MicroIdr, type RunEvent, type Usage, type Uuid } from '@ai-hub/contracts';
import { randomUUID } from 'node:crypto';
import type { RealConnection, RealPriceInputs } from '../src/real.ts';

/*
 * Stands in for a real provider and its adapter. It is a part of the test process and opens no
 * connection at all. What would have left the computer is only counted.
 */

export const REAL_MODEL = 'invented-model';
export const REAL_PER_CALL = microIdr(12_000_000_001);
export const REAL_USED = microIdr(18_000_003);
export const REAL_ABOVE = microIdr(REAL_PER_CALL + 5);

/** Where a test can hold a call. Nothing has been sent before `sent`. */
export type RealStep = 'before-mark' | 'after-mark' | 'sent' | 'answered';
export const REAL_STEPS: readonly RealStep[] = ['before-mark', 'after-mark', 'sent', 'answered'];

/** The first word of a question decides what the provider does. */
export type RealScript =
  | 'answer'
  | 'cut-off'
  /** Refused by the model, with a bill. */
  | 'refused'
  /** Bills more than was reserved. */
  | 'above'
  /** Works until it is stopped, and then does not know its cost. */
  | 'wait'
  /** The same, but it learns the cost after the stop. */
  | 'late-bill'
  /** Does not react to a stop. */
  | 'ignore-stop'
  | 'throw'
  | 'two-reports'
  | 'no-report'
  | 'report-without-end'
  | 'report-then-throw'
  /** Reports, and then says nothing until it is stopped, and nothing after that. */
  | 'report-then-silence'
  | 'end-twice'
  | 'end-then-failure'
  | 'end-then-report'
  | 'end-then-throw'
  | 'end-then-silence'
  | 'report-taken-back'
  | 'text-after-report'
  | 'another-message'
  | 'simulated-report'
  | 'invalid-event'
  /** Finds something wrong before it asks for the mark. */
  | 'nothing-sent';

export interface PretendedProvider {
  readonly connection: RealConnection;
  /** The questions that arrived at the provider, and what each call was allowed to cost. */
  readonly arrived: { readonly prompt: string; readonly accepted: MicroIdr }[];
  /** Asked at every step. A test holds a call by not settling it. */
  at: (step: RealStep) => Promise<unknown> | undefined;
  hasKey: boolean;
  /** What every calculation was given. */
  readonly inputs: (RealPriceInputs | null)[];
}

export const realUsage = (amountMicroIdr: MicroIdr): Usage => ({
  providerRequestId: 'invented-1',
  reportedAt: new Date().toISOString(),
  inputTokens: 20,
  outputTokens: 30,
  reasoningTokens: 0,
  cachedInputTokens: 0,
  toolCharge: null,
  totalCharge: { kind: 'real', currency: 'IDR', amountMicroIdr },
  priceVersion: 'invented-1',
  status: 'confirmed',
});

export const createPretendedProvider = ({ callMs = 5_000 } = {}): PretendedProvider => {
  const pretended: PretendedProvider = {
    arrived: [],
    inputs: [],
    at: () => undefined,
    hasKey: true,
    connection: {
      provider: 'openai',
      callMs,
      hasUsableKey: () => pretended.hasKey,
      createProvider: (inputs) => {
        pretended.inputs.push(inputs);
        return {
          highestCostOf: () => ({
            price: 'bounded',
            amountMicroIdr: REAL_PER_CALL,
            priceVersion: 'invented-1',
          }),
          stream: async function* (request, signal, { mark }) {
            let seq = 0;
            const event = <K extends RunEvent['kind']>(
              kind: K,
              payload: Extract<RunEvent, { kind: K }>['payload'],
            ) =>
              ({
                runId: request.clientRequestId,
                seq: ++seq,
                timestamp: new Date().toISOString(),
                kind,
                payload,
              }) as RunEvent;
            const failed = (
              code: 'UNKNOWN_USAGE' | 'PROVIDER_FAILED' | 'INVALID_INPUT',
              details = {},
            ) =>
              event('run.failed', {
                error: {
                  code,
                  humanMessage: `Foreign text about ${request.prompt}`,
                  requestId: randomUUID(),
                  retryable: true,
                  details,
                },
              });
            const [script] = request.prompt.split(' ') as [RealScript];
            const messageId: Uuid = randomUUID();
            const text = (words = 'Jawaban') => event('text.delta', { messageId, text: words });
            const report = (amount = REAL_USED) =>
              event('usage.reported', { usage: realUsage(amount) });
            const stopped = new Promise((resolve) => {
              if (signal.aborted) resolve(undefined);
              signal.addEventListener('abort', resolve, { once: true });
            });

            yield event('run.started', { modelId: request.modelId, mode: 'live' });
            if (script === 'nothing-sent') {
              yield failed('INVALID_INPUT');
              return;
            }
            await pretended.at('before-mark');
            if (!(await mark())) {
              yield failed('PROVIDER_FAILED');
              return;
            }
            await pretended.at('after-mark');
            // The check and the handover are one step, without any waiting in between.
            if (signal.aborted) {
              yield failed('UNKNOWN_USAGE', { cause: 'stopped' });
              return;
            }
            pretended.arrived.push({
              prompt: request.prompt,
              accepted:
                request.maxCharge.kind === 'real' ? request.maxCharge.amountMicroIdr : microIdr(0),
            });
            await pretended.at('sent');
            if (script === 'throw') throw new Error(`Foreign text about ${request.prompt}`);
            if (script === 'ignore-stop') await new Promise(() => undefined);
            yield text();
            switch (script) {
              case 'wait':
                await stopped;
                yield failed('UNKNOWN_USAGE', { cause: 'stopped', amountMicroIdr: REAL_USED });
                return;
              case 'late-bill':
                await stopped;
                yield report();
                yield failed('PROVIDER_FAILED');
                return;
              case 'no-report':
                break;
              case 'above':
                yield report(REAL_ABOVE);
                break;
              case 'two-reports':
                yield report();
                yield report();
                break;
              case 'text-after-report':
                yield report();
                yield text();
                break;
              case 'simulated-report':
                yield event('usage.reported', {
                  usage: {
                    ...realUsage(REAL_USED),
                    totalCharge: { kind: 'simulated', simulatedCredits: 0 as never },
                  },
                });
                break;
              case 'invalid-event':
                yield text('');
                break;
              default:
                yield report();
            }
            await pretended.at('answered');
            if (script === 'report-without-end') return;
            if (script === 'report-then-throw')
              throw new Error(`Foreign text about ${request.prompt}`);
            if (script === 'report-then-silence') await new Promise(() => undefined);
            if (script === 'refused') yield failed('PROVIDER_FAILED');
            else if (script === 'report-taken-back') yield failed('UNKNOWN_USAGE');
            else {
              yield event('run.completed', {
                messageId: script === 'another-message' ? randomUUID() : messageId,
                ...(script === 'cut-off' && { cutOff: 'output_limit' as const }),
              });
              if (script === 'end-twice') yield event('run.completed', { messageId });
              if (script === 'end-then-failure') yield failed('PROVIDER_FAILED');
              if (script === 'end-then-report') yield report();
              if (script === 'end-then-throw')
                throw new Error(`Foreign text about ${request.prompt}`);
              if (script === 'end-then-silence') await new Promise(() => undefined);
            }
          },
        };
      },
    },
  };
  return pretended;
};
