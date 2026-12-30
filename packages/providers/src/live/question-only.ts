import { LiveTaskRequestSchema, LocaleSchema, type RunEvent } from '@ai-hub/contracts';
import { createEvents, createFail } from '../provider.ts';
import type { LiveCall, LiveModelProvider } from './live-provider.ts';

/** All that the engine may say about a real call. Everything else would be content or a tool. */
const HINTS: readonly string[] = ['locale', 'stage', 'mark'] satisfies readonly (keyof LiveCall)[];

const isOnlyQuestion = (call: LiveCall): boolean =>
  Reflect.ownKeys(call).every((name) => typeof name === 'string' && HINTS.includes(name)) &&
  LocaleSchema.safeParse(call.locale).success &&
  call.stage === null;

/**
 * The only form in which the server gets an adapter: one single question, as ADR-027 allows it. The
 * adapters could also pass on notes, files, pages and earlier answers. Here a task or a call that
 * brings any of them is refused as a whole, before the start is stored and before anything is sent.
 */
export const onlyQuestions = (
  provider: LiveModelProvider,
): Pick<LiveModelProvider, 'highestCostOf' | 'stream'> => ({
  highestCostOf: provider.highestCostOf,
  stream: async function* (request, signal, call): AsyncGenerator<RunEvent> {
    const checked = LiveTaskRequestSchema.safeParse(request);
    if (!checked.success || !isOnlyQuestion(call)) {
      const event = createEvents(crypto.randomUUID(), () => new Date());
      const fail = createFail(() => crypto.randomUUID());
      const { data } = fail('INVALID_INPUT', 'Only a single question may go to a real provider');
      yield event('run.failed', { error: data });
      return;
    }
    const { locale, mark } = call;
    // Built again, so that nothing else can come along.
    yield* provider.stream(checked.data, signal, { locale, stage: null, mark });
  },
});
