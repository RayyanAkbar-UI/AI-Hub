import { z } from 'zod';
import { BrowserPlanSchema, BrowserStepResultSchema } from './browser.ts';
import { ArtifactSchema, CitationSchema, UsedContextListSchema } from './content.ts';
import { ErrorSchema } from './errors.ts';
import { ChargeSchema } from './money.ts';
import {
  AnswerStageSchema,
  CapabilitySchema,
  CountSchema,
  CutOffSchema,
  ModelIdSchema,
  RunModeSchema,
  TimestampSchema,
  UuidSchema,
} from './primitives.ts';
import { SourceCheckSchema } from './research.ts';
import { TaskTypeSchema, UsageSchema } from './tasks.ts';

export const JobStatusSchema = z.enum([
  'queued',
  'running',
  'waiting_approval',
  /** By the person, for a limited time. Only research and browser tasks. */
  'paused',
  'completed',
  'failed',
  'cancelled',
]);
export type JobStatus = z.infer<typeof JobStatusSchema>;

const JOB_TRANSITIONS: Readonly<Record<JobStatus, readonly JobStatus[]>> = {
  queued: ['running', 'failed', 'cancelled'],
  running: ['waiting_approval', 'paused', 'completed', 'failed', 'cancelled'],
  waiting_approval: ['running', 'failed', 'cancelled'],
  paused: ['running', 'failed', 'cancelled'],
  completed: [],
  failed: [],
  cancelled: [],
};

export const canTransitionJob = (from: JobStatus, to: JobStatus): boolean =>
  JOB_TRANSITIONS[from].includes(to);

export const isTerminalJobStatus = (status: JobStatus): boolean =>
  JOB_TRANSITIONS[status].length === 0;

export const JobSchema = z
  .strictObject({
    /** Also the runId carried by this job's events. */
    id: UuidSchema,
    ownerId: UuidSchema.nullable(),
    type: TaskTypeSchema,
    mode: RunModeSchema,
    status: JobStatusSchema,
    /** Omitted when real progress is unknown. Never estimated for appearance. */
    progress: z
      .strictObject({ completedSteps: CountSchema, totalSteps: z.int().positive() })
      .optional(),
    createdAt: TimestampSchema,
    updatedAt: TimestampSchema,
    finishedAt: TimestampSchema.nullable(),
    estimateId: UuidSchema,
    /** The state this job belongs to. It never changes, not even after a reset. */
    epoch: UuidSchema,
    /** Where the question and its answers are. New if the request named no stored one. */
    conversationId: UuidSchema.optional(),
    reservationId: UuidSchema.optional(),
    resultRefs: z.array(
      z.discriminatedUnion('type', [
        z.strictObject({ type: z.literal('message'), messageId: UuidSchema }),
        z.strictObject({ type: z.literal('artifact'), artifactId: UuidSchema }),
      ]),
    ),
    error: ErrorSchema.optional(),
    cancelRequested: z.boolean(),
  })
  .refine((job) => (job.finishedAt !== null) === isTerminalJobStatus(job.status), {
    error: 'Only finished jobs have finishedAt',
    path: ['finishedAt'],
  });
export type Job = z.infer<typeof JobSchema>;

/** Stable code that the interface maps to localized text. */
const CodeSchema = z.string().regex(/^[a-z][a-z0-9_]*$/);

const envelope = {
  runId: UuidSchema,
  /** Starts at 1 and increases by 1 within a run. */
  seq: z.int().positive(),
  timestamp: TimestampSchema,
};

