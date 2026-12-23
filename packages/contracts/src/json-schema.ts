import { z } from 'zod';
import {
  ArtifactSchema,
  CitationSchema,
  ConsentRecordSchema,
  ConversationSchema,
  MessageSchema,
  NoteSchema,
  ProjectSchema,
  StoredConsentSchema,
} from './content.ts';
import { ErrorSchema } from './errors.ts';
import { JobSchema, RunEventSchema } from './jobs.ts';
import { LanguagePreferenceSchema } from './locale.ts';
import { ModelDescriptorSchema } from './models.ts';
import { ChargeSchema } from './money.ts';
import { CONTRACT_VERSION, RunModeSchema } from './primitives.ts';
import { LocalStateSchema } from './state.ts';
import { EstimateSchema, TaskRequestSchema, UsageSchema } from './tasks.ts';

const schemas = {
  RunMode: RunModeSchema,
  Charge: ChargeSchema,
  LanguagePreference: LanguagePreferenceSchema,
  ModelDescriptor: ModelDescriptorSchema,
  TaskRequest: TaskRequestSchema,
  Estimate: EstimateSchema,
  Usage: UsageSchema,
  Message: MessageSchema,
  Conversation: ConversationSchema,
  Project: ProjectSchema,
  Note: NoteSchema,
  Artifact: ArtifactSchema,
  Citation: CitationSchema,
  ConsentRecord: ConsentRecordSchema,
  StoredConsent: StoredConsentSchema,
  Job: JobSchema,
  RunEvent: RunEventSchema,
  Error: ErrorSchema,
  LocalState: LocalStateSchema,
};

/**
 * Rules that compare fields. JSON Schema cannot express them, so the frozen file lists
 * them in words and only the Zod schemas enforce them.
 */
const crossFieldRules = {
  ModelDescriptor: [
    'unavailableReason is null exactly when enabled is true',
    'an enabled live model has a priceVersion',
  ],
  TaskRequest: [
    'maxCharge is simulated exactly when mode is mock',
    'demoSample is only for mock mode',
    'questionId needs a conversationId',
    'additionalModelIds is only for compare, with different models, and for council',
    'outputFormat is only for create (docx, xlsx, pptx, pdf) and studio (image, video)',
  ],
  Estimate: [
    'worstCaseCharge is simulated exactly when mode is mock',
    'every breakdown charge has the same kind as worstCaseCharge',
  ],
  Usage: ['toolCharge, when present, has the same kind as totalCharge'],
  Job: ['finishedAt is set exactly when status is completed, failed or cancelled'],
} satisfies Partial<Record<keyof typeof schemas, readonly string[]>>;

/** Frozen form of the contracts, committed under schema/. */
export const contractJsonSchema = (): Record<string, unknown> => ({
  contractVersion: CONTRACT_VERSION,
  crossFieldRules,
  schemas: Object.fromEntries(
    Object.entries(schemas).map(([name, schema]) => [name, z.toJSONSchema(schema)]),
  ),
});
