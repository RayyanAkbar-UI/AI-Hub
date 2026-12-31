import { z } from 'zod';
import { AccountAccessSchema, ExportedFeedbackSchema, UsageStatisticSchema } from './beta.ts';
import {
  ArtifactSchema,
  ConsentRecordSchema,
  InstructionListSchema,
  InstructionSchema,
  NoteSchema,
  ProjectSchema,
  StoredConsentSchema,
} from './content.ts';
import { FileNameSchema, MAX_UPLOAD_BYTES, StoredFileSchema } from './files.ts';
import { JobSchema, RunEventSchema } from './jobs.ts';
import { LocaleSchema } from './locale.ts';
import { ModelDescriptorSchema, RoutePreferenceSchema, UnavailableReasonSchema } from './models.ts';
import { SimulatedCreditsSchema } from './money.ts';
import {
  CountSchema,
  MemoryRevisionSchema,
  RunModeSchema,
  TimestampSchema,
  UuidSchema,
} from './primitives.ts';
import { OutputFormatSchema, TaskRequestSchema, TaskTypeSchema } from './tasks.ts';

/* Bodies of the local server's /api/v1. Estimates, jobs and run events keep their own schemas. */

/** GET /models. A source without any model, such as a missing Ollama, still says why. */
export const ModelListSchema = z.strictObject({
  models: z.array(ModelDescriptorSchema),
  sources: z.array(
    z.strictObject({
      name: z.string().min(1).max(100),
      mode: RunModeSchema,
      unavailableReason: UnavailableReasonSchema.nullable(),
    }),
  ),
});
export type ModelList = z.infer<typeof ModelListSchema>;

/** POST /models/suggestion. Answers with a `ModelSuggestion` and stores nothing. */
export const SuggestModelRequestSchema = z.strictObject({
  preference: RoutePreferenceSchema,
  mode: RunModeSchema,
  taskType: TaskTypeSchema,
  outputFormat: OutputFormatSchema.optional(),
  maxOutputTokens: TaskRequestSchema.shape.maxOutputTokens,
});
export type SuggestModelRequest = z.infer<typeof SuggestModelRequestSchema>;

/** 256 random bits in base64url. Shown once and stored only as a hash. */
export const InviteTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

const EmailSchema = z.email().max(254);

export const RedeemInviteRequestSchema = z.strictObject({
  invite: InviteTokenSchema,
  email: EmailSchema,
  password: z.string().min(12).max(128),
  displayName: z.string().trim().min(1).max(80),
  consentVersion: ConsentRecordSchema.shape.consentVersion,
  /** Language on the screen when the person agreed. */
  displayedLocale: LocaleSchema,
});
export type RedeemInviteRequest = z.infer<typeof RedeemInviteRequestSchema>;

export const SignInRequestSchema = z.strictObject({
  email: EmailSchema,
  password: z.string().min(1).max(128),
});
export type SignInRequest = z.infer<typeof SignInRequestSchema>;

export const CreditBalanceSchema = z
  .strictObject({
    granted: SimulatedCreditsSchema,
    /** Held for runs that are not settled yet. */
    reserved: SimulatedCreditsSchema,
    settled: SimulatedCreditsSchema,
    available: SimulatedCreditsSchema,
  })
  .refine(
    ({ granted, reserved, settled, available }) => available === granted - reserved - settled,
    { error: 'The available credits do not match the other amounts', path: ['available'] },
  );
export type CreditBalance = z.infer<typeof CreditBalanceSchema>;

export const LedgerEntrySchema = z.strictObject({
  id: UuidSchema,
  type: z.enum(['grant', 'reserve', 'release', 'settle']),
  /** Never negative. The type says which way it counts. */
  amount: SimulatedCreditsSchema,
  runId: UuidSchema.nullable(),
  createdAt: TimestampSchema,
});
export type LedgerEntry = z.infer<typeof LedgerEntrySchema>;

/** GET /credits. The newest entry comes first. */
export const CreditStatementSchema = z.strictObject({
  balance: CreditBalanceSchema,
  entries: z.array(LedgerEntrySchema),
  /** An administrator has paused new runs for everyone. */
  isPaused: z.boolean(),
});
export type CreditStatement = z.infer<typeof CreditStatementSchema>;

