import { z } from 'zod';
import { ArtifactSchema } from './content.ts';
import { ErrorSchema } from './errors.ts';
import { ChargeSchema } from './money.ts';
import {
  CapabilitySchema,
  CountSchema,
  ModelIdSchema,
  RunModeSchema,
  TimestampSchema,
  UuidSchema,
} from './primitives.ts';
import { TaskTypeSchema, UsageSchema } from './tasks.ts';

export const JobStatusSchema = z.enum([
  'queued',
  'running',
  'waiting_approval',
  'completed',
  'failed',
  'cancelled',
]);
export type JobStatus = z.infer<typeof JobStatusSchema>;

const JOB_TRANSITIONS: Readonly<Record<JobStatus, readonly JobStatus[]>> = {
  queued: ['running', 'failed', 'cancelled'],
  running: ['waiting_approval', 'completed', 'failed', 'cancelled'],
  waiting_approval: ['running', 'failed', 'cancelled'],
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
  z.strictObject({
    ...envelope,
    kind: z.literal('text.delta'),
    payload: z.strictObject({ messageId: UuidSchema, text: z.string().min(1) }),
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
      destination: z.string().max(500).nullable(),
      worstCaseCharge: ChargeSchema.nullable(),
      expiresAt: TimestampSchema,
    }),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal('tool.progress'),
    payload: z.strictObject({
      toolCallId: UuidSchema,
      /** Stable code mapped to localized text by the interface. */
      stage: z.string().regex(/^[a-z][a-z0-9_]*$/),
      completedSteps: CountSchema.nullable(),
      totalSteps: z.int().positive().nullable(),
    }),
  }),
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
    payload: z.strictObject({ messageId: UuidSchema.nullable() }),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal('run.failed'),
    payload: z.strictObject({ error: ErrorSchema }),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal('run.cancelled'),
    payload: z.strictObject({ reason: z.enum(['user', 'timeout', 'budget', 'reset']) }),
  }),
]);
export type RunEvent = z.infer<typeof RunEventSchema>;
export type RunEventKind = RunEvent['kind'];

export const isTerminalEvent = (event: RunEvent): boolean =>
  event.kind === 'run.completed' || event.kind === 'run.failed' || event.kind === 'run.cancelled';
