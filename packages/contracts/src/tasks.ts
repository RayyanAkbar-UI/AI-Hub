import { z } from 'zod';
import { DEMO_SAMPLES } from './demo-codes.ts';
import { LanguagePreferenceSchema } from './locale.ts';
import { ChargeSchema, type Charge } from './money.ts';
import { RoutePreferenceSchema } from './models.ts';
import {
  AnswerStageSchema,
  CapabilitySchema,
  CountSchema,
  MemoryRevisionSchema,
  ModelIdSchema,
  RunModeSchema,
  TimestampSchema,
  UuidSchema,
  type RunMode,
} from './primitives.ts';

export const MAX_PROMPT_CHARS = 32_000;
export const MAX_ATTACHMENTS = 20;

export const TaskTypeSchema = z.enum([
  'ask',
  'compare',
  'council',
  'create',
  'research',
  'studio',
  'agent',
  'code',
  'voice',
  'automation',
]);
export type TaskType = z.infer<typeof TaskTypeSchema>;

/** Files of the task types `create` and `studio`. */
export const OUTPUT_FORMATS = {
  create: ['docx', 'xlsx', 'pptx', 'pdf'],
  studio: ['image', 'video', 'audio'],
} as const;
export const OutputFormatSchema = z.enum([...OUTPUT_FORMATS.create, ...OUTPUT_FORMATS.studio]);
export type OutputFormat = z.infer<typeof OutputFormatSchema>;

/** What the task type `studio` can be asked for. Costs rise with `count`. */
export const MEDIA_LIMITS = { images: 4, seconds: 30 } as const;
export const MediaOptionsSchema = z.strictObject({
  /** More than one only for images. */
  count: z.int().positive().max(MEDIA_LIMITS.images),
  /** Only for images. */
  shape: z.enum(['square', 'portrait', 'landscape']).optional(),
  /** Only for video and audio. */
  seconds: z.int().positive().max(MEDIA_LIMITS.seconds).optional(),
});
export type MediaOptions = z.infer<typeof MediaOptionsSchema>;

/** With the model of the request, that makes three at most. */
export const MAX_ADDITIONAL_MODELS = 2;

const acceptsFormat = (taskType: TaskType, format: OutputFormat): boolean =>
  (taskType === 'create' || taskType === 'studio') &&
  (OUTPUT_FORMATS[taskType] as readonly OutputFormat[]).includes(format);

/** The task types of a temporary chat. */
export const TEMPORARY_TASKS: readonly TaskType[] = ['ask', 'compare', 'council'];

export const MemoryScopeSchema = z.enum(['none', 'conversation', 'project']);
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;

export const ToolPolicySchema = z.strictObject({
  allowedCapabilities: z.array(CapabilitySchema),
  /** External or sensitive actions always wait for a person. There is no opt-out in v1. */
  requireApproval: z.literal(true),
});
export type ToolPolicy = z.infer<typeof ToolPolicySchema>;

/** Mock tasks only ever cost simulated credits. Local and live tasks only cost real money. */
export const chargeMatchesMode = (mode: RunMode, charge: Charge): boolean =>
  (mode === 'mock') === (charge.kind === 'simulated');

