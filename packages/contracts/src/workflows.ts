import { z } from 'zod';
import { ErrorCodeSchema } from './errors.ts';
import { ChargeSchema } from './money.ts';
import { ModelIdSchema, TimestampSchema, UuidSchema } from './primitives.ts';
import {
  chargeMatchesMode,
  MAX_ADDITIONAL_MODELS,
  OUTPUT_FORMATS,
  TaskRequestSchema,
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
  /** Of the result of one step in the prompt of another. More is cut, and the prompt says so. */
  resultChars: 8_000,
} as const;

/**
 * What a step asks, as typed parts. There is no template language: the input and the results of
 * other steps are put in as marked data, and nothing in them is read as a part.
 */
export const PromptPartSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), text: z.string().min(1) }),
  /** What the person gives when they start the workflow. */
  z.strictObject({ type: z.literal('input') }),
  z.strictObject({ type: z.literal('step_result'), stepId: UuidSchema }),
]);
export type PromptPart = z.infer<typeof PromptPartSchema>;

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
      ),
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
  /** What the step has cost. Null while it is not known. */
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

/** One run of a workflow. Its tasks are ordinary questions in one conversation. */
export const WorkflowRunSchema = z
  .strictObject({
    id: UuidSchema,
    /** A copy from the start, so that a later change of the workflow changes nothing here. */
    workflow: WorkflowSchema,
    input: z.string().max(WORKFLOW_LIMITS.inputChars),
    conversationId: UuidSchema.nullable(),
    status: WorkflowRunStatusSchema,
    steps: z.array(StepRunSchema),
    /** What the person has accepted for all steps together. No step starts above it. */
    maxCharge: ChargeSchema,
    /** Rises by one with every change. A change of an older one is refused. */
    revision: z.int().positive(),
    createdAt: TimestampSchema,
    updatedAt: TimestampSchema,
    finishedAt: TimestampSchema.nullable(),
  })
  .refine(
    ({ workflow, steps }) =>
      steps.length === workflow.steps.length &&
      steps.every(({ stepId }, index) => stepId === workflow.steps[index]?.id),
    { error: 'A run has every step once, in the order of the workflow', path: ['steps'] },
  )
  .refine(
    ({ status, finishedAt }) =>
      (finishedAt === null) === (status === 'running' || status === 'waiting_approval'),
    { error: 'Only finished runs have finishedAt', path: ['finishedAt'] },
  )
  .refine(
    ({ steps, maxCharge }) =>
      steps.every(
        ({ request, charge }) =>
          (!request || chargeMatchesMode(request.mode, maxCharge)) &&
          (!charge || charge.kind === maxCharge.kind),
      ),
    { error: 'Every charge has the kind of the accepted one', path: ['steps'] },
  );
export type WorkflowRun = z.infer<typeof WorkflowRunSchema>;
