import { z } from 'zod';
import { LocaleSchema } from './locale.ts';
import {
  ModelIdSchema,
  RunModeSchema,
  Sha256Schema,
  TimestampSchema,
  UuidSchema,
} from './primitives.ts';

export const ContentPartSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), text: z.string() }),
  z.strictObject({ type: z.literal('attachment_ref'), fileId: UuidSchema }),
  z.strictObject({ type: z.literal('citation_ref'), citationId: UuidSchema }),
  z.strictObject({
    type: z.literal('tool_call_result'),
    toolCallId: UuidSchema,
    outcome: z.enum(['succeeded', 'failed', 'denied']),
    summary: z.string().max(2_000),
  }),
]);
export type ContentPart = z.infer<typeof ContentPartSchema>;

export const MessageRoleSchema = z.enum(['user', 'assistant', 'tool', 'system']);

export const MessageSchema = z.strictObject({
  id: UuidSchema,
  conversationId: UuidSchema,
  role: MessageRoleSchema,
  contentParts: z.array(ContentPartSchema),
  createdAt: TimestampSchema,
  /** Previous message on this branch. */
  parentId: UuidSchema.nullable(),
  modelId: ModelIdSchema.nullable(),
  mode: RunModeSchema,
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
