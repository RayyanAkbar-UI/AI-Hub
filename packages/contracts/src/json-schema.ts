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
  AccountAccessSchema,
  BudgetStatusSchema,
  FeedbackListSchema,
  FeedbackSchema,
  HeldReservationListSchema,
  InviteListSchema,
  OwnFeedbackListSchema,
  ReserveRequestSchema,
  SendFeedbackRequestSchema,
  SetStatisticsConsentRequestSchema,
  SettleHeldRequestSchema,
  StatisticsSummarySchema,
  UsageStatisticSchema,
} from './beta.ts';
import {
  CreateLiveEstimateRequestSchema,
  CreateLiveRunRequestSchema,
  LiveHeldListSchema,
  LiveStatusSchema,
  SettleLiveHeldRequestSchema,
} from './live.ts';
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
import { BrowserActionSchema, BrowserPlanSchema, BrowserStepResultSchema } from './browser.ts';
import { SourceCheckSchema } from './research.ts';
import { OccurrenceSchema, ScheduleSchema } from './schedules.ts';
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
  SourceCheck: SourceCheckSchema,
  BrowserAction: BrowserActionSchema,
  BrowserPlan: BrowserPlanSchema,
  BrowserStepResult: BrowserStepResultSchema,
  Schedule: ScheduleSchema,
  Occurrence: OccurrenceSchema,
  SelectionHandoff: SelectionHandoffSchema,
  SelectionReceived: SelectionReceivedSchema,
  AccountAccess: AccountAccessSchema,
  InviteList: InviteListSchema,
  BudgetStatus: BudgetStatusSchema,
  HeldReservationList: HeldReservationListSchema,
  SettleHeldRequest: SettleHeldRequestSchema,
  ReserveRequest: ReserveRequestSchema,
  SetStatisticsConsentRequest: SetStatisticsConsentRequestSchema,
  UsageStatistic: UsageStatisticSchema,
  StatisticsSummary: StatisticsSummarySchema,
  Feedback: FeedbackSchema,
  SendFeedbackRequest: SendFeedbackRequestSchema,
  OwnFeedbackList: OwnFeedbackListSchema,
  FeedbackList: FeedbackListSchema,
  CreateLiveEstimateRequest: CreateLiveEstimateRequestSchema,
  CreateLiveRunRequest: CreateLiveRunRequestSchema,
  LiveStatus: LiveStatusSchema,
  LiveHeldList: LiveHeldListSchema,
  SettleLiveHeldRequest: SettleLiveHeldRequestSchema,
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
    'outputFormat is only for create (docx, xlsx, pptx, pdf) and studio (image, video, audio)',
    'media needs studio and an outputFormat. An image has no seconds, and video and audio have count 1 and no shape',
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
  Message: [
    'usedContext follows the rules of UsedContextList',
    'charge is only for an assistant message, together with ending only in live mode, and is simulated exactly when mode is mock',
    'cutOff is only for an assistant message in live mode with a charge and without ending',
    'source_check follows the rules of SourceCheck, and browser_step those of BrowserStepResult',
  ],
  SourceCheck: ['reason is set exactly when outcome is blocked or failed'],
  BrowserPlan: ['needsApproval is true for every submit'],
  BrowserStepResult: [
    'reason is set exactly when outcome is blocked or failed',
    'screenshotId is set exactly for a screenshot with the outcome done',
  ],
  Schedule: ['timeZone is an IANA name that the runtime knows', 'every weekday is named once'],
  Occurrence: [
    'workflowRunId and maxCharge are set exactly when outcome is started',
    'maxCharge is simulated',
  ],
  LocalState: ['every scheduleId with its dueAt is in occurrences once'],
  RunEvent: [
    'cutOff of run.completed needs a messageId',
    'items of context.used follow the rules of UsedContextList',
    'source.checked, browser.planned and browser.step follow the rules of SourceCheck, BrowserPlan and BrowserStepResult',
  ],
  ModelSuggestion: ['modelId and answerCharge are null exactly when reason starts with none'],
  InstructionList: ['at most one has isDefault'],
  Workflow: [
    'step IDs differ, dependsOn names other steps of the workflow once each, and no steps wait for each other',
    'a step_result names a task in dependsOn that is not a comparison',
    'models, review and format of a step follow the rules of TaskRequest, and a comparison has at least two models',
    'a prompt has at least one text part, at most 8000 characters of text, and uses the input and each result once at most',
  ],
  WorkflowRun: [
    'workflow follows the rules of Workflow, and request those of TaskRequest',
    'steps are those of the workflow, stored in the order of the workflow',
    'in the order of orderSteps, the completed steps come first. Then comes one current step, and after it only pending ones, or only skipped ones if the run failed or was cancelled',
    'request has the task type, models, review, format and prompt of its step (composePrompt), and no project, notes, files, instructions, temporary chat, suggestion or sample',
    'an approval step has no request, runId, messageId and charge, and neither has a task step that is pending or skipped',
    'a running step has a request, a completed one also runId, charge and, except for a comparison, messageId. Exactly a failed one has errorCode',
    'the current step is running or pending in a running run, waiting_approval in a waiting one, failed in a failed one, and cancelled or skipped in a cancelled one. A completed run has only completed steps',
    'finishedAt is null exactly while status is running or waiting_approval',
    'the first request begins the conversation, and all others name conversationId',
    'every clientRequestId, runId and messageId is used once',
    'every charge has the kind of maxCharge and is within its request, and all together, with the request limit of every step whose charge is null, are within maxCharge',
    'input is not blank if a step uses it',
  ],
  SelectionHandoff: [
    'text and source.title are in the form that cleanSelection returns, without hidden or direction characters and without space at both ends',
    'source.url is http or https, without name, password, query and fragment, in the form that sourceUrlOf returns, with at most 2000 characters',
  ],
  CreditStatement: ['balance.available is granted minus reserved minus settled'],
  AccountAccess: [
    'endsAt is set if state is expired or revoked',
    'deletesAt is set exactly when endsAt is, and is later',
  ],
  InviteList: ['accessEndsAt is null for an open invite'],
  BudgetStatus: [
    'integrity is inconsistent exactly if reserved and settled together are above limit, held.credits is above reserved, or a number in reconciliation.differences is not 0',
    'pauseReason is set if integrity is inconsistent',
    'alertPercent is the highest of 0, 50, 75 and 90 that reserved and settled together reach',
  ],
  CreateLiveEstimateRequest: [
    'request is an ask in live mode with only the capability text, a prompt of at most 2000 characters and maxOutputTokens of at most 1500',
    'request has no attachment, memory, project, instruction, review, suggestion or temporary chat',
  ],
  CreateLiveRunRequest: ['request follows the rules of CreateLiveEstimateRequest'],
  LiveStatus: [
    'approval is null exactly when offReason is not_approved, or possibly when it is not_configured',
    'approval.endsAt is after startsAt, by at most 31 days, and limitMicroIdr is above 0',
    'the order of the reasons is the order of the enum, and the first one that applies is named: ledger_mismatch if held.amountMicroIdr is above reservedMicroIdr, calls_used exactly if calls reach approval.maxCalls, amount_used exactly if settledMicroIdr and reservedMicroIdr together reach approval.limitMicroIdr, busy exactly if reservedMicroIdr is above held.amountMicroIdr. An earlier reason can stand instead of each',
  ],
  StatisticsSummary: [
    'people of a row is at most people of the summary and at most count of the row',
  ],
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
