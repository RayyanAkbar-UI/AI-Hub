import { z } from 'zod';
import {
  ArtifactSchema,
  CitationSchema,
  ConversationSchema,
  InstructionListSchema,
  MessageSchema,
  NoteSchema,
  ProjectSchema,
  StoredConsentSchema,
} from './content.ts';
import { StoredFileSchema } from './files.ts';
import { SimulatedCreditsSchema } from './money.ts';
import { MemoryRevisionSchema, ModelIdSchema, UuidSchema } from './primitives.ts';
import { MAX_PROMPT_CHARS, TaskTypeSchema } from './tasks.ts';
import { OccurrenceListSchema, SCHEDULE_LIMITS, ScheduleSchema } from './schedules.ts';
import { WORKFLOW_LIMITS, WorkflowRunSchema, WorkflowSchema } from './workflows.ts';

export const LOCAL_STATE_VERSION = 2;

export const DraftSchema = z.strictObject({
  text: z.string().max(MAX_PROMPT_CHARS),
  taskType: TaskTypeSchema,
  modelId: ModelIdSchema.nullable(),
  /** New for every edit. A run clears the draft only if it still has the submitted edit. */
  editId: UuidSchema,
});
export type Draft = z.infer<typeof DraftSchema>;

/** `upgraded` marks data converted from version 1. A reset always creates `new` state. */
export const StateOriginSchema = z.enum(['new', 'upgraded']);
export type StateOrigin = z.infer<typeof StateOriginSchema>;

/**
 * Task data kept on the device. Interface preferences (language, theme) are stored
 * separately, so changing one never rewrites the other. Labels are never stored.
 */
export const LocalStateSchema = z.strictObject({
  schemaVersion: z.literal(LOCAL_STATE_VERSION),
  /** Random, and replaced by every reset. Work from another epoch may not write. */
  epoch: UuidSchema,
  origin: StateOriginSchema,
  projects: z.array(ProjectSchema),
  conversations: z.array(ConversationSchema),
  messages: z.array(MessageSchema),
  /** The three lists below came with contract 2.1.0. Data stored before it has none. */
  notes: z.array(NoteSchema).default([]),
  citations: z.array(CitationSchema).default([]),
  /** Every decision is kept. At most one record of a purpose is not revoked. */
  consents: z.array(StoredConsentSchema).default([]),
  /**
   * Both lists came with contract 2.5.0 and hold no bytes. Always empty in the demo, which stores
   * no files: `AiHubClient.files` is absent there.
   */
  files: z.array(StoredFileSchema).default([]),
  artifacts: z.array(ArtifactSchema).default([]),
  /** Of the same moment as the lists above. Stays 0 in the demo. */
  memoryRevision: MemoryRevisionSchema.default(0),
  /** The next three came with contract 2.7.0. */
  instructions: InstructionListSchema.default([]),
  workflows: z.array(WorkflowSchema).max(WORKFLOW_LIMITS.workflows).default([]),
  workflowRuns: z.array(WorkflowRunSchema).max(WORKFLOW_LIMITS.runs).default([]),
  /** Both came with contract 2.9.0. */
  schedules: z.array(ScheduleSchema).max(SCHEDULE_LIMITS.schedules).default([]),
  occurrences: OccurrenceListSchema.default([]),
  draft: DraftSchema,
  simulatedCreditBalance: SimulatedCreditsSchema,
});
export type LocalState = z.infer<typeof LocalStateSchema>;
