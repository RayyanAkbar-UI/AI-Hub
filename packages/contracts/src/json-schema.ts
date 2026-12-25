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
  UsedContextListSchema,
} from './content.ts';
import { ArtifactPreviewSchema, DocumentPlanSchema, RenderRequestSchema } from './documents.ts';
import { ErrorSchema } from './errors.ts';
import { StoredFileSchema } from './files.ts';
import { JobSchema, RunEventSchema } from './jobs.ts';
import { LanguagePreferenceSchema } from './locale.ts';
import { ModelDescriptorSchema } from './models.ts';
import { ChargeSchema } from './money.ts';
import { CONTRACT_VERSION, RunModeSchema } from './primitives.ts';
import {
  AccountExportSchema,
  AccountSchema,
  BetaSpendSchema,
  CreatedInviteSchema,
  CreateEstimateRequestSchema,
  CreateInviteRequestSchema,
  CreateProjectRequestSchema,
  CreateRunRequestSchema,
  CreditStatementSchema,
  DecideActionRequestSchema,
  DeleteItemRequestSchema,
  LibrarySchema,
  ModelListSchema,
  PauseRequestSchema,
  RedeemInviteRequestSchema,
  SaveNoteRequestSchema,
  SetMemoryConsentRequestSchema,
  SignInRequestSchema,
  UploadFileRequestSchema,
} from './server.ts';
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
  ModelList: ModelListSchema,
  RedeemInviteRequest: RedeemInviteRequestSchema,
  SignInRequest: SignInRequestSchema,
  Account: AccountSchema,
  CreditStatement: CreditStatementSchema,
  CreateEstimateRequest: CreateEstimateRequestSchema,
  CreateRunRequest: CreateRunRequestSchema,
  DecideActionRequest: DecideActionRequestSchema,
  AccountExport: AccountExportSchema,
  CreateInviteRequest: CreateInviteRequestSchema,
  CreatedInvite: CreatedInviteSchema,
  PauseRequest: PauseRequestSchema,
  BetaSpend: BetaSpendSchema,
  UsedContextList: UsedContextListSchema,
  StoredFile: StoredFileSchema,
  DocumentPlan: DocumentPlanSchema,
  RenderRequest: RenderRequestSchema,
  ArtifactPreview: ArtifactPreviewSchema,
  Library: LibrarySchema,
  CreateProjectRequest: CreateProjectRequestSchema,
  SaveNoteRequest: SaveNoteRequestSchema,
  UploadFileRequest: UploadFileRequestSchema,
  DeleteItemRequest: DeleteItemRequestSchema,
  SetMemoryConsentRequest: SetMemoryConsentRequestSchema,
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
    'parentId needs a conversationId and excludes a questionId',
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
  CreateEstimateRequest: ['request follows the rules of TaskRequest, and its mode is mock'],
  CreateRunRequest: ['request follows the rules of TaskRequest, and its mode is mock'],
  DocumentPlan: [
    'text has no control characters, except line breaks and tabs where several lines are allowed',
    'every row has one cell for each column, and every series one value for each label',
    'formulas and charts use only cells that exist in their sheet',
    'a pie chart has one series, and sheet names differ',
    'all text together and all cells together stay within DOCUMENT_LIMITS',
  ],
  RenderRequest: ['plan follows the rules of DocumentPlan'],
  ArtifactPreview: [
    'blocks follow the rules of DocumentPlan',
    'all text together stays within DOCUMENT_LIMITS.totalChars',
  ],
  StoredFile: ['displayName has no control characters and no dot or space at its end'],
  UploadFileRequest: [
    'name follows the rule of StoredFile.displayName',
    'the decoded content has at most MAX_UPLOAD_BYTES (1048576) bytes',
  ],
  UsedContextList: ['usedChars together are at most 12000', 'every sourceId is listed once'],
  Message: ['usedContext follows the rules of UsedContextList'],
  RunEvent: ['items of context.used follow the rules of UsedContextList'],
  CreditStatement: ['balance.available is granted minus reserved minus settled'],
} satisfies Partial<Record<keyof typeof schemas, readonly string[]>>;

const toJson = (io: 'input' | 'output'): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(schemas).map(([name, schema]) => [name, z.toJSONSchema(schema, { io })]),
  );

/**
 * Frozen form of the contracts, committed under schema/. `schemas` describes values after
 * parsing, with every default filled in. `acceptedInput` describes what parsing accepts, for
 * the contracts where that differs, such as data stored by an earlier minor version.
 */
export const contractJsonSchema = (): Record<string, unknown> => {
  const output = toJson('output');
  const differs = ([name, input]: [string, unknown]): boolean =>
    JSON.stringify(input) !== JSON.stringify(output[name]);
  return {
    contractVersion: CONTRACT_VERSION,
    crossFieldRules,
    schemas: output,
    acceptedInput: Object.fromEntries(Object.entries(toJson('input')).filter(differs)),
  };
};
