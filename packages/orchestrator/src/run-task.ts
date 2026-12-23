import {
  AiHubError,
  RunEventSchema,
  type Artifact,
  type Charge,
  type ErrorCode,
  type Locale,
  type RunEvent,
  type TaskRequest,
  type Usage,
  type Uuid,
} from '@ai-hub/contracts';
import { MOCK_PRICE_VERSION, type ApprovalOutcome } from '@ai-hub/fixtures';
import { MOCK_ANSWER_CREDITS, type MockProvider } from '@ai-hub/providers';
import {
  planTask,
  SILENCE_LIMIT_SECONDS,
  type PlannedAnswer,
  type TaskPlan,
  type ToolFlow,
} from './plan.ts';

/** An event before its run gives it a number and a time. */
export type EventBody = {
  [K in RunEvent['kind']]: Pick<Extract<RunEvent, { kind: K }>, 'kind' | 'payload'>;
}[RunEvent['kind']];

export interface RunTaskOptions {
  readonly request: TaskRequest;
  readonly runId: Uuid;
  /** One for each planned answer, in the same order. */
  readonly answerIds: readonly Uuid[];
  readonly locale: Locale;
  readonly provider: MockProvider;
  /** The sample file of a task that produces one. */
  readonly file: Artifact | null;
  readonly signal: AbortSignal;
  readonly now: () => Date;
  readonly newId: () => Uuid;
  /** One short step of simulated work. Resolves early if the signal is aborted. */
  readonly pause: (signal: AbortSignal) => Promise<void>;
  /** Resolves after this time, or early if the signal is aborted. */
  readonly wait: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  /**
   * Called after `tool.approval_required` was sent. It must settle at the time the event names,
   * and if the signal is aborted.
   */
  readonly decision: (toolCallId: Uuid) => Promise<ApprovalOutcome>;
}

export const APPROVAL_LIMIT_MS = 2 * 60_000;
const PAUSES_PER_STAGE = 4;

/**
 * The price of a simulated answer is fixed, so anything else is an error: another amount, real
 * money, a charge for a tool, or a reference to a provider that does not exist.
 */
const isPlannedUsage = (usage: Usage): boolean =>
  usage.totalCharge.kind === 'simulated' &&
  usage.totalCharge.simulatedCredits === MOCK_ANSWER_CREDITS &&
  usage.toolCharge === null &&
  usage.providerRequestId === null &&
  usage.priceVersion === MOCK_PRICE_VERSION &&
  usage.status === 'confirmed';

interface Answer extends PlannedAnswer {
  readonly id: Uuid;
}

type Settled = { readonly charge: Charge } | { readonly error: AiHubError };

/**
 * Yields what happens between the start and the end of a run. The caller adds both, because
 * only it knows whether the result was stored. Throws AiHubError if no useful result is left.
 * Ends without an error if the signal is aborted.
 */
