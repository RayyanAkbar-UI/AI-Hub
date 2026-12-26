import {
  AiHubError,
  RunEventSchema,
  type Artifact,
  type Charge,
  type DemoStage,
  type DocumentPlan,
  type ErrorCode,
  type Locale,
  type RunEvent,
  type RunMode,
  type SourceCheck,
  type TaskRequest,
  type Usage,
  type Uuid,
} from '@ai-hub/contracts';
import { practiceLibrary, type ApprovalOutcome, type PageLibrary } from '@ai-hub/fixtures';
import {
  aboutGiven,
  chunkText,
  type EarlierAnswer,
  type GivenText,
  type ModelCall,
  type ModelSelection,
} from '@ai-hub/providers';
import { browse, reportOf, type BrowserWork, type Pausing } from './browser/index.ts';
import { isSameCharge } from './charge.ts';
import type { MediaWork } from './media.ts';
import {
  planTask,
  SILENCE_LIMIT_SECONDS,
  type PlannedAnswer,
  type PriceOf,
  type TaskPlan,
  type ToolFlow,
} from './plan.ts';
import type { ReportWork } from './report.ts';
import { createResearch, type ResearchWork } from './research/index.ts';
import { MAX_PROPOSAL_CHARS } from './research/proposal.ts';

/** An event before its run gives it a number and a time. */
export type EventBody = {
  [K in RunEvent['kind']]: Pick<Extract<RunEvent, { kind: K }>, 'kind' | 'payload'>;
}[RunEvent['kind']];

/** Creates the real file of a "create" task. Each step can throw AiHubError, which ends the task. */
export interface DocumentWork {
  readonly format: DocumentPlan['format'];
  /** Checks what the model described and makes the file from it, without storing it. */
  readonly build: (description: string) => Promise<void>;
  /** Whether the finished file can be stored, before a person reads an answer about it. */
  readonly check: () => Promise<void>;
  /** The last step of the task, after its answer is complete. */
  readonly store: () => Promise<Artifact>;
}