export const TaskRequestSchema = z
  .strictObject({
    /** Idempotency key chosen by the client. */
    clientRequestId: UuidSchema,
    /**
     * The project of a new conversation. For a stored conversation it must be that
     * conversation's own project, and absent if it has none. It is never filled in.
     */
    projectId: UuidSchema.optional(),
    /** A stored conversation. If it is absent or no longer stored, a new one gets a new ID. */
    conversationId: UuidSchema.optional(),
    /**
     * Answers this stored question again. No new question is added and the earlier answers
     * stay. The prompt must be the text of the question.
     */
    questionId: UuidSchema.optional(),
    /**
     * The message that a new question follows. Null starts the conversation again from the
     * beginning. An edited question names the parent of the original, so both stay stored as
     * two branches. If it is absent, the question follows the newest message.
     */
    parentId: UuidSchema.nullable().optional(),
    modelId: ModelIdSchema,
    /**
     * compare: the other models that answer the same prompt.
     * council: the models of the critique and the synthesis. A missing one is `modelId`.
     */
    additionalModelIds: z.array(ModelIdSchema).min(1).max(MAX_ADDITIONAL_MODELS).optional(),
    /**
     * Another model checks the finished answer, only for `ask`. The review is an answer of its own
     * with the stage `review`, and never changes or hides the first one.
     */
    reviewModelId: ModelIdSchema.optional(),
    /**
     * AI Hub suggested `modelId` for this preference and the person saw it. The service makes the
     * suggestion again, for the estimate and for the start. If it differs, the service refuses with
     * INVALID_INPUT and `details.reason = "suggestion_changed"`, and never takes the other model.
     */
    routePreference: RoutePreferenceSchema.optional(),
    /** Instructions that the person has written and chosen. Needs `memoryRevision`. */
    instructionId: UuidSchema.optional(),
    /**
     * A temporary chat. Nothing of it is stored in the browser, and the server deletes the content
     * once the page has it. It uses nothing that the person has stored.
     */
    isTemporary: z.literal(true).optional(),
    mode: RunModeSchema,
    taskType: TaskTypeSchema,
    prompt: z.string().trim().min(1).max(MAX_PROMPT_CHARS),
    /** Set if the person runs a prepared demo task without changing its prompt. */
    demoSample: z.enum(DEMO_SAMPLES).optional(),
    attachmentIds: z.array(UuidSchema).max(MAX_ATTACHMENTS),
    outputFormat: OutputFormatSchema.optional(),
    /** Needs the task type `studio` and an `outputFormat`. */
    media: MediaOptionsSchema.optional(),
    memoryScope: MemoryScopeSchema,
    /**
     * `LocalState.memoryRevision` when the person asked. A task that uses notes, uploaded files or
     * instructions needs it on the server, for the estimate and for the start.
     */
    memoryRevision: MemoryRevisionSchema.optional(),
    /** A ceiling the user accepts. The server's own limits still apply. */
    maxCharge: ChargeSchema,
    maxOutputTokens: z.int().positive().max(1_000_000),
    toolPolicy: ToolPolicySchema,
    language: LanguagePreferenceSchema,
  })
  .refine((request) => chargeMatchesMode(request.mode, request.maxCharge), {
    error: 'The charge kind does not match the run mode',
    path: ['maxCharge'],
  })
  .refine(({ mode, demoSample }) => !demoSample || mode === 'mock', {
    error: 'Prepared demo tasks exist only in mock mode',
    path: ['demoSample'],
  })
  .refine(({ questionId, conversationId }) => !questionId || conversationId !== undefined, {
    error: 'A question belongs to a conversation',
    path: ['questionId'],
  })
  .refine(({ parentId, conversationId }) => parentId === undefined || conversationId, {
    error: 'A branch belongs to a conversation',
    path: ['parentId'],
  })
  .refine(({ parentId, questionId }) => parentId === undefined || !questionId, {
    error: 'A stored question already has its place',
    path: ['parentId'],
  })
  .refine(
    ({ taskType, modelId, additionalModelIds: others }) =>
      others === undefined ||
      taskType === 'council' ||
      (taskType === 'compare' && new Set([modelId, ...others]).size === others.length + 1),
    {
      error: 'Only a comparison of different models or a council has additional models',
      path: ['additionalModelIds'],
    },
  )
  .refine(
    ({ taskType, modelId, reviewModelId }) =>
      reviewModelId === undefined || (taskType === 'ask' && reviewModelId !== modelId),
    { error: 'Only a question can be reviewed, by another model', path: ['reviewModelId'] },
  )
  .refine(
    ({ isTemporary, taskType, memoryScope, attachmentIds, projectId, instructionId }) =>
      !isTemporary ||
      (TEMPORARY_TASKS.includes(taskType) &&
        memoryScope !== 'project' &&
        attachmentIds.length === 0 &&
        projectId === undefined &&
        instructionId === undefined),
    { error: 'A temporary chat uses nothing that is stored', path: ['isTemporary'] },
  )
  .refine(({ taskType, outputFormat }) => !outputFormat || acceptsFormat(taskType, outputFormat), {
    error: 'The task type cannot produce this format',
    path: ['outputFormat'],
  })
  .refine(
    ({ taskType, outputFormat, media }) =>
      !media ||
      (taskType === 'studio' &&
        outputFormat !== undefined &&
        (outputFormat === 'image'
          ? media.seconds === undefined
          : media.count === 1 && media.shape === undefined)),
    { error: 'These options do not fit the format', path: ['media'] },
  );
