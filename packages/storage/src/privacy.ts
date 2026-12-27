import {
  UsageStatisticSchema,
  type ExportedFeedback,
  type Feedback,
  type FeedbackList,
  type Locale,
  type StatisticsSummary,
  type UsageStatistic,
  type Uuid,
} from '@ai-hub/contracts';
import { listOwnConsents, type StoredConsent } from './accounts.ts';
import {
  asAccount,
  lockForChange,
  requireAccess,
  requireAdmin,
  single,
  StorageError,
  type Pool,
} from './database.ts';
import { findItem } from './items.ts';

/** Enough for a test of 30 days, and a stolen session cannot fill the disk. */
export const MAX_FEEDBACK = 50;

interface Decision {
  readonly ownerId: Uuid;
  readonly epoch: Uuid;
  /** The text that the person has read, and its language on the screen. */
  readonly consentVersion: string;
  readonly displayedLocale: Locale;
}

/**
 * Withdrawing deletes everything that was counted, also about a task that ends in this moment. A
 * consent after that, or to another text, counts under a new random number. The same decision again
 * changes nothing.
 */
export const setStatisticsConsent = (
  app: Pool,
  decision: Decision & { readonly granted: boolean },
): Promise<void> =>
  asAccount(app, decision.ownerId, async (client) => {
    const { ownerId, granted, consentVersion, displayedLocale } = decision;
    await lockForChange(client, decision);
    if (granted) await requireAccess(client, ownerId);
    const { rows } = await client.query<{ version: string }>(
      `SELECT consent_version AS version FROM statistics_consents
       WHERE owner_id = $1 AND revoked_at IS NULL`,
      [ownerId],
    );
    if (rows[0]?.version === (granted ? consentVersion : undefined)) return;
    await client.query(
      `UPDATE statistics_consents SET revoked_at = clock_timestamp()
       WHERE owner_id = $1 AND revoked_at IS NULL`,
      [ownerId],
    );
    await client.query('SELECT leave_statistics()');
    if (!granted) return;
    await client.query(
      `INSERT INTO statistics_consents (owner_id, consent_version, displayed_locale)
       VALUES ($1, $2, $3)`,
      [ownerId, consentVersion, displayedLocale],
    );
    await client.query('SELECT join_statistics()');
  });

export const listStatisticsConsents = (app: Pool, ownerId: Uuid): Promise<StoredConsent[]> =>
  listOwnConsents(app, ownerId, 'statistics_consents');

const DAY = "'YYYY-MM-DD'";

/** What was counted about this person, for the export. */
export const listOwnStatistics = (app: Pool, ownerId: Uuid): Promise<UsageStatistic[]> =>
  asAccount(app, ownerId, async (client) => {
    const { rows } = await client.query(
      `SELECT participant_id AS "participantId", to_char(day, ${DAY}) AS day, mode,
         task_type AS "taskType", outcome, seconds, credits FROM own_statistics()`,
    );
    return rows.map((row) => UsageStatisticSchema.parse(row));
  });

/** Totals of the days that are over. The database leaves out every row with fewer than 3 people. */
export const readStatistics = (app: Pool, adminId: Uuid): Promise<StatisticsSummary> =>
  asAccount(app, adminId, async (client) => {
    await requireAdmin(client, adminId);
    // One statement, so that nobody joins or leaves between the two numbers.
    const { rows } = await client.query<StatisticsSummary>(
      `SELECT count_participants() AS people, (
         SELECT coalesce(jsonb_agg(jsonb_build_object('taskType', task_type, 'outcome', outcome,
           'people', people, 'count', count, 'credits', credits, 'medianSeconds', median_seconds)
           ORDER BY task_type, outcome), '[]')
         FROM summarize_statistics()
       ) AS rows`,
    );
    return single(rows);
  });

interface StoredFeedback extends Omit<Feedback, 'createdAt'> {
  readonly createdAt: Date;
}

const FEEDBACK = 'SELECT id, rating, text, created_at AS "createdAt" FROM feedback';
const toFeedback = ({ createdAt, ...feedback }: StoredFeedback): Feedback => ({
  ...feedback,
  createdAt: createdAt.toISOString(),
});

