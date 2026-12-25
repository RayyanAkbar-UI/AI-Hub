import { z } from 'zod';
import { ErrorCodeSchema } from './errors.ts';
import { ChargeSchema, type Charge } from './money.ts';
import { ModelIdSchema, TimestampSchema, UuidSchema } from './primitives.ts';
import {
  canonicalJson,
  chargeMatchesMode,
  MAX_ADDITIONAL_MODELS,
  MAX_PROMPT_CHARS,
  OUTPUT_FORMATS,
  TaskRequestSchema,
  type TaskRequest,
} from './tasks.ts';

export const WORKFLOW_LIMITS = {
  /** Of one person, in one browser. */
  workflows: 30,
  /** The oldest finished runs go first. */
  runs: 50,
  steps: 10,
  promptParts: 20,
  promptChars: 8_000,
  inputChars: 8_000,
  /** Of the input or of one result in a prompt. Less if a prompt has many, see `composePrompt`. */
  dataChars: 8_000,
} as const;

/**
 * What a step asks, as typed parts. There is no template language: the input and the results of
 * other steps are put in as marked data, and nothing in them is read as a part.
 */
export const PromptPartSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), text: z.string().trim().min(1) }),
  /** What the person gives when they start the workflow. */
  z.strictObject({ type: z.literal('input') }),
  z.strictObject({ type: z.literal('step_result'), stepId: UuidSchema }),
]);
export type PromptPart = z.infer<typeof PromptPartSchema>;

/** The same for two parts that would put in the same data. Texts may repeat. */
const sourceKeyOf = (part: PromptPart, index: number): string =>
  part.type === 'text' ? `text ${index}` : part.type === 'input' ? 'input' : part.stepId;

const stepBase = {
  id: UuidSchema,
  title: z.string().trim().min(1).max(80),
  /** Steps that have to be complete before this one begins. */
  dependsOn: z.array(UuidSchema).max(WORKFLOW_LIMITS.steps),
};

export const WorkflowStepSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...stepBase,
    kind: z.literal('task'),
    /** Only tasks without an action outside. No workflow can approve anything for the person. */
    taskType: z.enum(['ask', 'compare', 'council', 'create']),
    modelId: ModelIdSchema,
    additionalModelIds: z.array(ModelIdSchema).min(1).max(MAX_ADDITIONAL_MODELS).optional(),
    reviewModelId: ModelIdSchema.optional(),
    outputFormat: z.enum(OUTPUT_FORMATS.create).optional(),
    prompt: z
      .array(PromptPartSchema)
      .min(1)
      .max(WORKFLOW_LIMITS.promptParts)
      .refine(
        (parts) =>
          parts.reduce((sum, part) => sum + (part.type === 'text' ? part.text.length : 0), 0) <=
          WORKFLOW_LIMITS.promptChars,
        { error: 'The text of the step is too long' },
      )
      .refine((parts) => parts.some(({ type }) => type === 'text'), {
        error: 'A step needs a text that says what to do',
      })
      .refine((parts) => new Set(parts.map(sourceKeyOf)).size === parts.length, {
        error: 'The input and every result is used once at most',
      }),
  }),
  /** The workflow waits here until the person goes on or ends it. */
  z.strictObject({ ...stepBase, kind: z.literal('approval') }),
]);
export type WorkflowStep = z.infer<typeof WorkflowStepSchema>;

/** The steps in an order in which each can run, or null if some wait for each other. */
export const orderSteps = (steps: readonly WorkflowStep[]): readonly WorkflowStep[] | null => {
  const ordered: WorkflowStep[] = [];
  const done = new Set<string>();
  while (ordered.length < steps.length) {
    // The first possible one as the person listed them, so the order is always the same.
    const next = steps.find(
      ({ id, dependsOn }) => !done.has(id) && dependsOn.every((other) => done.has(other)),
    );
    if (!next) return null;
    ordered.push(next);
    done.add(next.id);
  }
  return ordered;
};

