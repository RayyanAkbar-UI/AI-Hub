import { z } from 'zod';
import { BrowserStepResultSchema } from './browser.ts';
import { LocaleSchema } from './locale.ts';
import { chargeMatchesMode, ChargeSchema } from './money.ts';
import {
  AnswerStageSchema,
  CutOffSchema,
  ModelIdSchema,
  RunModeSchema,
  Sha256Schema,
  TimestampSchema,
  UuidSchema,
} from './primitives.ts';
import { SourceCheckSchema } from './research.ts';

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
  /** A source of a research report, also one that could not be used. */
  z.strictObject({ type: z.literal('source_check'), source: SourceCheckSchema }),
  /** One line of the log of a browser task. */
  z.strictObject({ type: z.literal('browser_step'), step: BrowserStepResultSchema }),
]);
export type ContentPart = z.infer<typeof ContentPartSchema>;

/** Most notes and files that one task may use, and the most characters of all of them together. */
export const MAX_CONTEXT_ITEMS = 8;
export const MAX_CONTEXT_CHARS = 12_000;

/**
 * A note, a file or instructions that a task was given. It holds no text and no name, because it stays in the
 * answer and the run after its source is deleted. The interface looks the name up while it exists.
 */
export const UsedContextSchema = z.strictObject({
  source: z.enum(['note', 'file', 'instruction']),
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

export const MessageSchema = z
  .strictObject({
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
    stage: AnswerStageSchema.optional(),
    /** Set if the answer is not complete. Absent for every other message. */
    ending: z.enum(['stopped', 'failed']).optional(),
    /** What this answer was given from the project. Absent if the task did not ask for it. */
    usedContext: UsedContextListSchema.optional(),
    /**
     * What this answer cost, and for a task with one answer also its tool. A simulated answer has it only
     * if its task was completed. The answer of a real model also has it if it was stopped or failed and
     * its cost is known for good. Absent means that the cost is not known here, not that it is zero.
     */
    charge: ChargeSchema.optional(),
    /**
     * The task is complete and its cost is known, but its text ends at the longest answer allowed. If
     * the cost is not known, the task has failed: `ending` is then `failed`, and there is no charge.
     */
    cutOff: CutOffSchema.optional(),
  })
  .refine(
    ({ role, mode, ending, charge, cutOff }) =>
      !cutOff ||
      (role === 'assistant' && mode === 'live' && ending === undefined && charge !== undefined),
    { error: 'Only the paid answer of a real model can be cut off', path: ['cutOff'] },
  )
  .refine(
    ({ role, mode, ending, charge }) =>
      !charge || (role === 'assistant' && (ending === undefined || mode === 'live')),
    { error: 'Only a complete answer or one of a real model has a cost', path: ['charge'] },
  )
  .refine(({ mode, charge }) => !charge || chargeMatchesMode(mode, charge), {
    error: 'The charge kind does not match the run mode',
    path: ['charge'],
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

export const MAX_INSTRUCTIONS = 20;

/**
 * How AI Hub should answer, in the person's own words. Belongs to the person and not to a project.
 * Stored and used only under the `project_memory` consent, like a note.
 */
export const InstructionSchema = z.strictObject({
  id: UuidSchema,
  title: z.string().trim().min(1).max(80),
  text: z.string().trim().min(1).max(MAX_NOTE_CHARS),
  /** The interface chooses these for a new conversation and shows it. At most one has it. */
  isDefault: z.boolean(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Instruction = z.infer<typeof InstructionSchema>;

export const InstructionListSchema = z
  .array(InstructionSchema)
  .max(MAX_INSTRUCTIONS)
  .refine((items) => items.filter(({ isDefault }) => isDefault).length <= 1, {
    error: 'At most one is chosen by default',
  });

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
  /** The passage that supports the claim, exactly as it was read. `excerptSha256` is its hash. */
  excerpt: z.string().min(1).max(1_000).optional(),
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

/** `project_memory` lets notes, uploads and instructions be stored and used by tasks. `feedback` lets the questionnaire open. */
export const ConsentPurposeSchema = z.enum(['project_memory', 'feedback']);
export type ConsentPurpose = z.infer<typeof ConsentPurposeSchema>;

export const StoredConsentSchema = z.strictObject({
  purpose: ConsentPurposeSchema,
  ...ConsentRecordSchema.shape,
});
export type StoredConsent = z.infer<typeof StoredConsentSchema>;