/** GET /me, and the answer to signing in or redeeming an invite. */
export const AccountSchema = z.strictObject({
  id: UuidSchema,
  displayName: z.string().min(1).max(80),
  role: z.enum(['tester', 'admin']),
  mode: RunModeSchema,
  /** Replaced when the data of the account is deleted, like the epoch of a browser's state. */
  epoch: UuidSchema,
  consent: ConsentRecordSchema.nullable(),
  credits: CreditBalanceSchema,
  /** Came with contract 2.10.0. Absent while the server does not limit the access. */
  access: AccountAccessSchema.optional(),
  /** The decision about usage statistics that counts now. Null if there is none, absent as above. */
  statisticsConsent: ConsentRecordSchema.nullable().optional(),
});
export type Account = z.infer<typeof AccountSchema>;

/**
 * The server runs simulated tasks only. `TaskRequest` already ties mock mode to simulated
 * credits, so this also refuses every task that would cost money. Another mode needs a new
 * contract version.
 */
const MockTaskRequestSchema = TaskRequestSchema.refine(({ mode }) => mode === 'mock', {
  error: 'The local server accepts only mock mode',
  path: ['mode'],
});

/** `epoch` is the one the client knows. Another one is refused with STATE_RESET. */
export const CreateEstimateRequestSchema = z.strictObject({
  request: MockTaskRequestSchema,
  epoch: UuidSchema,
});
export type CreateEstimateRequest = z.infer<typeof CreateEstimateRequestSchema>;

export const CreateRunRequestSchema = z.strictObject({
  request: MockTaskRequestSchema,
  estimateId: UuidSchema,
  epoch: UuidSchema,
});
export type CreateRunRequest = z.infer<typeof CreateRunRequestSchema>;

/** POST /runs/:id/decision. Answers a `tool.approval_required` event of this run. */
export const DecideActionRequestSchema = z.strictObject({
  toolCallId: UuidSchema,
  decision: z.enum(['approve', 'deny']),
});
export type DecideActionRequest = z.infer<typeof DecideActionRequestSchema>;

/* Projects, notes and files (ADR-015). The page chooses new IDs, so a repeated call changes nothing. */

/**
 * GET /library: everything a person keeps on the server, without the bytes of the files. Every
 * change below answers with the new library.
 */
export const LibrarySchema = z.strictObject({
  projects: z.array(ProjectSchema),
  notes: z.array(NoteSchema),
  /** Came with contract 2.7.0. */
  instructions: InstructionListSchema.default([]),
  files: z.array(StoredFileSchema),
  artifacts: z.array(ArtifactSchema),
  /** Every decision about `project_memory`. At most one is not revoked. */
  memoryConsents: z.array(StoredConsentSchema),
  memoryRevision: MemoryRevisionSchema,
  storedBytes: CountSchema,
  maxStoredBytes: CountSchema,
});
export type Library = z.infer<typeof LibrarySchema>;

/** POST /projects */
export const CreateProjectRequestSchema = z.strictObject({
  id: UuidSchema,
  title: z.string().trim().min(1).max(200),
  epoch: UuidSchema,
});
export type CreateProjectRequest = z.infer<typeof CreateProjectRequestSchema>;

/** PUT /projects/:projectId/notes/:noteId. Adds the note or replaces its text. */
export const SaveNoteRequestSchema = z.strictObject({
  text: NoteSchema.shape.text,
  memoryRevision: MemoryRevisionSchema,
  epoch: UuidSchema,
});
export type SaveNoteRequest = z.infer<typeof SaveNoteRequestSchema>;

/** PUT /instructions/:id. Adds the instructions or replaces them. A new default ends the old one. */
export const SaveInstructionRequestSchema = z.strictObject({
  title: InstructionSchema.shape.title,
  text: InstructionSchema.shape.text,
  isDefault: z.boolean(),
  memoryRevision: MemoryRevisionSchema,
  epoch: UuidSchema,
});
export type SaveInstructionRequest = z.infer<typeof SaveInstructionRequestSchema>;

/** The size after decoding, known without decoding. */
const bytesOfBase64 = (encoded: string): number =>
  (encoded.length / 4) * 3 - (/={0,2}$/.exec(encoded)?.[0].length ?? 0);