/** Says what is wrong with one step, or nothing. */
const faultOf = (
  step: WorkflowStep,
  byId: ReadonlyMap<string, WorkflowStep>,
): string | undefined => {
  const { id, dependsOn } = step;
  if (new Set(dependsOn).size !== dependsOn.length) return 'A step is named twice';
  if (dependsOn.some((other) => other === id || !byId.has(other))) return 'There is no such step';
  if (step.kind === 'approval') return undefined;
  const { taskType, modelId, additionalModelIds: others, reviewModelId, outputFormat } = step;
  if (others && taskType !== 'compare' && taskType !== 'council') {
    return 'Only a comparison or a council has additional models';
  }
  if (
    taskType === 'compare' &&
    new Set([modelId, ...(others ?? [])]).size !== (others?.length ?? 0) + 1
  ) {
    return 'A comparison needs different models';
  }
  if (taskType === 'compare' && !others) return 'A comparison needs a second model';
  if (reviewModelId !== undefined && (taskType !== 'ask' || reviewModelId === modelId)) {
    return 'Only a question can be reviewed, by another model';
  }
  if (outputFormat && taskType !== 'create') return 'Only "create" has a file format';
  for (const part of step.prompt) {
    if (part.type !== 'step_result') continue;
    const source = byId.get(part.stepId);
    if (!dependsOn.includes(part.stepId)) return 'A step uses only results that it waits for';
    // A comparison has several answers and none that counts more.
    if (source?.kind !== 'task' || source.taskType === 'compare') return 'This step has no result';
  }
  return undefined;
};

const StepsSchema = z
  .array(WorkflowStepSchema)
  .min(1)
  .max(WORKFLOW_LIMITS.steps)
  .superRefine((steps, context) => {
    const refuse = (message: string, path: (string | number)[] = []): void =>
      context.addIssue({ code: 'custom', message, path });
    const byId = new Map(steps.map((step) => [step.id, step]));
    if (byId.size !== steps.length) {
      refuse('Every step needs an ID of its own');
      return;
    }
    let hasFault = false;
    for (const [index, step] of steps.entries()) {
      const fault = faultOf(step, byId);
      if (!fault) continue;
      hasFault = true;
      refuse(fault, [index]);
    }
    if (!hasFault && !orderSteps(steps)) refuse('Some steps wait for each other');
  });

/** Around data in a prompt. Neither data nor text can contain these two signs. */
const MARK = { open: '\u27e6', close: '\u27e7' } as const;
const END_MARK = `${MARK.open}/${MARK.close}`;
/** More than the marks of one part and the empty line around it need. */
const MARK_CHARS = 60;

/** Same length, so that no limit changes. */
const withoutMarks = (text: string): string =>
  text.replaceAll(MARK.open, '[').replaceAll(MARK.close, ']');

/** Never leaves half of a character at the end. */
const cut = (text: string, limit: number): string => {
  const part = text.slice(0, limit);
  return part.isWellFormed() || !text.isWellFormed() ? part : part.slice(0, -1);
};

/**
 * The prompt of a step. Input and results stand between marks as data, so nothing in them can look
 * like an end of the data or like another part. They share the room that the text leaves, each
 * with the same limit, so the prompt is never empty and never above `MAX_PROMPT_CHARS`, whatever
 * the input and the results are. The dry run shows it with the results left open.
 */
export const composePrompt = (
  parts: readonly PromptPart[],
  dataOf: (part: Exclude<PromptPart, { type: 'text' }>) => { label: string; text: string },
): string => {
  const texts = parts.map((part) => (part.type === 'text' ? withoutMarks(part.text) : ''));
  const count = texts.filter((text) => text === '').length;
  const used = texts.reduce((sum, text) => sum + text.length, 0) + parts.length * MARK_CHARS;
  const limit = Math.min(
    WORKFLOW_LIMITS.dataChars,
    Math.floor((MAX_PROMPT_CHARS - used) / Math.max(count, 1)),
  );
  return parts
    .map((part, index) => {
      if (part.type === 'text') return texts[index] ?? '';
      const { label, text } = dataOf(part);
      const shown = cut(withoutMarks(text), limit);
      const note = shown.length < text.length ? ', cut' : '';
      return `${MARK.open}${label}${note}${MARK.close}\n${shown}\n${END_MARK}`;
    })
    .join('\n\n');
};

/** The name of the data in the prompt: the input, or the number of the step in the workflow. */
export const labelOf = (
  steps: readonly { readonly id: string }[],
  part: Exclude<PromptPart, { type: 'text' }>,
): string =>
  part.type === 'input' ? 'input' : `step ${steps.findIndex(({ id }) => id === part.stepId) + 1}`;

