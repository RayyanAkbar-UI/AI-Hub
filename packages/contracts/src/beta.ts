import { z } from 'zod';
import { ConsentRecordSchema } from './content.ts';
import { LocaleSchema } from './locale.ts';
import { SimulatedCreditsSchema, type SimulatedCredits } from './money.ts';
import { CountSchema, RunModeSchema, TimestampSchema, UuidSchema } from './primitives.ts';
import { TaskTypeSchema } from './tasks.ts';

/* Limits, access and privacy of an invited test (ADR-026). All amounts are simulated credits. */

export const BETA_LIMITS = {
  /** How long an account may start tasks after its invite was redeemed. */
  accessDays: 30,
  /** After the access has ended, the person can still export and delete for so long. */
  contentDays: 30,
  /** How long a usage statistic is kept. */
  statisticDays: 60,
  /** Shares of the limit at which the administrator is warned. */
  alertPercents: [50, 75, 90],
  /** Unfinished tasks of one person at the same time. */
  openRunsPerPerson: 3,
  feedbackChars: 2_000,
  /** With fewer people, a total could tell what one of them did. */
  minStatisticPeople: 3,
} as const;

/* Access ----------------------------------------------------------------------------------- */

/**
 * Only an `active` account starts tasks and adds content. With the other two, the person can still
 * sign in, read, export and delete what is theirs.
 */
export const AccountAccessSchema = z
  .strictObject({
    state: z.enum(['active', 'expired', 'revoked']),
    /** When the access ends or has ended. Null for an administrator, whose access has no end. */
    endsAt: TimestampSchema.nullable(),
    /** The server deletes the content of the account then. Null while nothing is planned. */
    deletesAt: TimestampSchema.nullable(),
  })
  .refine(({ state, endsAt }) => state === 'active' || endsAt !== null, {
    error: 'Access that has ended needs its time',
    path: ['endsAt'],
  })
  .refine(({ endsAt, deletesAt }) => (endsAt === null) === (deletesAt === null), {
    error: 'An end and a deletion belong together',
    path: ['deletesAt'],
  })
  .refine(
    ({ endsAt, deletesAt }) =>
      endsAt === null || deletesAt === null || Date.parse(deletesAt) > Date.parse(endsAt),
    { error: 'The content stays for a while after the access has ended', path: ['deletesAt'] },
  );
export type AccountAccess = z.infer<typeof AccountAccessSchema>;

/** `ended` covers a used invite whose account has expired, was revoked or was deleted. */
export const InviteStateSchema = z.enum(['open', 'expired', 'revoked', 'used', 'ended']);
export type InviteState = z.infer<typeof InviteStateSchema>;

/** What an administrator sees of an invite: no name, no address, and never the invite itself. */
export const InviteSummarySchema = z
  .strictObject({
    id: UuidSchema,
    credits: SimulatedCreditsSchema,
    createdAt: TimestampSchema,
    expiresAt: TimestampSchema,
    state: InviteStateSchema,
    /** When the access of the account ends or has ended. Null if nobody has used the invite. */
    accessEndsAt: TimestampSchema.nullable(),
  })
  .refine(({ state, accessEndsAt }) => state !== 'open' || accessEndsAt === null, {
    error: 'Nobody has used an open invite',
    path: ['accessEndsAt'],
  });
export type InviteSummary = z.infer<typeof InviteSummarySchema>;

/** GET /admin/beta/invites. The newest one comes first. */
export const InviteListSchema = z.strictObject({ invites: z.array(InviteSummarySchema) });
export type InviteList = z.infer<typeof InviteListSchema>;

/* Budget ----------------------------------------------------------------------------------- */

export const AlertPercentSchema = z.literal([0, ...BETA_LIMITS.alertPercents]);
export type AlertPercent = z.infer<typeof AlertPercentSchema>;

/** The highest warning that the used and held credits have reached, and 0 below all of them. */
export const alertPercentOf = (budget: {
  readonly limit: SimulatedCredits;
  readonly reserved: SimulatedCredits;
  readonly settled: SimulatedCredits;
}): AlertPercent => {
  const used = (BigInt(budget.reserved) + BigInt(budget.settled)) * 100n;
  const reached = BETA_LIMITS.alertPercents.filter(
    (percent) => used >= BigInt(budget.limit) * BigInt(percent),
  );
  return reached.at(-1) ?? 0;
};

/** Why no new task may start. Only an administrator ends a pause. */
export const PauseReasonSchema = z.enum([
  'administrator',
  /** A task reported more than was reserved for it. */
  'charge_above_reservation',
  /** The reconciliation found amounts that do not fit together. */
  'ledger_mismatch',
]);
export type PauseReason = z.infer<typeof PauseReasonSchema>;