export async function* runTask(options: RunTaskOptions): AsyncGenerator<EventBody> {
  const { request, signal, newId, pause } = options;
  const plan: TaskPlan = planTask(request);
  const answers = plan.answers.map((answer, index): Answer => {
    const id = options.answerIds[index];
    if (id === undefined) throw new RangeError('Every planned answer needs an ID');
    return { ...answer, id };
  });

  const fail = (code: ErrorCode, humanMessage: string, retryable = false): AiHubError =>
    new AiHubError({ code, humanMessage, requestId: newId(), retryable, details: {} });

  /** The next event of a provider. Nothing it sends is trusted before it was checked. */
  const nextEvent = async (events: AsyncIterator<RunEvent>, seq: number): Promise<RunEvent> => {
    const timer = new AbortController();
    const silence = options
      .wait(SILENCE_LIMIT_SECONDS * 1_000, AbortSignal.any([signal, timer.signal]))
      .then(() => 'silence' as const);
    try {
      const next = await Promise.race([events.next(), silence]);
      if (next === 'silence') throw fail('PROVIDER_TIMEOUT', 'The model stopped answering', true);
      const event = RunEventSchema.safeParse(next.value);
      if (!event.success || event.data.runId !== options.runId || event.data.seq !== seq) {
        throw fail('VALIDATION_FAILED', 'The model sent something that is not the next event');
      }
      return event.data;
    } finally {
      timer.abort();
    }
  };

  /** One model call. Returns nothing if the run was aborted. */
  async function* callModel(
    answer: Answer,
    context: { readonly outcome?: ApprovalOutcome | undefined; readonly critiqueFailed?: boolean },
  ): AsyncGenerator<EventBody, Settled | undefined> {
    const { additionalModelIds: _others, ...shared } = request;
    const stopCall = new AbortController();
    try {
      const stream = options.provider.stream(
        { ...shared, modelId: answer.modelId },
        AbortSignal.any([signal, stopCall.signal]),
        {
          runId: options.runId,
          messageId: answer.id,
          locale: options.locale,
          stage: answer.stage,
          ...context,
        },
      );
      const events = stream[Symbol.asyncIterator]();
      const invalid = (what: string): AiHubError =>
        fail('VALIDATION_FAILED', `The model sent ${what}`);
      let hasText = false;
      let charge: Charge | undefined;
      for (let seq = 1; ; seq += 1) {
        const { kind, payload } = await nextEvent(events, seq);
        if (signal.aborted) return undefined;
        // The order is: start, content, usage, end. A failure can end the call at any time.
        if (kind === 'run.failed') throw new AiHubError(payload.error);
        if ((kind === 'run.started') !== (seq === 1)) throw invalid('a missing or second start');
        if (charge && kind !== 'run.completed') throw invalid('an event after its usage');
        if (kind === 'run.started') {
          if (payload.modelId !== answer.modelId || payload.mode !== request.mode) {
            throw invalid('the start of another model or mode');
          }
        } else if (kind === 'text.delta') {
          if (payload.messageId !== answer.id) throw invalid('text for another answer');
          hasText = true;
          yield { kind, payload };
        } else if (kind === 'citation.added') {
          if (request.taskType !== 'research' || payload.citation.sourceMode !== request.mode) {
            throw invalid('a source that does not belong to this task');
          }
          yield { kind, payload };
        } else if (kind === 'usage.reported') {
          if (!isPlannedUsage(payload.usage)) throw invalid('a usage that was not agreed');
          charge = payload.usage.totalCharge;
        } else if (kind === 'run.completed') {
          if (payload.messageId !== answer.id) throw invalid('the end of another answer');
          if (!hasText) throw invalid('an answer without text');
          if (!charge) throw fail('UNKNOWN_USAGE', 'The model did not report its usage');
          return { charge };
        } else throw invalid('an event it may not send');
      }
    } catch (error) {
      if (signal.aborted) return undefined;
      return {
        error:
          error instanceof AiHubError
            ? error
            : fail('CAPABILITY_UNAVAILABLE', 'The model failed unexpectedly', true),
      };
    } finally {
      stopCall.abort();
    }
  }

  /** One answer among several. Its failure is an event, so the others go on. */
  async function* callOneOfSeveral(
    answer: Answer,
    context: { readonly critiqueFailed?: boolean } = {},
  ): AsyncGenerator<EventBody, Settled | undefined> {
    const { id: messageId, modelId, stage } = answer;
    yield { kind: 'answer.started', payload: { messageId, modelId, stage } };
    const settled = yield* callModel(answer, context);
    if (!settled) return undefined;
    yield 'error' in settled
      ? { kind: 'answer.failed', payload: { messageId, error: settled.error.data } }
      : { kind: 'answer.completed', payload: { messageId, charge: settled.charge } };
    return settled;
  }

  /** Takes one event of each answer in turn, so that the order never depends on timing. */
  async function* compare(): AsyncGenerator<EventBody> {
    const open = new Set(answers.map((answer) => callOneOfSeveral(answer)));
    const results: (Settled | undefined)[] = [];
    while (open.size > 0) {
      for (const calls of [...open]) {
        const next = await calls.next();
        if (signal.aborted) return;
        if (next.done) {
          results.push(next.value);
          open.delete(calls);
        } else yield next.value;
      }
    }
    const [first] = results;
    if (first && 'error' in first && results.every((result) => result && 'error' in result)) {
      throw first.error;
    }
  }

  /** The critique can be missing. Without a draft there is nothing to work on. */
  async function* council([
    draft,
    critique,
    synthesis,
  ]: readonly Answer[]): AsyncGenerator<EventBody> {
    if (!draft || !critique || !synthesis) throw new RangeError('A council has three stages');
    const drafted = yield* callOneOfSeveral(draft);
    if (!drafted) return;
    if ('error' in drafted) throw drafted.error;
    const criticized = yield* callOneOfSeveral(critique);
    if (!criticized) return;
    yield* callOneOfSeveral(synthesis, { critiqueFailed: 'error' in criticized });
  }

  /** Returns the decision, if one was needed. */
  async function* useTool(flow: ToolFlow): AsyncGenerator<EventBody, ApprovalOutcome | undefined> {
    const { stages, capability, approval } = flow;
    const toolCallId = newId();
    const totalSteps = stages.length;
    let outcome: ApprovalOutcome | undefined;
    yield { kind: 'tool.requested', payload: { toolCallId, capability } };
    for (const [completedSteps, stage] of stages.entries()) {
      if (approval?.before === stage) {
        const { action, actionCode, destination } = approval;
        const expiresAt = new Date(options.now().getTime() + APPROVAL_LIMIT_MS).toISOString();
        yield {
          kind: 'tool.approval_required',
          payload: {
            toolCallId,
            action,
            actionCode,
            destination,
            worstCaseCharge: null,
            expiresAt,
          },
        };
        outcome = await options.decision(toolCallId);
        if (signal.aborted) return undefined;
        yield { kind: 'tool.decided', payload: { toolCallId, outcome } };
        if (outcome !== 'approved') return outcome;
      }
      yield { kind: 'tool.progress', payload: { toolCallId, stage, completedSteps, totalSteps } };
      for (let count = 0; count < PAUSES_PER_STAGE; count += 1) {
        await pause(signal);
        if (signal.aborted) return undefined;
      }
    }
    const last = stages.at(-1);
    if (last) {
      const done = { toolCallId, stage: last, completedSteps: totalSteps, totalSteps };
      yield { kind: 'tool.progress', payload: done };
    }
    return outcome;
  }

  if (request.taskType === 'compare') {
    yield* compare();
    return;
  }
  if (request.taskType === 'council') {
    yield* council(answers);
    return;
  }
  const outcome = plan.flow ? yield* useTool(plan.flow) : undefined;
  if (signal.aborted) return;
  if (options.file) yield { kind: 'artifact.ready', payload: { artifact: options.file } };
  for (const answer of answers) {
    const settled = yield* callModel(answer, { outcome });
    if (settled && 'error' in settled) throw settled.error;
  }
}
