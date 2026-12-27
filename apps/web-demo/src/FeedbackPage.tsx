import { BETA_LIMITS, type Feedback, type Locale, type Uuid } from '@ai-hub/contracts';
import { formatTimestamp } from '@ai-hub/i18n';
import { CircleAlert, Trash2 } from 'lucide-react';
import { useId, useRef, useState, type SubmitEvent } from 'react';
import { EndedNote, useHasEnded } from './access.tsx';
import { Freshness, OutcomeNote, useLoaded, type Outcome } from './admin-data.tsx';
import { ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { failureMessage, failureOf } from './reason-text.ts';

/** Stored with the feedback. Change it whenever the meaning of the text above the form changes. */
const FEEDBACK_VERSION = 'feedback-1';

type Sent = Pick<Feedback, 'id' | 'rating' | 'text'>;

/** What the page may ask of the service about the feedback of this person. */
export interface FeedbackService {
  readonly readFeedback: () => Promise<readonly Feedback[]>;
  readonly sendFeedback: (
    feedback: Sent,
    text: { readonly consentVersion: string; readonly displayedLocale: Locale },
  ) => Promise<Feedback>;
  readonly deleteFeedback: (id: Uuid) => Promise<void>;
}

const RATINGS = [
  [1, 'feedback.rate1'],
  [2, 'feedback.rate2'],
  [3, 'feedback.rate3'],
  [4, 'feedback.rate4'],
  [5, 'feedback.rate5'],
] as const;

export const ratingKey = (rating: number) => RATINGS.find(([value]) => value === rating)?.[1];

const FeedbackForm = ({
  service,
  onSent,
}: {
  readonly service: FeedbackService;
  readonly onSent: (feedback: Feedback) => void;
}) => {
  const { t, locale } = usePreferences();
  const id = useId();
  const limit = BETA_LIMITS.feedbackChars;
  const [rating, setRating] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState<'rating' | 'text' | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  /** The service may have it although its answer was lost, so the same words keep their ID. */
  const last = useRef<Sent | null>(null);
  // The contract counts it like this.
  const words = text.trim();

  const send = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (isSending) return;
    setOutcome(null);
    const problem = rating === null ? 'rating' : words.length > limit ? 'text' : null;
    setInvalid(problem);
    if (rating === null || problem) {
      document.getElementById(`${id}-${problem === 'text' ? 'text' : 'rate-1'}`)?.focus();
      return;
    }
    if (last.current?.rating !== rating || last.current.text !== words) {
      last.current = { id: crypto.randomUUID(), rating, text: words };
    }
    setIsSending(true);
    try {
      const read = { consentVersion: FEEDBACK_VERSION, displayedLocale: locale };
      const sent = await service.sendFeedback(last.current, read);
      last.current = null;
      setRating(null);
      setText('');
      setOutcome({ text: t('feedback.sendDone'), isFailure: false });
      onSent(sent);
    } catch (error) {
      const failure = failureOf(error);
      setOutcome({
        text: failure === 'SERVER_FAILED' ? t('feedback.sendUnsure') : failureMessage(t, failure),
        isFailure: true,
      });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <form noValidate onSubmit={(event) => void send(event)}>
      <fieldset
        className="file-choice"
        aria-describedby={invalid === 'rating' ? `${id}-rating` : undefined}
      >
        <legend>{t('feedback.rating')}</legend>
        <div>
          {RATINGS.map(([value, key]) => (
            <label key={value} className="checkbox">
              <input
                id={`${id}-rate-${value}`}
                type="radio"
                name={`${id}-rating`}
                checked={rating === value}
                disabled={isSending}
                onChange={() => {
                  setRating(value);
                  setInvalid(null);
                }}
              />
              {t(key)}
            </label>
          ))}
        </div>
        {invalid === 'rating' && (
          <span id={`${id}-rating`} className="field-error">
            <CircleAlert size={16} aria-hidden="true" />
            {t('feedback.noRating')}
          </span>
        )}
      </fieldset>
      <div className="field field-wide">
        <label htmlFor={`${id}-text`}>{t('feedback.text')}</label>
        <textarea
          id={`${id}-text`}
          rows={4}
          value={text}
          readOnly={isSending}
          aria-invalid={invalid === 'text'}
          aria-describedby={`${id}-length`}
          onChange={(event) => {
            setText(event.target.value);
            setInvalid(null);
          }}
        />
        {invalid === 'text' ? (
          <span id={`${id}-length`} className="field-error">
            <CircleAlert size={16} aria-hidden="true" />
            {t('feedback.tooLong', { limit })}
          </span>
        ) : (
          <span id={`${id}-length`} className="helper">
            {t('feedback.length', { used: words.length, limit })}
          </span>
        )}
      </div>
      <OutcomeNote outcome={outcome} />
      <div className="button-row">
        <button type="submit" className="button" aria-disabled={isSending}>
          {t(isSending ? 'server.working' : 'feedback.sendTitle')}
        </button>
      </div>
    </form>
  );
};

/** Voluntary, and only what the person writes here. Nothing is sent before the button. */
export const FeedbackPage = ({ service }: { readonly service: FeedbackService }) => {
  const { t, locale } = usePreferences();
  const id = useId();
  const hasEnded = useHasEnded();
  const mine = useLoaded(service.readFeedback);
  const title = useRef<HTMLHeadingElement>(null);
  const [asked, setAsked] = useState<Uuid | null>(null);
  const [working, setWorking] = useState<Uuid | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const remove = async (wanted: Uuid): Promise<void> => {
    setWorking(wanted);
    setOutcome(null);
    try {
      await service.deleteFeedback(wanted);
      setOutcome({ text: t('feedback.deleteDone'), isFailure: false });
      // The button is gone.
      title.current?.focus();
    } catch (error) {
      setOutcome({ text: failureMessage(t, failureOf(error)), isFailure: true });
    } finally {
      setWorking(null);
      void mine.reload();
    }
  };

  return (
    <>
      <h1 tabIndex={-1}>{t('nav.feedback')}</h1>
      <section className="panel" aria-labelledby={`${id}-send`}>
        <h2 id={`${id}-send`}>{t('feedback.sendTitle')}</h2>
        <p>{t('feedback.sent')}</p>
        <p>{t('feedback.reader')}</p>
        <p>{t('feedback.careful')}</p>
        <p>{t('feedback.keep')}</p>
        {hasEnded ? (
          <EndedNote text="access.noAdding" />
        ) : (
          <FeedbackForm service={service} onSent={() => void mine.reload()} />
        )}
      </section>
      <section className="panel" aria-labelledby={`${id}-mine`}>
        <h2 id={`${id}-mine`} ref={title} tabIndex={-1}>
          {t('feedback.mineTitle')}
        </h2>
        <Freshness data={mine} />
        <OutcomeNote outcome={outcome} />
        {mine.value?.length === 0 && <p>{t('feedback.mineNone')}</p>}
        {mine.value && mine.value.length > 0 && (
          <ul className="notes">
            {mine.value.map((item) => {
              const time = formatTimestamp(locale, item.createdAt);
              const rate = ratingKey(item.rating);
              return (
                <li key={item.id}>
                  <div>
                    <p>
                      <strong>{rate && t(rate)}</strong>
                    </p>
                    {/* Written by a person, so it is shown as plain text. */}
                    <p className="feedback-words">{item.text || t('feedback.noWords')}</p>
                    <p className="helper">{time}</p>
                  </div>
                  <button
                    type="button"
                    className="button button-secondary button-icon"
                    aria-label={t('feedback.delete', { time })}
                    title={t('feedback.delete', { time })}
                    aria-disabled={working !== null}
                    onClick={() => {
                      if (working === null) setAsked(item.id);
                    }}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {asked !== null && (
        <ConfirmDialog
          title={t('feedback.deleteAsk')}
          body={t('feedback.deleteWhat')}
          cancel={t('reset.cancel')}
          confirm={t('feedback.deleteConfirm')}
          onCancel={() => setAsked(null)}
          onConfirm={() => {
            setAsked(null);
            void remove(asked);
          }}
        />
      )}
    </>
  );
};
