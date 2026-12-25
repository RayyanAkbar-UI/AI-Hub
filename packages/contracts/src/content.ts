import { z } from 'zod';
import { LocaleSchema } from './locale.ts';
import {
  CouncilStageSchema,
  ModelIdSchema,
  RunModeSchema,
  Sha256Schema,
  TimestampSchema,
  UuidSchema,
} from './primitives.ts';

export const ContentPartSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), text: z.string() }),
  z.strictObject({ type: z.literal('attachment_ref'), fileId: UuidSchema }),
  /** A file the task produced. */
  z.strictObject({ type: z.literal('artifact_ref'), artifactId: UuidSchema }),
  z.strictObject({ type: z.literal('citation_ref'), citationId: UuidSchema }),
  z.strictObject({
    type: z.literal('tool_call_result'),
    toolCallId: UuidSchema,
    outcome: z.enum(['succeeded', 'failed', 'denied']),
    summary: z.string().max(2_000),
  }),
]);
export type ContentPart = z.infer<typeof ContentPartSchema>;

/** Most notes and files that one task may use, and the most characters of all of them together. */
export const MAX_CONTEXT_ITEMS = 8;
export const MAX_CONTEXT_CHARS = 12_000;

/**
 * A note or file that a task was given. It holds no text and no name, because it stays in the
 * answer and the run after its source is deleted. The interface looks the name up while it exists.
 */
export const UsedContextSchema = z.strictObject({
  source: z.enum(['note', 'file']),
  sourceId: UuidSchema,
  usedChars: z.int().positive().max(MAX_CONTEXT_CHARS),
  /** Only a part of the source was used. */
  isPartial: z.boolean(),
});
export type UsedContext = z.infer<typeof UsedContextSchema>;

export const UsedContextListSchema = z
  .array(UsedContextSchema)
  .max(MAX_CONTEXT_ITEMS)
  .refine((items) => items.reduce((sum, item) => sum + item.usedChars, 0) <= MAX_CONTEXT_CHARS, {
    error: 'The task was given too much text',
  })
  .refine((items) => new Set(items.map(({ sourceId }) => sourceId)).size === items.length, {
    error: 'Every source is listed once',
  });

export const MessageRoleSchema = z.enum(['user', 'assistant', 'tool', 'system']);

export const MessageSchema = z.strictObject({
  id: UuidSchema,
  conversationId: UuidSchema,
  role: MessageRoleSchema,
  contentParts: z.array(ContentPartSchema),
  createdAt: TimestampSchema,
  /**
   * Previous message on this branch. The parent of an answer is its question, so several
   * answers to one question share a parent.
   */
  parentId: UuidSchema.nullable(),
  modelId: ModelIdSchema.nullable(),
  mode: RunModeSchema,
  /** The run that wrote this answer. Tells a comparison apart from a repeated answer. */
  runId: UuidSchema.optional(),
  stage: CouncilStageSchema.optional(),
  /** Set if the answer is not complete. Absent for every other message. */
  ending: z.enum(['stopped', 'failed']).optional(),
  /** What this answer was given from the project. Absent if the task did not ask for it. */
  usedContext: UsedContextListSchema.optional(),
});
export type Message = z.infer<typeof MessageSchema>;

export const ConversationSchema = z.strictObject({
  id: UuidSchema,
  projectId: UuidSchema.nullable(),
  /** User-authored or derived from the prompt. Never a translated label. */
  title: z.string().max(200),
  mode: RunModeSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Conversation = z.infer<typeof ConversationSchema>;

export const ProjectSchema = z.strictObject({
  id: UuidSchema,
  title: z.string().min(1).max(200),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Project = z.infer<typeof ProjectSchema>;

export const MAX_NOTE_CHARS = 4_000;

/** Written by the person. Stored and used only while they consent. */
export const NoteSchema = z.strictObject({
  id: UuidSchema,
  projectId: UuidSchema,
  text: z.string().trim().min(1).max(MAX_NOTE_CHARS),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Note = z.infer<typeof NoteSchema>;

export const ArtifactSchema = z.strictObject({
  id: UuidSchema,
  ownerId: UuidSchema.nullable(),
  jobId: UuidSchema.nullable(),
  /** Suggested download name. Never used as a storage path. */
  displayName: z
    .string()
    .min(1)
    .max(150)
    .regex(/^[^/\\:*?"<>|]+$/),
  mime: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/),
  extension: z.string().regex(/^[a-z0-9]{1,10}$/),
  sha256: Sha256Schema,
  sizeBytes: z.int().nonnegative(),
  storageKey: z.string().min(1).max(300),
  sourceMode: RunModeSchema,
  createdAt: TimestampSchema,
  /** An image that shows what this file looks like. */
  previewArtifactId: UuidSchema.optional(),
});
export type Artifact = z.infer<typeof ArtifactSchema>;

export const CitationSchema = z.strictObject({
  id: UuidSchema,
  sourceUrl: z.url({ protocol: /^https?$/ }),
  title: z.string().min(1).max(500),
  retrievedAt: TimestampSchema,
  excerptSha256: Sha256Schema,
  linkedClaim: z.string().min(1).max(2_000),
  /** `mock` marks a demo fixture that was never retrieved from the web. */
  sourceMode: RunModeSchema,
});
export type Citation = z.infer<typeof CitationSchema>;

export const ConsentRecordSchema = z.strictObject({
  consentVersion: z.string().min(1).max(50),
  /** Language on screen when the person decided. Switching later changes nothing. */
  displayedLocale: LocaleSchema,
  grantedAt: TimestampSchema,
  revokedAt: TimestampSchema.nullable(),
});
export type ConsentRecord = z.infer<typeof ConsentRecordSchema>;

/** `project_memory` lets notes be stored and used by tasks. `feedback` lets the questionnaire open. */
export const ConsentPurposeSchema = z.enum(['project_memory', 'feedback']);
export type ConsentPurpose = z.infer<typeof ConsentPurposeSchema>;

export const StoredConsentSchema = z.strictObject({
  purpose: ConsentPurposeSchema,
  ...ConsentRecordSchema.shape,
});
export type StoredConsent = z.infer<typeof StoredConsentSchema>;