/** The data of a prompt that `composePrompt` made, in order. */
const dataIn = (prompt: string): string[] =>
  Array.from(
    prompt.matchAll(/\u27e6(?!\/)[^\u27e7]*\u27e7\n([^\u27e6\u27e7]*)\n\u27e6\/\u27e7/g),
    ([, data = '']) => data,
  );

/** Steps that a person saves and runs again. Stored in the browser, like the conversations. */
export const WorkflowSchema = z.strictObject({
  id: UuidSchema,
  title: z.string().trim().min(1).max(80),
  steps: StepsSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Workflow = z.infer<typeof WorkflowSchema>;

export const StepStatusSchema = z.enum([
  'pending',
  'running',
  'waiting_approval',
  'completed',
  'failed',
  /** An earlier step did not complete, or the person ended the workflow. */
  'skipped',
  'cancelled',
]);
export type StepStatus = z.infer<typeof StepStatusSchema>;

export const StepRunSchema = z.strictObject({
  stepId: UuidSchema,
  status: StepStatusSchema,
  /**
   * Stored before the task starts. After a reload the same request goes out again, so the service
   * finds the task that exists and nothing runs or costs twice.
   */
  request: TaskRequestSchema.nullable(),
  runId: UuidSchema.nullable(),
  /** The answer that later steps may use. Null for a comparison. */
  messageId: UuidSchema.nullable(),
  /**
   * What the step has cost. Null if it did not start, while it runs, or if nobody knows. An unknown
   * one counts as the most that the step could cost.
   */
  charge: ChargeSchema.nullable(),
  errorCode: ErrorCodeSchema.nullable(),
});
export type StepRun = z.infer<typeof StepRunSchema>;

export const WorkflowRunStatusSchema = z.enum([
  'running',
  'waiting_approval',
  'completed',
  'failed',
  'cancelled',
]);
export type WorkflowRunStatus = z.infer<typeof WorkflowRunStatusSchema>;

const amountOf = (charge: Charge): number =>
  charge.kind === 'simulated' ? charge.simulatedCredits : charge.amountMicroIdr;

type TaskStep = Extract<WorkflowStep, { kind: 'task' }>;

/** A stored request may only be what its step says, and use nothing else of the person. */
const isRequestOf = (request: TaskRequest, step: TaskStep, run: RunParts): boolean => {
  const { workflow, input } = run;
  const same = (field: 'additionalModelIds' | 'reviewModelId' | 'outputFormat'): boolean =>
    canonicalJson(request[field] ?? null) === canonicalJson(step[field] ?? null);
  const data = dataIn(request.prompt);
  let index = 0;
  const expected = composePrompt(step.prompt, (part) => {
    const text = part.type === 'input' ? input : (data[index] ?? '');
    index += 1;
    return { label: labelOf(workflow.steps, part), text };
  });
  // A result that was cut has lost its rest, so only its note tells the two apart.
  const withoutNotes = (prompt: string): string =>
    prompt.replaceAll(/(\u27e6step \d+), cut/g, '$1');
  return (
    request.taskType === step.taskType &&
    request.modelId === step.modelId &&
    same('additionalModelIds') &&
    same('reviewModelId') &&
    same('outputFormat') &&
    withoutNotes(request.prompt) === withoutNotes(expected) &&
    request.memoryScope !== 'project' &&
    request.attachmentIds.length === 0 &&
    [
      request.projectId,
      request.questionId,
      request.instructionId,
      request.isTemporary,
      request.routePreference,
      request.demoSample,
    ].every((field) => field === undefined)
  );
};

/** What a step has while it has a status. */
const faultOfStepRun = (state: StepRun, step: WorkflowStep, run: RunParts): string | undefined => {
  const { status, request, runId, messageId, charge, errorCode } = state;
  const hasNothing = !request && !runId && !messageId && !charge;
  if ((status === 'failed') !== (errorCode !== null)) return 'Only a failed step has an error';
  if (step.kind === 'approval') {
    if (!hasNothing) return 'A step without a task has no request and no cost';
    if (status === 'running' || status === 'failed') return 'A person decides this step';
    return undefined;
  }
  if (status === 'waiting_approval') return 'Nobody decides about a task step';
  if ((status === 'pending' || status === 'skipped') && !hasNothing) {
    return 'A step that did not start has no request and no cost';
  }
  if (!request)
    return hasNothing && status !== 'running' && status !== 'completed'
      ? undefined
      : 'The request is missing';
  if (!isRequestOf(request, step, run)) return 'The request belongs to another step';
  // A refused start has no task and costs nothing.
  if (charge && amountOf(charge) > (runId ? amountOf(request.maxCharge) : 0)) {
    return 'The step cost more than its request allowed';
  }
  if (status === 'running' && (messageId || charge)) return 'A running step has no result yet';
  if (status === 'completed') {
    if (!runId || !charge) return 'A completed step has a task and its cost';
    if ((messageId === null) !== (step.taskType === 'compare')) {
      return 'A completed step has one answer, except for a comparison';
    }
  } else if (messageId) return 'Only a completed step has an answer for others';
  return undefined;
};

/**
 * Where a run stands: the first step that is not completed, and what every step after it must be.
 * A completed run has no such step.
 */
const POSITIONS: Readonly<
  Record<
    Exclude<WorkflowRunStatus, 'completed'>,
    { readonly current: readonly StepStatus[]; readonly later: StepStatus }
  >
> = {
  // Pending for the moment between two steps.
  running: { current: ['running', 'pending'], later: 'pending' },
  waiting_approval: { current: ['waiting_approval'], later: 'pending' },
  failed: { current: ['failed'], later: 'skipped' },
  // Skipped if the person ended the run between two steps or at a stop.
  cancelled: { current: ['cancelled', 'skipped'], later: 'skipped' },
};

/** Steps run one after the other in the order of `orderSteps`, also if they do not need each other. */
const fitsOrder = (status: WorkflowRunStatus, inOrder: readonly StepStatus[]): boolean => {
  const position = inOrder.findIndex((step) => step !== 'completed');
  const current = inOrder[position];
  if (status === 'completed' || current === undefined) {
    return status === 'completed' && current === undefined;
  }
  const allowed = POSITIONS[status];
  return (
    allowed.current.includes(current) &&
    inOrder.slice(position + 1).every((step) => step === allowed.later)
  );
};

interface RunParts {
  readonly workflow: Workflow;
  readonly input: string;
  readonly conversationId: string | null;
  readonly status: WorkflowRunStatus;
  readonly steps: readonly StepRun[];
  readonly maxCharge: Charge;
}

const faultOfRun = (run: RunParts): string | undefined => {
  const { workflow, input, conversationId, status, steps, maxCharge } = run;
  const isWhole =
    steps.length === workflow.steps.length &&
    steps.every(({ stepId }, index) => stepId === workflow.steps[index]?.id);
  if (!isWhole) return 'A run has every step once, in the order of the workflow';
  const usesInput = workflow.steps.some(
    (step) => step.kind === 'task' && step.prompt.some(({ type }) => type === 'input'),
  );
  if (usesInput && input.trim() === '') return 'This workflow needs an input';

  const hasOneKind = steps.every(
    ({ request, charge }) =>
      (!request ||
        (chargeMatchesMode(request.mode, maxCharge) &&
          request.maxCharge.kind === maxCharge.kind)) &&
      (!charge || charge.kind === maxCharge.kind),
  );
  if (!hasOneKind) return 'Every charge has the kind of the accepted one';

  const stateOf = new Map(steps.map((state) => [state.stepId, state]));
  for (const step of workflow.steps) {
    const state = stateOf.get(step.id);
    const fault = state && faultOfStepRun(state, step, run);
    if (fault) return fault;
  }
  // Every step comes after those it waits for, so this covers `dependsOn` as well.
  const inOrder = (orderSteps(workflow.steps) ?? []).flatMap(({ id }) => stateOf.get(id) ?? []);
  const statuses = inOrder.map((state) => state.status);
  if (!fitsOrder(status, statuses)) return 'The steps do not run in their order';

  const spent = steps.reduce(
    (sum, { charge, request }) =>
      sum + (charge ? amountOf(charge) : request ? amountOf(request.maxCharge) : 0),
    0,
  );
  if (spent > amountOf(maxCharge)) return 'The steps cost more than the person accepted';

  const ids = steps.flatMap(({ request, runId, messageId }) =>
    [request?.clientRequestId, runId, messageId].filter((id) => id !== undefined && id !== null),
  );
  if (new Set(ids).size !== ids.length) return 'Every request, task and answer has its own ID';

  // The first task begins the conversation, and every later one names it.
  const requests = inOrder.flatMap(({ request }) => request ?? []);
  const isOneConversation = requests.every((request, index) =>
    index === 0 ? !request.conversationId : request.conversationId === conversationId,
  );
  // A refused start has neither a task nor a conversation.
  const hasTask = steps.some(({ runId }) => runId !== null);
  if (!isOneConversation || (hasTask && conversationId === null)) {
    return 'All tasks belong to one conversation';
  }
  if (conversationId !== null && requests.length === 0) return 'No task has begun a conversation';
  return undefined;
};

/** One run of a workflow. Its tasks are ordinary questions in one conversation. */
export const WorkflowRunSchema = z
  .strictObject({
    id: UuidSchema,
    /** A copy from the start, so that a later change of the workflow changes nothing here. */
    workflow: WorkflowSchema,
    input: z.string().max(WORKFLOW_LIMITS.inputChars),
    conversationId: UuidSchema.nullable(),
    status: WorkflowRunStatusSchema,
    steps: z.array(StepRunSchema).max(WORKFLOW_LIMITS.steps),
    /** What the person has accepted for all steps together. No step starts above it. */
    maxCharge: ChargeSchema,
    /** Rises by one with every change. A change of an older one is refused. */
    revision: z.int().positive(),
    createdAt: TimestampSchema,
    updatedAt: TimestampSchema,
    finishedAt: TimestampSchema.nullable(),
  })
  .refine(
    ({ status, finishedAt }) =>
      (finishedAt === null) === (status === 'running' || status === 'waiting_approval'),
    { error: 'Only finished runs have finishedAt', path: ['finishedAt'] },
  )
  .superRefine((run, context) => {
    const message = faultOfRun(run);
    if (message) context.addIssue({ code: 'custom', message, path: ['steps'] });
  });
export type WorkflowRun = z.infer<typeof WorkflowRunSchema>;

const STEP_TRANSITIONS: Readonly<Record<StepStatus, readonly StepStatus[]>> = {
  // A step that would pass the accepted amount fails before it starts.
  pending: ['running', 'waiting_approval', 'failed', 'skipped'],
  running: ['completed', 'failed', 'cancelled'],
  waiting_approval: ['completed', 'skipped', 'cancelled'],
  completed: [],
  failed: [],
  skipped: [],
  cancelled: [],
};

/**
 * Whether `next` may be stored after `stored`, or as a new run if there is none. Both have to be
 * valid runs. What the person has accepted, and every request and result that is stored, stays as
 * it is. Valid runs keep the order of the steps, and no step skips a status, so a person decides at
 * every stop before anything after it begins. This is a check of the data. Whether an amount may be spent is decided by the service.
 */
export const isNextWorkflowRun = (stored: WorkflowRun | null, next: WorkflowRun): boolean => {
  if (!stored) {
    return (
      next.revision === 1 &&
      next.status === 'running' &&
      next.steps.every(({ status }) => status === 'pending')
    );
  }
  const fixed = ({ id, workflow, input, maxCharge, createdAt }: WorkflowRun): string =>
    canonicalJson({ id, workflow, input, maxCharge, createdAt });
  const keeps = (before: unknown, after: unknown): boolean =>
    before === null || canonicalJson(before) === canonicalJson(after);
  return (
    stored.finishedAt === null &&
    next.revision === stored.revision + 1 &&
    fixed(stored) === fixed(next) &&
    keeps(stored.conversationId, next.conversationId) &&
    stored.steps.every((before, index) => {
      const after = next.steps[index];
      // What has ended never changes.
      if (after && STEP_TRANSITIONS[before.status].length === 0) {
        return canonicalJson(before) === canonicalJson(after);
      }
      return (
        after !== undefined &&
        (after.status === before.status ||
          STEP_TRANSITIONS[before.status].includes(after.status)) &&
        // A step that runs has stored its request before.
        (before.status !== 'pending' || after.runId === null) &&
        keeps(before.request, after.request) &&
        keeps(before.runId, after.runId) &&
        keeps(before.messageId, after.messageId) &&
        keeps(before.charge, after.charge)
      );
    })
  );
};
