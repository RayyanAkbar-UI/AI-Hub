import {
  AccountSchema,
  FeedbackSchema,
  OwnFeedbackListSchema,
  type Account,
  type Feedback,
  type Locale,
  type Uuid,
} from '@ai-hub/contracts';
import type { Http } from './http.ts';

/** The text that the person has read before a decision, and its language on the screen. */
export interface ReadText {
  readonly consentVersion: string;
  readonly displayedLocale: Locale;
}

/**
 * What a person gives voluntarily. Nothing here is called without a click but `readFeedback`, which
 * sends nothing. Every call has the same effect however often it is repeated.
 */
export interface Privacy {
  /** Switching off also deletes everything that was counted. */
  readonly setStatistics: (granted: boolean, text: ReadText) => Promise<void>;
  /** The newest one comes first. */
  readonly readFeedback: () => Promise<readonly Feedback[]>;
  /** The same ID with another rating or text is refused, so a change needs a new one. */
  readonly sendFeedback: (
    feedback: Pick<Feedback, 'id' | 'rating' | 'text'>,
    text: ReadText,
  ) => Promise<Feedback>;
  readonly deleteFeedback: (id: Uuid) => Promise<void>;
}

export const createPrivacy = ({
  http,
  repeat,
  onAccount,
}: {
  readonly http: Pick<Http, 'send'>;
  /** Runs a request as the person on the screen and as nobody else, and again after a fault. */
  readonly repeat: <T>(work: (epoch: Uuid) => Promise<T>) => Promise<T>;
  /** The account after a change. */
  readonly onAccount: (account: Account) => void;
}): Privacy => ({
  setStatistics: (granted, text) =>
    repeat(async (epoch) => {
      const body = { granted, ...text, epoch };
      onAccount(
        await http.send('PUT', '/consents/usage-statistics', { body, schema: AccountSchema }),
      );
    }),
  readFeedback: () =>
    repeat(async () => {
      const { feedback } = await http.send('GET', '/feedback', { schema: OwnFeedbackListSchema });
      return feedback;
    }),
  sendFeedback: ({ id, rating, text: words }, text) =>
    repeat((epoch) => {
      const body = { id, rating, text: words, ...text, epoch };
      return http.send('POST', '/feedback', { body, schema: FeedbackSchema });
    }),
  deleteFeedback: (id) =>
    repeat((epoch) => http.send('DELETE', `/feedback/${id}`, { body: { epoch } })),
});