export interface RunTaskOptions {
  readonly request: TaskRequest;
  readonly runId: Uuid;
  /** One for each planned answer, in the same order. */
  readonly answerIds: readonly Uuid[];
  readonly locale: Locale;
  /** Any adapter, or the selection of `selectModels`. */
  readonly provider: ModelSelection['provider'];
  /** Without it, every answer has the price of its simulated model. */
  readonly priceOf?: PriceOf;
  /** The sample file of a task that produces one. */
  readonly file: Artifact | null;
  /** Creates a file instead of delivering a sample. */
  readonly document?: DocumentWork | undefined;
  /** Creates images, a sound or a video instead of delivering a sample. */
  readonly media?: MediaWork | undefined;
  /** What research reads. Without it, the practice pages. */
  readonly library?: PageLibrary | undefined;
  /** Carries out a browser task for real. Without it, the task is a simulation without a browser. */
  readonly browser?: BrowserWork | undefined;
  /** Without it, nobody can pause the task. Only research and the controlled browser ask. */
  readonly pausing?: Pausing | undefined;
  /** What the person's project gives to the task, apart from the question. */
  readonly given?: readonly GivenText[] | undefined;
  /** The text of the instructions that the person has chosen for this task. */
  readonly instruction?: string | undefined;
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
export const PAUSES_PER_STAGE = 4;
/** An adapter gets this long to clean up after a call. Then the task goes on without it. */
export const CLEANUP_LIMIT_MS = 1_000;

/**
 * The price of an answer is agreed before it starts, so anything else is an error: another
 * amount, another kind of charge, or a charge for a tool. A simulated answer has no provider
 * that could give it a reference.
 */
const isPlannedUsage = (usage: Usage, { price }: PlannedAnswer, mode: RunMode): boolean =>
  isSameCharge(usage.totalCharge, price.charge) &&
  usage.toolCharge === null &&
  (mode !== 'mock' || usage.providerRequestId === null) &&
  usage.priceVersion === price.priceVersion &&
  usage.status === 'confirmed';

interface Answer extends PlannedAnswer {
  readonly id: Uuid;
}

type Settled = { readonly charge: Charge; readonly text: string } | { readonly error: AiHubError };

/** What a step of a tool really does. Returns what there is to tell about it. */
type StepWork = () => Promise<readonly EventBody[] | undefined>;

const checked = (source: SourceCheck): EventBody => ({
  kind: 'source.checked',
  payload: { source },
});

const asData = ({ stage }: Answer, text: string): EarlierAnswer => ({ role: 'data', stage, text });

/**
 * Yields what happens between the start and the end of a run. The caller adds both, because
 * only it knows whether the result was stored. Throws AiHubError if no useful result is left.
 * Ends without an error if the signal is aborted.
 */
export async function* runTask(options: RunTaskOptions): AsyncGenerator<EventBody> {
  const { request, signal, newId, pause, document, media } = options;
  const plan: TaskPlan = planTask(request, options.priceOf);
  const answers = plan.answers.map((answer, index): Answer => {
    const id = options.answerIds[index];
    if (id === undefined) throw new RangeError('Every planned answer needs an ID');
    return { ...answer, id };
  });

  /** A function, because this can change while its caller waits for something else. */
  const isStopped = (): boolean => signal.aborted;

  const fail = (code: ErrorCode, humanMessage: string, retryable = false): AiHubError =>
    new AiHubError({ code, humanMessage, requestId: newId(), retryable, details: {} });

  const invalid = (what: string): AiHubError =>
    fail('PROVIDER_INVALID_RESPONSE', `The model sent ${what}`, true);

  const hints = {
    locale: options.locale,
    ...(options.given && { given: options.given }),
    ...(options.instruction !== undefined && { instruction: options.instruction }),
    ...((document ?? media) && { makesFile: true }),
  };

  const research =
    request.taskType === 'research'
      ? createResearch({
          library: options.library ?? practiceLibrary,
          locale: options.locale,
          signal,
          now: options.now,
          wait: options.wait,
        })
      : undefined;

  const { browser } = options;
  const pausing: Pausing = options.pausing ?? {
    next: async () => undefined,
    last: () => undefined,
  };

  /** What a model proposes before the answer. Nothing about it is checked here. */
  const propose = async (
    ask: (ends: AbortSignal, call: ModelCall) => Promise<string>,
  ): Promise<string> => {
    const stopCall = new AbortController();
    const ends = AbortSignal.any([signal, stopCall.signal]);
    try {
      const proposed = ask(ends, { ...hints, stage: null });
      const silence = options
        .wait(SILENCE_LIMIT_SECONDS[request.mode] * 1_000, ends)
        .then(() => undefined);
      const proposal = await Promise.race([proposed, silence]);
      if (proposal === undefined) {
        throw fail('PROVIDER_TIMEOUT', 'The model stopped answering', true);
      }
      return proposal;
    } catch (error) {
      throw error instanceof AiHubError
        ? error
        : fail('PROVIDER_FAILED', 'The model failed unexpectedly', true);
    } finally {
      stopCall.abort();
    }
  };

  /** What really happens in the steps of a task that creates a file. */
  const documentSteps = (work: DocumentWork): Partial<Record<DemoStage, StepWork>> => {
    const { provider } = options;
    let description = '';
    return {
      writing: async () => {
        if (!provider.describeDocument) {
          throw fail('CAPABILITY_UNAVAILABLE', 'The model cannot describe a file');
        }
        description = await propose(
          async (ends, call) => provider.describeDocument?.(request, work.format, ends, call) ?? '',
        );
        return undefined;
      },
      building_file: async () => {
        await work.build(description);
        return undefined;
      },
      checking_file: async () => {
        await work.check();
        return undefined;
      },
    };
  };

  /** Every step makes one part. */
  const mediaSteps = (work: MediaWork): Partial<Record<DemoStage, StepWork>> => {
    let missing = plan.flow?.stages.length ?? 0;
    return {
      rendering: async () => {
        await work.build();
        missing -= 1;
        if (missing === 0) await work.check();
        return undefined;
      },
    };
  };

  /** A proposal that nobody can read. The call itself was complete, so its usage is known. */
  const unreadable = (): AiHubError =>
    fail('PROVIDER_FAILED', 'The model sent a proposal that cannot be read', true);

  /** The last step, writing, is the call of the model. */
  const researchSteps = (work: ResearchWork): Partial<Record<DemoStage, StepWork>> => {
    const { provider } = options;
    return {
      collecting_sources: async () => {
        if (!provider.planResearch) {
          throw fail('CAPABILITY_UNAVAILABLE', 'The model cannot plan research');
        }
        const proposal = await propose(
          async (ends, call) => provider.planResearch?.(request, ends, call) ?? '',
        );
        if (!work.plan(proposal)) throw unreadable();
        return undefined;
      },
      reading_sources: async () => (await work.read()).map(checked),
    };
  };

  /** The next event of a provider. Nothing it sends is trusted before it was checked. */
  const nextEvent = async (events: AsyncIterator<RunEvent>, seq: number): Promise<RunEvent> => {
    const timer = new AbortController();
    const silence = options
      .wait(SILENCE_LIMIT_SECONDS[request.mode] * 1_000, AbortSignal.any([signal, timer.signal]))
      .then(() => 'silence' as const);
    try {
      const next = await Promise.race([events.next(), silence]);
      if (next === 'silence') throw fail('PROVIDER_TIMEOUT', 'The model stopped answering', true);
      const event = RunEventSchema.safeParse(next.value);
      if (!event.success || event.data.seq !== seq) {
        throw invalid('something that is not the next event');
      }
      return event.data;
    } finally {
      timer.abort();
    }
  };

  /**
   * Runs the cleanup of an adapter, which only happens when its iterator ends. The call was
   * already aborted, so a waiting adapter wakes up first. Never throws, because the result of
   * the call is known by now, and a broken cleanup must not replace it.
   */
  const closeCall = async (events: AsyncIterator<RunEvent>): Promise<void> => {
    const timer = new AbortController();
    try {
      await Promise.race([events.return?.(), options.wait(CLEANUP_LIMIT_MS, timer.signal)]);
    } catch {
      // Nothing to report: the answer and its charge do not depend on it.
    } finally {
      timer.abort();
    }
  };

  /** One model call. Returns nothing if the run was aborted. */
  async function* callModel(
    answer: Answer,
    context: Pick<ModelCall, 'outcome' | 'critiqueFailed' | 'earlier' | 'sources'>,
  ): AsyncGenerator<EventBody, Settled | undefined> {
    // The other models are not its business, and neither is why the person chose this one.
    const {
      additionalModelIds: _others,
      reviewModelId: _reviewer,
      routePreference: _preference,
      instructionId: _instruction,
      ...shared
    } = request;
    const stopCall = new AbortController();
    let events: AsyncIterator<RunEvent> | undefined;
    try {
      const stream = options.provider.stream(
        { ...shared, modelId: answer.modelId },
        AbortSignal.any([signal, stopCall.signal]),
        { ...hints, stage: answer.stage, ...context },
      );
      events = stream[Symbol.asyncIterator]();
      // An adapter chooses its own IDs. They must stay the same, and never leave this function.
      let runId: Uuid | undefined;
      let messageId: Uuid | undefined;
      let charge: Charge | undefined;
      let text = '';
      for (let seq = 1; ; seq += 1) {
        const event = await nextEvent(events, seq);
        if (signal.aborted) return undefined;
        const { kind, payload } = event;
        runId ??= event.runId;
        if (event.runId !== runId) throw invalid('an event of another run');
        // The order is: start, content, usage, end. A failure can end the call at any time.
        if (kind === 'run.failed') throw new AiHubError(payload.error);
        if ((kind === 'run.started') !== (seq === 1)) throw invalid('a missing or second start');
        if (charge && kind !== 'run.completed') throw invalid('an event after its usage');
        if (kind === 'run.started') {
          if (payload.modelId !== answer.modelId || payload.mode !== request.mode) {
            throw invalid('the start of another model or mode');
          }
        } else if (kind === 'text.delta') {
          messageId ??= payload.messageId;
          if (payload.messageId !== messageId) throw invalid('text for another answer');
          text += payload.text;
          // The text for a report is a proposal, and only a checked part of it is shown.
          if (context.sources) {
            if (text.length > MAX_PROPOSAL_CHARS) throw invalid('a proposal without an end');
          } else yield { kind, payload: { ...payload, messageId: answer.id } };
        } else if (kind === 'usage.reported') {
          if (!isPlannedUsage(payload.usage, answer, request.mode))
            throw invalid('a usage that was not agreed');
          charge = payload.usage.totalCharge;
        } else if (kind === 'run.completed') {
          if (messageId === undefined) throw invalid('an answer without text');
          if (payload.messageId !== messageId) throw invalid('the end of another answer');
          if (!charge) throw fail('UNKNOWN_USAGE', 'The model did not report its usage');
          return { charge, text };
        } else throw invalid('an event it may not send');
      }
    } catch (error) {
      if (signal.aborted) return undefined;
      return {
        error:
          error instanceof AiHubError
            ? error
            : fail('PROVIDER_FAILED', 'The model failed unexpectedly', true),
      };
    } finally {
      stopCall.abort();
      if (events) await closeCall(events);
    }
  }

  /** One answer among several. Its failure is an event, so the others go on. */
  async function* callOneOfSeveral(
    answer: Answer,
    context: Pick<ModelCall, 'critiqueFailed' | 'earlier'> = {},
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
    try {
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
    } finally {
      // After a stop, or if the caller no longer reads, the other answers are still open.
      await Promise.allSettled([...open].map((calls) => calls.return(undefined)));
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
    const first = asData(draft, drafted.text);
    const criticized = yield* callOneOfSeveral(critique, { earlier: [first] });
    if (!criticized) return;
    yield* callOneOfSeveral(
      synthesis,
      'error' in criticized
        ? { critiqueFailed: true, earlier: [first] }
        : { critiqueFailed: false, earlier: [first, asData(critique, criticized.text)] },
    );
  }

  /** The review can be missing. Whatever it says, the first answer stays as it is. */
  async function* reviewed([answer, review]: readonly Answer[]): AsyncGenerator<EventBody> {
    if (!answer || !review) throw new RangeError('A review needs an answer');
    const answered = yield* callOneOfSeveral(answer);
    if (!answered) return;
    if ('error' in answered) throw answered.error;
    yield* callOneOfSeveral(review, { earlier: [asData(answer, answered.text)] });
  }

  /** Returns the decision, if one was needed. */
  async function* useTool(flow: ToolFlow): AsyncGenerator<EventBody, ApprovalOutcome | undefined> {
    const { stages, capability, approval } = flow;
    const toolCallId = newId();
    const totalSteps = stages.length;
    const work = {
      ...(document && documentSteps(document)),
      ...(media && mediaSteps(media)),
      ...(research && researchSteps(research)),
    };
    let outcome: ApprovalOutcome | undefined;
    yield { kind: 'tool.requested', payload: { toolCallId, capability } };
    for (const [completedSteps, stage] of stages.entries()) {
      if (research) await pausing.next();
      if (isStopped()) return undefined;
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
      let events: readonly EventBody[] | undefined;
      try {
        events = await work[stage]?.();
      } catch (error) {
        // A stop ends the work with an error of its own.
        if (signal.aborted) return undefined;
        throw error;
      }
      for (const event of events ?? []) {
        if (isStopped()) return undefined;
        yield event;
      }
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

  /** The report. Every word of it is fixed or belongs to a claim that was checked. */
  async function* writeReport(work: ReportWork, answer: Answer): AsyncGenerator<EventBody> {
    await pausing.next();
    pausing.last();
    if (isStopped()) return;
    const settled = yield* callModel(answer, { sources: work.sources() });
    if (!settled) return;
    const report = 'error' in settled ? undefined : await work.report(settled.text, answer.id);
    for (const source of report?.sources ?? work.unused()) {
      if (isStopped()) return;
      yield checked(source);
    }
    if (isStopped()) return;
    if ('error' in settled) throw settled.error;
    if (!report) throw unreadable();
    async function* write(text: string): AsyncGenerator<EventBody> {
      for (const part of chunkText(text)) {
        await pause(signal);
        if (isStopped()) return;
        yield { kind: 'text.delta', payload: { messageId: answer.id, text: part } };
      }
    }
    yield* write(report.before);
    for (const citation of report.citations) {
      yield* write(`\n\n• ${citation.linkedClaim}`);
      if (isStopped()) return;
      yield { kind: 'citation.added', payload: { citation } };
    }
    const about = aboutGiven({ ...hints, given: options.given, instruction: options.instruction });
    yield* write([report.after, ...about].join(''));
  }

  if (request.taskType === 'compare') {
    yield* compare();
    return;
  }
  if (request.taskType === 'council') {
    yield* council(answers);
    return;
  }
  if (request.reviewModelId !== undefined) {
    yield* reviewed(answers);
    return;
  }
  const [only] = answers;
  if (request.taskType === 'agent' && browser && plan.flow && only) {
    const { provider } = options;
    const log = yield* browse({
      work: browser,
      toolCallId: newId(),
      capability: plan.flow.capability,
      locale: options.locale,
      signal,
      now: options.now,
      wait: options.wait,
      pausing,
      approvalLimitMs: APPROVAL_LIMIT_MS,
      fail,
      propose: () => {
        if (!provider.planBrowser) {
          throw fail('CAPABILITY_UNAVAILABLE', 'The model cannot plan a browser task');
        }
        return propose(async (ends, call) => provider.planBrowser?.(request, ends, call) ?? '');
      },
      decision: options.decision,
    });
    if (log) yield* writeReport(reportOf(log, options.locale), only);
    return;
  }
  const outcome = plan.flow ? yield* useTool(plan.flow) : undefined;
  if (signal.aborted) return;
  if (research && only) {
    yield* writeReport(research, only);
    return;
  }
  if (options.file) yield { kind: 'artifact.ready', payload: { artifact: options.file } };
  for (const answer of answers) {
    const settled = yield* callModel(answer, { outcome });
    if (settled && 'error' in settled) throw settled.error;
  }
  // Last, so that a stop or a failure of the answer leaves no file behind.
  if (document && !isStopped()) {
    yield { kind: 'artifact.ready', payload: { artifact: await document.store() } };
  }
  if (media && !isStopped()) {
    for (const artifact of await media.store()) {
      yield { kind: 'artifact.ready', payload: { artifact } };
    }
  }
}