export type TaskRequest = z.infer<typeof TaskRequestSchema>;

/**
 * Canonical text used to detect a reused clientRequestId with a different payload.
 * Interface language is left out, because switching it must not change what a task is.
 */
export const idempotencyPayload = (request: TaskRequest): string => {
  const { language, ...rest } = request;
  return canonicalJson({ ...rest, responseLanguage: language.responseLanguage });
};

export const canonicalJson = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );

export const EstimateWarningSchema = z.enum(['low_balance', 'simulated', 'context_near_limit']);

export const EstimateSchema = z
  .strictObject({
    estimateId: UuidSchema,
    /** The state the estimate was made for. A reset makes it unusable. */
    epoch: UuidSchema,
    mode: RunModeSchema,
    priceVersion: z.string().min(1).max(100),
    worstCaseCharge: ChargeSchema,
    expiresAt: TimestampSchema,
    limits: z.strictObject({
      maxOutputTokens: z.int().positive(),
      maxSteps: z.int().positive(),
      timeoutSeconds: z.int().positive(),
    }),
    featureFlags: z.array(z.string().min(1).max(64)),
    breakdown: z.array(
      z.strictObject({
        item: z.enum(['model_input', 'model_output', 'tool', 'gateway', 'tax']),
        charge: ChargeSchema,
        /** Set if the task uses several models. */
        modelId: ModelIdSchema.optional(),
        stage: AnswerStageSchema.optional(),
      }),
    ),
    warnings: z.array(EstimateWarningSchema),
  })
  .refine((estimate) => chargeMatchesMode(estimate.mode, estimate.worstCaseCharge), {
    error: 'The charge kind does not match the run mode',
    path: ['worstCaseCharge'],
  })
  .superRefine((estimate, context) => {
    for (const [index, { charge }] of estimate.breakdown.entries()) {
      if (charge.kind === estimate.worstCaseCharge.kind) continue;
      context.addIssue({
        code: 'custom',
        message: 'Every breakdown charge must be the same kind as the total',
        path: ['breakdown', index, 'charge'],
      });
    }
  });
export type Estimate = z.infer<typeof EstimateSchema>;

export const UsageStatusSchema = z.enum(['estimated', 'confirmed', 'unresolved']);

export const UsageSchema = z
  .strictObject({
    /** The provider's own reference. Null for mock runs, which have no provider. */
    providerRequestId: z.string().min(1).max(200).nullable(),
    reportedAt: TimestampSchema,
    inputTokens: CountSchema.nullable(),
    outputTokens: CountSchema.nullable(),
    /** Already included in outputTokens when the provider reports it that way. */
    reasoningTokens: CountSchema.nullable(),
    cachedInputTokens: CountSchema.nullable(),
    toolCharge: ChargeSchema.nullable(),
    /** Total for the run, including toolCharge. */
    totalCharge: ChargeSchema,
    priceVersion: z.string().min(1).max(100),
    status: UsageStatusSchema,
  })
  .refine(({ toolCharge, totalCharge }) => (toolCharge ?? totalCharge).kind === totalCharge.kind, {
    error: 'The tool charge must be the same kind as the total',
    path: ['toolCharge'],
  });
export type Usage = z.infer<typeof UsageSchema>;
