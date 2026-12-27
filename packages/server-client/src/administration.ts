import {
  BudgetStatusSchema,
  CreatedInviteSchema,
  FeedbackListSchema,
  HeldReservationListSchema,
  InviteListSchema,
  StatisticsSummarySchema,
  type BudgetStatus,
  type CreatedInvite,
  type CreateInviteRequest,
  type FeedbackList,
  type HeldReservation,
  type InviteSummary,
  type StatisticsSummary,
  type Uuid,
} from '@ai-hub/contracts';
import type { Http } from './http.ts';

/**
 * What an administrator may ask of the server, which checks the role itself every time. Every call
 * but `createInvite` has the same effect however often it is repeated, so a lost answer is no
 * problem. A `SERVER_FAILED` from `stopAll` or `revoke` means that not everything is confirmed.
 */
export interface Administration {
  readonly readBudget: () => Promise<BudgetStatus>;
  /** Ending a pause is refused with the reason `ledger_mismatch` while the amounts do not fit. */
  readonly setPaused: (isPaused: boolean) => Promise<BudgetStatus>;
  /** Pauses, and stops every unfinished task of everybody. */
  readonly stopAll: () => Promise<BudgetStatus>;
  readonly readHeld: () => Promise<readonly HeldReservation[]>;
  /** Returns what is still held. */
  readonly settle: (id: Uuid, usedCredits: number) => Promise<readonly HeldReservation[]>;
  readonly readInvites: () => Promise<readonly InviteSummary[]>;
  /** Sent only once, because a repetition would make a second invite. */
  readonly createInvite: (input: CreateInviteRequest) => Promise<CreatedInvite>;
  /** Cancels an unused invite, or ends the access of the person who used it. */
  readonly revoke: (id: Uuid) => Promise<readonly InviteSummary[]>;
  /** Totals of the testers who agreed. Small groups are left out without a hint. */
  readonly readStatistics: () => Promise<StatisticsSummary>;
  /** Without the person, with the day only. */
  readonly readFeedback: () => Promise<FeedbackList['feedback']>;
}

/** The server waits until the end of every task is stored. */
const STOP_LIMIT_MS = 60_000;

export const createAdministration = ({
  http,
  once,
  repeat,
  onChanged,
}: {
  readonly http: Pick<Http, 'send'>;
  /** Runs a request as the person on the screen, and as nobody else. */
  readonly once: <T>(work: () => Promise<T>) => Promise<T>;
  /** The same, and again after a fault. */
  readonly repeat: <T>(work: () => Promise<T>) => Promise<T>;
  /** Whether tasks may start has changed, or somebody's credits. Also after a failure. */
  readonly onChanged: () => void;
}): Administration => {
  const changing = <T>(work: () => Promise<T>): Promise<T> => repeat(work).finally(onChanged);
  return {
    readBudget: () =>
      repeat(() => http.send('GET', '/admin/beta/budget', { schema: BudgetStatusSchema })),
    setPaused: (isPaused) =>
      changing(() =>
        http.send('POST', '/admin/beta/pause', { body: { isPaused }, schema: BudgetStatusSchema }),
      ),
    stopAll: () =>
      changing(() =>
        http.send('POST', '/admin/beta/stop', {
          schema: BudgetStatusSchema,
          limitMs: STOP_LIMIT_MS,
        }),
      ),
    readHeld: () =>
      repeat(async () => {
        const schema = HeldReservationListSchema;
        return (await http.send('GET', '/admin/beta/held', { schema })).reservations;
      }),
    settle: (id, usedCredits) =>
      changing(async () => {
        const { reservations } = await http.send('POST', `/admin/beta/held/${id}/settle`, {
          body: { usedCredits },
          schema: HeldReservationListSchema,
        });
        return reservations;
      }),
    readInvites: () =>
      repeat(
        async () =>
          (await http.send('GET', '/admin/beta/invites', { schema: InviteListSchema })).invites,
      ),
    createInvite: (body) =>
      once(() => http.send('POST', '/admin/beta/invites', { body, schema: CreatedInviteSchema })),
    revoke: (id) =>
      changing(async () => {
        const { invites } = await http.send('POST', `/admin/beta/invites/${id}/revoke`, {
          schema: InviteListSchema,
          limitMs: STOP_LIMIT_MS,
        });
        return invites;
      }),
    readStatistics: () =>
      repeat(() => http.send('GET', '/admin/beta/statistics', { schema: StatisticsSummarySchema })),
    readFeedback: () =>
      repeat(
        async () =>
          (await http.send('GET', '/admin/beta/feedback', { schema: FeedbackListSchema })).feedback,
      ),
  };
};
