import type {
  Artifact,
  BrowserPlanStep,
  BrowserStepResult,
  Citation,
  AnswerStage,
  LocalState,
  Message,
  MicroIdr,
  RunEvent,
  RunMode,
  SourceCheck,
  TaskType,
  UsedContext,
  Uuid,
} from '@ai-hub/contracts';
import type { Branch } from './branches.ts';

/** One answer that is being written. Compare and council runs have several. */
export interface LiveAnswer {
  readonly messageId: Uuid;
  readonly modelId: string;
  readonly stage: AnswerStage | null;
  readonly text: string;
  readonly status: 'running' | 'completed' | 'failed';
}

export type LiveStep =
  | {
      readonly kind: 'progress';
      readonly stage: string;
      readonly completed: number | null;
      readonly total: number | null;
    }
  | { readonly kind: 'decision'; readonly outcome: 'approved' | 'denied' | 'expired' };

export type PendingApproval = Extract<RunEvent, { kind: 'tool.approval_required' }>['payload'];

/** What the screen shows of a run until its answer is stored. */
export interface ActiveRun {
  /** Null until the service has accepted the task. */
  readonly runId: Uuid | null;
  readonly conversationId: Uuid | null;
  /** The question that is being answered. */
  readonly questionId: Uuid | null;
  readonly modelId: string;
  readonly taskType: TaskType;
  /** `live` is a real answer, which costs real money. */
  readonly mode: RunMode;
  readonly lastSeq: number;
  readonly answers: readonly LiveAnswer[];
  readonly steps: readonly LiveStep[];
  readonly artifacts: readonly Artifact[];
  readonly citations: readonly Citation[];
  /** Every page that a research task looked at or was refused. */
  readonly sources: readonly SourceCheck[];
  /** What a browser task wants to do. Null until it has said so. */
  readonly plan: readonly BrowserPlanStep[] | null;
  /** What really happened with the first steps of the plan. */
  readonly log: readonly BrowserStepResult[];
  /** When a pause ends the task. Null while it is not paused. */
  readonly pausedUntil: string | null;
  readonly approval: PendingApproval | null;
  /** What the task was given from the project. Null if it did not ask for anything. */
  readonly usedContext: readonly UsedContext[] | null;
}

export const newRun = (
  modelId: string,
  taskType: TaskType = 'ask',
  mode: RunMode = 'mock',
): ActiveRun => ({
  runId: null,
  conversationId: null,
  questionId: null,
  modelId,
  taskType,
  mode,
  lastSeq: 0,
  answers: [],
  steps: [],
  artifacts: [],
  citations: [],
  sources: [],
  plan: null,
  log: [],
  pausedUntil: null,
  approval: null,
  usedContext: null,
});

const withAnswer = (
  run: ActiveRun,
  messageId: Uuid,
  change: Partial<LiveAnswer>,
): readonly LiveAnswer[] => {
  const known = run.answers.some((answer) => answer.messageId === messageId);
  const answers: readonly LiveAnswer[] = known
    ? run.answers
    : [
        ...run.answers,
        { messageId, modelId: run.modelId, stage: null, text: '', status: 'running' },
      ];
  return answers.map((answer) =>
    answer.messageId === messageId ? { ...answer, ...change } : answer,
  );
};