/** The same request again changes nothing and gets the same answer. */
export const saveFeedback = (
  app: Pool,
  sent: Decision & { readonly id: Uuid; readonly rating: number; readonly text: string },
): Promise<{ readonly feedback: Feedback; readonly isNew: boolean }> =>
  asAccount(app, sent.ownerId, async (client) => {
    const { ownerId, id, rating, text, consentVersion, displayedLocale } = sent;
    await lockForChange(client, sent);
    const known = await findItem(client, ownerId, id);
    if (known?.isDeleted) throw new StorageError('id_refused');
    if (known) {
      const { rows: same } = await client.query<StoredFeedback>(
        `${FEEDBACK} WHERE owner_id = $1 AND id = $2 AND rating = $3 AND text = $4`,
        [ownerId, id, rating, text],
      );
      if (!same[0]) throw new StorageError('same_key_other_content');
      return { feedback: toFeedback(same[0]), isNew: false };
    }
    await requireAccess(client, ownerId);
    const { rows: counts } = await client.query<{ count: number }>(
      'SELECT count(*) AS count FROM feedback WHERE owner_id = $1',
      [ownerId],
    );
    const { count } = single(counts);
    if (count >= MAX_FEEDBACK) throw new StorageError('feedback_full');
    await client.query(
      `INSERT INTO feedback (owner_id, id, rating, text, consent_version, displayed_locale)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [ownerId, id, rating, text, consentVersion, displayedLocale],
    );
    const { rows } = await client.query<StoredFeedback>(
      `${FEEDBACK} WHERE owner_id = $1 AND id = $2`,
      [ownerId, id],
    );
    return { feedback: toFeedback(single(rows)), isNew: true };
  });

/** Deletes it for the administrator as well. Repeating it changes nothing. */
export const deleteFeedback = (
  app: Pool,
  item: { readonly ownerId: Uuid; readonly epoch: Uuid; readonly id: Uuid },
): Promise<void> =>
  asAccount(app, item.ownerId, async (client) => {
    const { ownerId, id } = item;
    await lockForChange(client, item);
    const known = await findItem(client, ownerId, id);
    if (known?.kind !== 'feedback') throw new StorageError('not_found');
    if (known.isDeleted) return;
    await client.query('DELETE FROM feedback WHERE owner_id = $1 AND id = $2', [ownerId, id]);
    await client.query(
      "INSERT INTO deleted_items (owner_id, id, kind) VALUES ($1, $2, 'feedback')",
      [ownerId, id],
    );
  });

export const listOwnFeedback = (app: Pool, ownerId: Uuid): Promise<Feedback[]> =>
  asAccount(app, ownerId, async (client) => {
    const { rows } = await client.query<StoredFeedback>(
      `${FEEDBACK} WHERE owner_id = $1 ORDER BY created_at, id`,
      [ownerId],
    );
    return rows.map(toFeedback);
  });

/** The same with the explanation that the person read, for the export. */
export const exportOwnFeedback = (app: Pool, ownerId: Uuid): Promise<ExportedFeedback[]> =>
  asAccount(app, ownerId, async (client) => {
    const { rows } = await client.query<
      StoredFeedback & Pick<ExportedFeedback, 'consentVersion' | 'displayedLocale'>
    >(
      `SELECT id, rating, text, created_at AS "createdAt", consent_version AS "consentVersion",
         displayed_locale AS "displayedLocale"
       FROM feedback WHERE owner_id = $1 ORDER BY created_at, id`,
      [ownerId],
    );
    return rows.map(({ consentVersion, displayedLocale, ...stored }) => ({
      ...toFeedback(stored),
      consentVersion,
      displayedLocale,
    }));
  });

/** For an administrator: the newest day first, without the person or the time. */
export const listFeedback = (app: Pool, adminId: Uuid): Promise<FeedbackList['feedback']> =>
  asAccount(app, adminId, async (client) => {
    await requireAdmin(client, adminId);
    const { rows } = await client.query<FeedbackList['feedback'][number]>(
      `SELECT id, rating, text, to_char(day, ${DAY}) AS day
       FROM list_feedback() WITH ORDINALITY AS list ORDER BY ordinality`,
    );
    return rows;
  });

/** Deletes the statistics of everybody after this time. */
export const forgetStatistics = async (app: Pool, ageDays: number): Promise<void> => {
  await app.query('SELECT forget_statistics($1)', [ageDays]);
};

/** Accounts whose access ended at least this long ago and that still have their content. */
export const listAccountsPastAccess = async (app: Pool, ageDays: number): Promise<Uuid[]> => {
  const { rows } = await app.query<{ id: Uuid }>(
    'SELECT owner_id AS id FROM accounts_past_access($1)',
    [ageDays],
  );
  return rows.map(({ id }) => id);
};
