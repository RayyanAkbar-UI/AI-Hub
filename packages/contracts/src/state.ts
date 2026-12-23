import { z } from 'zod';
import { ConversationSchema, MessageSchema, ProjectSchema } from './content.ts';
import { SimulatedCreditsSchema } from './money.ts';
import { ModelIdSchema, UuidSchema } from './primitives.ts';
import { MAX_PROMPT_CHARS, TaskTypeSchema } from './tasks.ts';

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
  draft: DraftSchema,
  simulatedCreditBalance: SimulatedCreditsSchema,
});
export type LocalState = z.infer<typeof LocalStateSchema>;