/** Pure. An event that was already applied, or that belongs to another run, changes nothing. */
export const applyRunEvent = (run: ActiveRun, event: RunEvent): ActiveRun => {
  if (event.runId !== run.runId || event.seq <= run.lastSeq) return run;
  const next: ActiveRun = { ...run, lastSeq: event.seq };
  switch (event.kind) {
    case 'text.delta': {
      const { messageId, text } = event.payload;
      const earlier = run.answers.find((answer) => answer.messageId === messageId)?.text ?? '';
      return { ...next, answers: withAnswer(run, messageId, { text: earlier + text }) };
    }
    case 'answer.started': {
      const { messageId, modelId, stage } = event.payload;
      return { ...next, answers: withAnswer(run, messageId, { modelId, stage }) };
    }
    case 'answer.completed':
      return {
        ...next,
        answers: withAnswer(run, event.payload.messageId, { status: 'completed' }),
      };
    case 'answer.failed':
      return { ...next, answers: withAnswer(run, event.payload.messageId, { status: 'failed' }) };
    case 'tool.progress': {
      const { stage, completedSteps, totalSteps } = event.payload;
      const step: LiveStep = {
        kind: 'progress',
        stage,
        completed: completedSteps,
        total: totalSteps,
      };
      const last = run.steps.at(-1);
      // More progress in the same stage updates its line.
      const earlier =
        last?.kind === 'progress' && last.stage === stage ? run.steps.slice(0, -1) : run.steps;
      return { ...next, steps: [...earlier, step] };
    }
    case 'tool.approval_required':
      return { ...next, approval: event.payload };
    case 'tool.decided':
      return {
        ...next,
        approval: run.approval?.toolCallId === event.payload.toolCallId ? null : run.approval,
        steps: [...run.steps, { kind: 'decision', outcome: event.payload.outcome }],
      };
    case 'artifact.ready':
      return { ...next, artifacts: [...run.artifacts, event.payload.artifact] };
    case 'citation.added':
      return { ...next, citations: [...run.citations, event.payload.citation] };
    case 'run.completed':
    case 'run.failed':
    case 'run.cancelled':
      return { ...next, approval: null, pausedUntil: null };
    case 'context.used':
      return { ...next, usedContext: event.payload.items };
    case 'source.checked':
      return { ...next, sources: [...run.sources, event.payload.source] };
    case 'browser.planned':
      return { ...next, plan: event.payload.steps };
    case 'browser.step':
      return { ...next, log: [...run.log, event.payload.step] };
    case 'run.paused':
      return { ...next, pausedUntil: event.payload.expiresAt };
    case 'run.resumed':
      return { ...next, pausedUntil: null };
    case 'run.started':
    case 'tool.requested':
    case 'usage.reported':
      return next;
  }
};

/**
 * The part of a run that this conversation may show. Its conversation must still be stored, so
 * late or repeated events never bring a deleted one back. A stored answer replaces the live one.
 * The answer to a question on another branch is not shown.
 */
export const visibleRun = (
  run: ActiveRun | null,
  state: LocalState,
  conversationId: Uuid | null,
  { turns }: Pick<Branch, 'turns'>,
): ActiveRun | null => {
  if (!run || conversationId === null || run.conversationId !== conversationId) return null;
  if (!state.conversations.some(({ id }) => id === conversationId)) return null;
  if (run.questionId !== null && !turns.has(run.questionId)) return null;
  const stored = new Set(state.messages.map(({ id }) => id));
  /** Files that the stored answers of this run already show. */
  const shown = new Set(
    state.messages
      .filter(({ runId }) => runId !== undefined && runId === run.runId)
      .flatMap(({ contentParts }) =>
        contentParts.map((part) => (part.type === 'artifact_ref' ? part.artifactId : undefined)),
      ),
  );
  /** A stored answer has the log of its task. */
  const isLogStored = state.messages.some(
    ({ runId, contentParts }) =>
      runId !== undefined &&
      runId === run.runId &&
      contentParts.some(({ type }) => type === 'browser_step' || type === 'source_check'),
  );
  return {
    ...run,
    ...(isLogStored && { sources: [], plan: null, log: [] }),
    answers: run.answers.filter(({ messageId }) => !stored.has(messageId)),
    artifacts: run.artifacts.filter(({ id }) => !shown.has(id)),
  };
};

/** The cost of a real answer. Null if it is not stored with it, which never means nothing. */
export const realCostIn = ({ charge }: Pick<Message, 'charge'>): MicroIdr | null =>
  charge?.kind === 'real' ? charge.amountMicroIdr : null;

/** Null if the cost is not known. Real money is never shown as credits. */
export const creditsIn = ({ charge }: Pick<Message, 'charge'>): number | null =>
  charge?.kind === 'simulated' ? charge.simulatedCredits : null;

export const textOf = ({ contentParts }: Message): string =>
  contentParts.map((part) => (part.type === 'text' ? part.text : '')).join('');

/**
 * A report of a research or a browser task. A model or a page has a part in its text, so it is shown
 * with `plainText`, live as well as stored.
 */
export const isReport = ({ contentParts }: Pick<Message, 'contentParts'>): boolean =>
  contentParts.some(
    ({ type }) => type === 'citation_ref' || type === 'source_check' || type === 'browser_step',
  );

export const isReportTask = (taskType: TaskType): boolean =>
  taskType === 'research' || taskType === 'agent';

/** The answers of one comparison stand side by side. Every other message stands alone. */
export const groupMessages = (messages: readonly Message[]): readonly (readonly Message[])[] => {
  const groups: Message[][] = [];
  for (const message of messages) {
    const group = groups.at(-1);
    const previous = group?.at(-1);
    const belongs =
      message.role === 'assistant' &&
      message.runId !== undefined &&
      message.runId === previous?.runId &&
      message.stage === undefined &&
      previous.stage === undefined;
    if (group && belongs) group.push(message);
    else groups.push([message]);
  }
  return groups;
};
