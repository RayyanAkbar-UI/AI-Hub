import { z } from 'zod';
import { ConsentRecordSchema } from './content.ts';
import { JobSchema, RunEventSchema } from './jobs.ts';
import { LocaleSchema } from './locale.ts';
import { ModelDescriptorSchema, UnavailableReasonSchema } from './models.ts';
import { SimulatedCreditsSchema } from './money.ts';
import { RunModeSchema, TimestampSchema, UuidSchema } from './primitives.ts';
import { TaskRequestSchema } from './tasks.ts';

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

/** GET /me/data: all content the server stores about the person. ADR-007 names what is left out. */
export const AccountExportSchema = z.strictObject({
  account: AccountSchema,
  email: EmailSchema,
  consents: z.array(ConsentRecordSchema),
  /** The events hold the answers. The server does not store the prompts. */
  runs: z.array(z.strictObject({ job: JobSchema, events: z.array(RunEventSchema) })),
  ledger: z.array(LedgerEntrySchema),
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