/** POST /projects/:projectId/files. The server decides the kind, the size and the hash. */
export const UploadFileRequestSchema = z.strictObject({
  id: UuidSchema,
  name: FileNameSchema,
  contentBase64: z
    .base64()
    .min(1)
    .max(4 * Math.ceil(MAX_UPLOAD_BYTES / 3))
    .refine((encoded) => bytesOfBase64(encoded) <= MAX_UPLOAD_BYTES, {
      error: 'The file is too large',
    }),
  memoryRevision: MemoryRevisionSchema,
  epoch: UuidSchema,
});
export type UploadFileRequest = z.infer<typeof UploadFileRequestSchema>;

/** The body of every DELETE below /projects, /files, /artifacts and /instructions. */
export const DeleteItemRequestSchema = z.strictObject({ epoch: UuidSchema });
export type DeleteItemRequest = z.infer<typeof DeleteItemRequestSchema>;

/**
 * PUT /consents/project-memory. `memoryRevision` is the one before this decision, so a repeated
 * call changes nothing and a late one never brings a withdrawn consent back.
 */
export const SetMemoryConsentRequestSchema = z.strictObject({
  granted: z.boolean(),
  consentVersion: ConsentRecordSchema.shape.consentVersion,
  /** Language on the screen when the person decided. */
  displayedLocale: LocaleSchema,
  memoryRevision: MemoryRevisionSchema,
  epoch: UuidSchema,
});
export type SetMemoryConsentRequest = z.infer<typeof SetMemoryConsentRequestSchema>;

/**
 * The value of `include` with which GET /me/data adds the explanation to each piece of feedback. A
 * page of contract 2.10.0 refuses fields that it does not know, so the normal answer has none.
 */
export const EXPORT_EXPLANATIONS = 'feedback-explanation';
/**
 * The value of `include` with which GET /me/data also has the runs of real models. A page from before
 * 2.12.0 does not know what can be in them. Without it, they are left out, and the page has to say so.
 */
export const EXPORT_REAL_RUNS = 'real-runs';

/** GET /me/data: all content the server stores about the person. ADR-007 names what is left out. */
export const AccountExportSchema = z.strictObject({
  account: AccountSchema,
  email: EmailSchema,
  consents: z.array(ConsentRecordSchema),
  /** The events hold the answers. The server does not store the prompts. */
  runs: z.array(z.strictObject({ job: JobSchema, events: z.array(RunEventSchema) })),
  ledger: z.array(LedgerEntrySchema),
  /** The lists below came with contract 2.5.0. */
  projects: z.array(ProjectSchema).default([]),
  notes: z.array(NoteSchema).default([]),
  memoryConsents: z.array(StoredConsentSchema).default([]),
  /** Came with contract 2.7.0. */
  instructions: InstructionListSchema.default([]),
  /** With their content, so that the export is complete on its own. */
  files: z.array(z.strictObject({ file: StoredFileSchema, contentBase64: z.base64() })).default([]),
  artifacts: z
    .array(z.strictObject({ artifact: ArtifactSchema, contentBase64: z.base64() }))
    .default([]),
  /** Came with contract 2.10.0. Absent while the server does not store them. */
  statisticsConsents: z.array(ConsentRecordSchema).optional(),
  statistics: z.array(UsageStatisticSchema).optional(),
  /** With the explanation if the page asked for it. Came with contract 2.11.0. */
  feedback: z.array(ExportedFeedbackSchema).optional(),
});
export type AccountExport = z.infer<typeof AccountExportSchema>;

export const CreateInviteRequestSchema = z.strictObject({
  credits: SimulatedCreditsSchema,
  expiresAt: TimestampSchema,
});
export type CreateInviteRequest = z.infer<typeof CreateInviteRequestSchema>;

export const CreatedInviteSchema = z.strictObject({
  id: UuidSchema,
  /** The only time the invite itself is sent. */
  invite: InviteTokenSchema,
  expiresAt: TimestampSchema,
});
export type CreatedInvite = z.infer<typeof CreatedInviteSchema>;

export const PauseRequestSchema = z.strictObject({ isPaused: z.boolean() });
export type PauseRequest = z.infer<typeof PauseRequestSchema>;

/** GET /admin/beta/spend: everyone's simulated credits in the current period. */
export const BetaSpendSchema = z.strictObject({
  limit: SimulatedCreditsSchema,
  reserved: SimulatedCreditsSchema,
  settled: SimulatedCreditsSchema,
  isPaused: z.boolean(),
});
export type BetaSpend = z.infer<typeof BetaSpendSchema>;