/** Compares every counter with the entries of the ledger, which are never changed. */
export const ReconciliationSchema = z.strictObject({
  checkedAt: TimestampSchema,
  /** How many of each do not fit. Zero everywhere if all is well. */
  differences: z.strictObject({
    periods: CountSchema,
    allowances: CountSchema,
    reservations: CountSchema,
  }),
});
export type Reconciliation = z.infer<typeof ReconciliationSchema>;

/**
 * Whether the amounts fit together. It is separate from the reason of a pause, because the first
 * reason stays: an administrator may have paused before a difference was found.
 */
export const BudgetIntegritySchema = z.enum(['consistent', 'inconsistent']);
export type BudgetIntegrity = z.infer<typeof BudgetIntegritySchema>;

interface BudgetFacts {
  readonly limit: SimulatedCredits;
  readonly reserved: SimulatedCredits;
  readonly settled: SimulatedCredits;
  readonly held: { readonly credits: SimulatedCredits };
  readonly reconciliation: Reconciliation | null;
}

/** `inconsistent` if the last reconciliation found a difference or the amounts themselves show one. */
export const budgetIntegrityOf = (budget: BudgetFacts): BudgetIntegrity => {
  const { limit, reserved, settled, held, reconciliation } = budget;
  const fits =
    reserved + settled <= limit &&
    held.credits <= reserved &&
    Object.values(reconciliation?.differences ?? {}).every((count) => count === 0);
  return fits ? 'consistent' : 'inconsistent';
};

/**
 * GET /admin/beta/budget, and the answer to a pause. Totals only, as they are stored: if they are
 * wrong, the administrator has to see the wrong ones. No task can start then.
 */
export const BudgetStatusSchema = z
  .strictObject({
    startsAt: TimestampSchema,
    endsAt: TimestampSchema,
    /** Set by the setup command on the computer of the server. No route raises it. */
    limit: SimulatedCreditsSchema,
    reserved: SimulatedCreditsSchema,
    settled: SimulatedCreditsSchema,
    /** The part of `reserved` whose usage nobody knows. */
    held: z.strictObject({ count: CountSchema, credits: SimulatedCreditsSchema }),
    alertPercent: AlertPercentSchema,
    /** Null while tasks may start. */
    pauseReason: PauseReasonSchema.nullable(),
    integrity: BudgetIntegritySchema,
    /** Null before the first one. */
    reconciliation: ReconciliationSchema.nullable(),
  })
  .refine((budget) => budget.integrity === budgetIntegrityOf(budget), {
    error: 'Amounts that do not fit together must be reported as such, and only those',
    path: ['integrity'],
  })
  .refine(({ integrity, pauseReason }) => integrity === 'consistent' || pauseReason !== null, {
    error: 'No task may start while the amounts do not fit together',
    path: ['pauseReason'],
  })
  .refine((budget) => budget.alertPercent === alertPercentOf(budget), {
    error: 'The warning does not match the amounts',
    path: ['alertPercent'],
  });
export type BudgetStatus = z.infer<typeof BudgetStatusSchema>;

/** A task whose usage is not known. It names no person and says nothing about the content. */
export const HeldReservationSchema = z.strictObject({
  id: UuidSchema,
  credits: SimulatedCreditsSchema,
  heldSince: TimestampSchema,
});
export type HeldReservation = z.infer<typeof HeldReservationSchema>;

/** GET /admin/beta/held. The oldest one comes first. */
export const HeldReservationListSchema = z.strictObject({
  reservations: z.array(HeldReservationSchema),
});
export type HeldReservationList = z.infer<typeof HeldReservationListSchema>;

/**
 * POST /admin/beta/held/:id/settle. Books what the task really used, and returns the rest to the
 * person. Zero returns everything. Above the held amount it is refused. The same number again
 * changes nothing, and another one is refused, because entries are never changed.
 */
export const SettleHeldRequestSchema = z.strictObject({ usedCredits: SimulatedCreditsSchema });
export type SettleHeldRequest = z.infer<typeof SettleHeldRequestSchema>;

/* Request IDs ------------------------------------------------------------------------------ */

/**
 * POST /requests. Reserves the ID of a question together with its kind, before the browser stores
 * anything of it. The first kind stays: another one is refused with INVALID_INPUT and
 * `details.reason = "request_changed"`, also if both arrive in the same moment.
 */
export const ReserveRequestSchema = z.strictObject({
  clientRequestId: UuidSchema,
  kind: z.enum(['normal', 'temporary']),
  epoch: UuidSchema,
});
export type ReserveRequest = z.infer<typeof ReserveRequestSchema>;