export const RunEventSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...envelope,
    kind: z.literal('run.started'),
    payload: z.strictObject({ modelId: ModelIdSchema, mode: RunModeSchema }),
  }),
  /**
   * Sent once, before the first answer, by a task with `memoryScope: 'project'`, uploaded
   * files or instructions. An empty list means that nothing in the project fits.
   */
  z.strictObject({
    ...envelope,
    kind: z.literal('context.used'),
    payload: z.strictObject({ items: UsedContextListSchema }),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal('text.delta'),
    payload: z.strictObject({ messageId: UuidSchema, text: z.string().min(1) }),
  }),
  /** The next three are sent only by runs with several answers: compare, council and a review. */
  z.strictObject({
    ...envelope,
    kind: z.literal('answer.started'),
    payload: z.strictObject({
      messageId: UuidSchema,
      modelId: ModelIdSchema,
      stage: AnswerStageSchema.nullable(),
    }),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal('answer.completed'),
    /** The part of the total charge that belongs to this answer. */
    payload: z.strictObject({ messageId: UuidSchema, charge: ChargeSchema }),
  }),
  /** One answer failed. The run goes on if others can still finish. */
  z.strictObject({
    ...envelope,
    kind: z.literal('answer.failed'),
    payload: z.strictObject({ messageId: UuidSchema, error: ErrorSchema }),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal('citation.added'),
    payload: z.strictObject({ citation: CitationSchema }),
  }),
  /** Sent once for every source that a research task looked at or was refused. */
  z.strictObject({
    ...envelope,
    kind: z.literal('source.checked'),
    payload: z.strictObject({ source: SourceCheckSchema }),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal('tool.requested'),
    payload: z.strictObject({ toolCallId: UuidSchema, capability: CapabilitySchema }),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal('tool.approval_required'),
    payload: z.strictObject({
      toolCallId: UuidSchema,
      /** Exact action and destination shown to the person who decides. */
      action: z.string().min(1).max(500),
      /** Known actions are shown in the current language. Others show `action` as it is. */
      actionCode: CodeSchema.optional(),
      destination: z.string().max(500).nullable(),
      /** Exactly what would be sent. The approval covers these values and nothing else. */
      fields: z
        .array(z.strictObject({ label: z.string().min(1).max(200), value: z.string().max(500) }))
        .max(20)
        .optional(),
      worstCaseCharge: ChargeSchema.nullable(),
      expiresAt: TimestampSchema,
    }),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal('tool.decided'),
    /** Nobody decided before `expiresAt`: `expired`, which has the effect of a denial. */
    payload: z.strictObject({
      toolCallId: UuidSchema,
      outcome: z.enum(['approved', 'denied', 'expired']),
    }),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal('tool.progress'),
    payload: z.strictObject({
      toolCallId: UuidSchema,
      /** Stable code mapped to localized text by the interface. */
      stage: CodeSchema,
      completedSteps: CountSchema.nullable(),
      totalSteps: z.int().positive().nullable(),
    }),
  }),
  /** Everything that a browser task wants to do. Sent once, before its first action. */
  z.strictObject({
    ...envelope,
    kind: z.literal('browser.planned'),
    payload: z.strictObject({ toolCallId: UuidSchema, steps: BrowserPlanSchema }),
  }),
  /** Sent once for every action of the plan, in its order. */
  z.strictObject({
    ...envelope,
    kind: z.literal('browser.step'),
    payload: z.strictObject({ toolCallId: UuidSchema, step: BrowserStepResultSchema }),
  }),
  /** Nothing happens until `run.resumed`. After `expiresAt`, the run is cancelled as `timeout`. */
  z.strictObject({
    ...envelope,
    kind: z.literal('run.paused'),
    payload: z.strictObject({ expiresAt: TimestampSchema }),
  }),
  z.strictObject({ ...envelope, kind: z.literal('run.resumed'), payload: z.strictObject({}) }),
  z.strictObject({
    ...envelope,
    kind: z.literal('artifact.ready'),
    payload: z.strictObject({ artifact: ArtifactSchema }),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal('usage.reported'),
    payload: z.strictObject({ usage: UsageSchema }),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal('run.completed'),
    /** The answer, also if it was reviewed, or the synthesis of a council. Null for a comparison. */
    payload: z
      .strictObject({
        messageId: UuidSchema.nullable(),
        /** The model stopped at the longest answer allowed. It is paid like a complete one. */
        cutOff: CutOffSchema.optional(),
      })
      .refine(({ messageId, cutOff }) => !cutOff || messageId !== null, {
        error: 'Only an answer can be cut off',
        path: ['cutOff'],
      }),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal('run.failed'),
    payload: z.strictObject({ error: ErrorSchema }),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal('run.cancelled'),
    /** `deleted`: the conversation of this run was deleted, maybe in another tab. */
    payload: z.strictObject({ reason: z.enum(['user', 'timeout', 'budget', 'reset', 'deleted']) }),
  }),
]);
export type RunEvent = z.infer<typeof RunEventSchema>;
export type RunEventKind = RunEvent['kind'];

export const isTerminalEvent = (event: RunEvent): boolean =>
  event.kind === 'run.completed' || event.kind === 'run.failed' || event.kind === 'run.cancelled';
