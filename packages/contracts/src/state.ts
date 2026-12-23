import { z } from 'zod';
import { ConversationSchema, MessageSchema, ProjectSchema } from './content.ts';
import { SimulatedCreditsSchema } from './money.ts';
import { ModelIdSchema } from './primitives.ts';
import { MAX_PROMPT_CHARS, TaskTypeSchema } from './tasks.ts';

export const LOCAL_STATE_VERSION = 1;

export const DraftSchema = z.strictObject({
  text: z.string().max(MAX_PROMPT_CHARS),
  taskType: TaskTypeSchema,
  modelId: ModelIdSchema.nullable(),
});
export type Draft = z.infer<typeof DraftSchema>;

/**
 * Task data kept on the device. Interface preferences (language, theme) are stored
 * separately, so changing one never rewrites the other. Labels are never stored.
 */
export const LocalStateSchema = z.strictObject({
  schemaVersion: z.literal(LOCAL_STATE_VERSION),
  projects: z.array(ProjectSchema),
  conversations: z.array(ConversationSchema),
  messages: z.array(MessageSchema),
  draft: DraftSchema,
  simulatedCreditBalance: SimulatedCreditsSchema,
});
export type LocalState = z.infer<typeof LocalStateSchema>;

/** The balance is absent on purpose: only the service may change credits. */
export const LocalStatePatchSchema = LocalStateSchema.omit({
  schemaVersion: true,
  simulatedCreditBalance: true,
}).partial();
export type LocalStatePatch = z.infer<typeof LocalStatePatchSchema>;