/* Privacy ---------------------------------------------------------------------------------- */

/**
 * PUT /consents/usage-statistics. Withdrawing also deletes every statistic of the person. It has no
 * effect on anything else that they can do.
 */
export const SetStatisticsConsentRequestSchema = z.strictObject({
  granted: z.boolean(),
  consentVersion: ConsentRecordSchema.shape.consentVersion,
  /** Language on the screen when the person decided. */
  displayedLocale: LocaleSchema,
  epoch: UuidSchema,
});
export type SetStatisticsConsentRequest = z.infer<typeof SetStatisticsConsentRequestSchema>;

/**
 * All that is counted about a task, and only with consent. There is no field for a question, an
 * answer, a file, an address or a run, so none of them can get in.
 */
export const UsageStatisticSchema = z.strictObject({
  /** Random for each consent. It leads to the account only inside the database. */
  participantId: UuidSchema,
  /** The day in UTC, without the time. */
  day: z.iso.date(),
  mode: RunModeSchema,
  taskType: TaskTypeSchema,
  outcome: z.enum(['completed', 'failed', 'cancelled']),
  seconds: CountSchema,
  credits: SimulatedCreditsSchema,
});
export type UsageStatistic = z.infer<typeof UsageStatisticSchema>;

/**
 * GET /admin/beta/statistics. A row needs `minStatisticPeople` different people of its own. One
 * with fewer is left out without a hint, because a small group can tell what one person did.
 */
export const StatisticsSummarySchema = z
  .strictObject({
    people: CountSchema,
    rows: z.array(
      z.strictObject({
        taskType: TaskTypeSchema,
        outcome: UsageStatisticSchema.shape.outcome,
        people: CountSchema.min(BETA_LIMITS.minStatisticPeople),
        count: CountSchema,
        credits: SimulatedCreditsSchema,
        medianSeconds: CountSchema,
      }),
    ),
  })
  .refine(
    ({ people, rows }) => rows.every((row) => row.people <= people && row.people <= row.count),
    {
      error: 'A row has at most as many people as take part and as it has tasks',
      path: ['rows'],
    },
  );
export type StatisticsSummary = z.infer<typeof StatisticsSummarySchema>;

/** Feedback that a person wrote and sent on purpose. Nothing is added to it. */
export const FeedbackSchema = z.strictObject({
  id: UuidSchema,
  rating: z.int().min(1).max(5),
  text: z.string().trim().max(BETA_LIMITS.feedbackChars),
  createdAt: TimestampSchema,
});
export type Feedback = z.infer<typeof FeedbackSchema>;

/** GET /feedback: what the person has sent and not deleted. The newest one comes first. */
export const OwnFeedbackListSchema = z.strictObject({ feedback: z.array(FeedbackSchema) });
export type OwnFeedbackList = z.infer<typeof OwnFeedbackListSchema>;

/** POST /feedback. The page chooses the ID, so a repeated call changes nothing. */
export const SendFeedbackRequestSchema = z.strictObject({
  id: UuidSchema,
  rating: FeedbackSchema.shape.rating,
  text: FeedbackSchema.shape.text,
  /** The text that said who reads the feedback and how long it is kept. */
  consentVersion: ConsentRecordSchema.shape.consentVersion,
  displayedLocale: LocaleSchema,
  epoch: UuidSchema,
});
export type SendFeedbackRequest = z.infer<typeof SendFeedbackRequestSchema>;

/**
 * In the export of the person. The explanation that they read before they sent it comes with it only
 * if the page asks for that (see `EXPORT_EXPLANATIONS`), and a server of 2.10.0 does not know it.
 */
export const ExportedFeedbackSchema = FeedbackSchema.extend({
  consentVersion: ConsentRecordSchema.shape.consentVersion.optional(),
  displayedLocale: LocaleSchema.optional(),
}).refine(
  ({ consentVersion, displayedLocale }) =>
    (consentVersion === undefined) === (displayedLocale === undefined),
  { error: 'The version and the language of an explanation belong together' },
);
export type ExportedFeedback = z.infer<typeof ExportedFeedbackSchema>;

/** GET /admin/beta/feedback, without the person. The newest one comes first. */
export const FeedbackListSchema = z.strictObject({
  feedback: z.array(
    z.strictObject({
      id: UuidSchema,
      rating: FeedbackSchema.shape.rating,
      text: FeedbackSchema.shape.text,
      /** The day in UTC, without the time. */
      day: z.iso.date(),
    }),
  ),
});
export type FeedbackList = z.infer<typeof FeedbackListSchema>;
