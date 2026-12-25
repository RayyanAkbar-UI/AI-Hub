import { z } from 'zod';
import {
  ArtifactSchema,
  CitationSchema,
  ConsentRecordSchema,
  ConversationSchema,
  InstructionListSchema,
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
import { SelectionHandoffSchema, SelectionReceivedSchema } from './handoff.ts';
import { ModelDescriptorSchema, ModelSuggestionSchema } from './models.ts';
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
  SaveInstructionRequestSchema,
  SaveNoteRequestSchema,
  SetMemoryConsentRequestSchema,
  SignInRequestSchema,
  SuggestModelRequestSchema,
  UploadFileRequestSchema,
} from './server.ts';
import { LocalStateSchema } from './state.ts';
import { EstimateSchema, TaskRequestSchema, UsageSchema } from './tasks.ts';
import { WorkflowRunSchema, WorkflowSchema } from './workflows.ts';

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
  SuggestModelRequest: SuggestModelRequestSchema,
  ModelSuggestion: ModelSuggestionSchema,
  InstructionList: InstructionListSchema,
  SaveInstructionRequest: SaveInstructionRequestSchema,
  Workflow: WorkflowSchema,
  WorkflowRun: WorkflowRunSchema,
  SelectionHandoff: SelectionHandoffSchema,
  SelectionReceived: SelectionReceivedSchema,
};

/**
 * Rules that compare fields. JSON Schema cannot express them, so the frozen file lists
 * them in words and only the Zod schemas enforce them.
 */
const crossFieldRules = {
  ModelDescriptor: [
    'unavailableReason is null exactly when enabled is true',
    'an enabled live model has a priceVersion',
    'answerCharge is simulated exactly when mode is mock',
  ],
  TaskRequest: [
    'maxCharge is simulated exactly when mode is mock',
    'demoSample is only for mock mode',
    'parentId needs a conversationId and excludes a questionId',
    'questionId needs a conversationId',
    'additionalModelIds is only for compare, with different models, and for council',
    'outputFormat is only for create (docx, xlsx, pptx, pdf) and studio (image, video)',
    'reviewModelId is only for ask and differs from modelId',
    'isTemporary is only for ask, compare and council, without project, notes, files and instructions',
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
  ModelSuggestion: ['modelId and answerCharge are null exactly when reason starts with none'],
  InstructionList: ['at most one has isDefault'],
  Workflow: [
    'step IDs differ, dependsOn names other steps of the workflow once each, and no steps wait for each other',
    'a step_result names a task in dependsOn that is not a comparison',
    'models, review and format of a step follow the rules of TaskRequest, and a comparison has at least two models',
    'the text parts of one prompt together have at most 8000 characters',
  ],
  WorkflowRun: [
    'workflow follows the rules of Workflow, and request those of TaskRequest',
    'steps are those of the workflow in its order',
    'finishedAt is null exactly while status is running or waiting_approval',
    'every charge has the kind of maxCharge, and every request a mode that fits it',
  ],
  SelectionHandoff: ['source.url has no query and no fragment'],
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
