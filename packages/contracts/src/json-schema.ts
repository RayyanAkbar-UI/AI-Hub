import { z } from 'zod';
import {
  ArtifactSchema,
  CitationSchema,
  ConsentRecordSchema,
  ConversationSchema,
  MessageSchema,
  ProjectSchema,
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
  Artifact: ArtifactSchema,
  Citation: CitationSchema,
  ConsentRecord: ConsentRecordSchema,
  Job: JobSchema,
  RunEvent: RunEventSchema,
  Error: ErrorSchema,
  LocalState: LocalStateSchema,
};

/**
 * Frozen form of the contracts, committed under schema/. Cross-field rules
 * (`refine`) cannot be expressed in JSON Schema and exist only at runtime.
 */
export const contractJsonSchema = (): Record<string, unknown> => ({
  contractVersion: CONTRACT_VERSION,
  schemas: Object.fromEntries(
    Object.entries(schemas).map(([name, schema]) => [name, z.toJSONSchema(schema)]),
  ),
});
