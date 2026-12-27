import type {
  BudgetStatus,
  CreatedInvite,
  CreateInviteRequest,
  FeedbackList,
  HeldReservation,
  InviteSummary,
  StatisticsSummary,
  Uuid,
} from '@ai-hub/contracts';
import { formatTimestamp } from '@ai-hub/i18n';
import { CircleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePreferences } from './preferences.tsx';

/** What the page may ask of the service, which checks the role itself every time. */
export interface Administration {
  readonly readBudget: () => Promise<BudgetStatus>;
  readonly setPaused: (isPaused: boolean) => Promise<BudgetStatus>;
  readonly stopAll: () => Promise<BudgetStatus>;
  readonly readHeld: () => Promise<readonly HeldReservation[]>;
  readonly settle: (id: Uuid, usedCredits: number) => Promise<readonly HeldReservation[]>;
  readonly readInvites: () => Promise<readonly InviteSummary[]>;
  readonly createInvite: (input: CreateInviteRequest) => Promise<CreatedInvite>;
  readonly revoke: (id: Uuid) => Promise<readonly InviteSummary[]>;
  readonly readStatistics: () => Promise<StatisticsSummary>;
  readonly readFeedback: () => Promise<FeedbackList['feedback']>;
}

export interface Loaded<T> {
  /** The last one that could be read. Null before that. */
  readonly value: T | null;
  /** When it was read. */
  readonly at: string | null;
  /** The last attempt to read it has failed. */
  readonly hasFailed: boolean;
  readonly reload: () => Promise<void>;
  /** Shows what the server has answered to a change. */
  readonly show: (value: T) => void;
}

/** A list or an amount of the server. An answer that a newer one has overtaken is not shown. */
export const useLoaded = <T,>(read: () => Promise<T>): Loaded<T> => {
  const [state, setState] = useState<Pick<Loaded<T>, 'value' | 'at' | 'hasFailed'>>({
    value: null,
    at: null,
    hasFailed: false,
  });
  const turn = useRef(0);
  const show = useCallback((value: T): void => {
    turn.current += 1;
    setState({ value, at: new Date().toISOString(), hasFailed: false });
  }, []);
  const reload = useCallback((): Promise<void> => {
    turn.current += 1;
    const own = turn.current;
    return read().then(
      (value) => {
        if (turn.current === own) show(value);
      },
      () => {
        if (turn.current === own) setState((current) => ({ ...current, hasFailed: true }));
      },
    );
  }, [read, show]);
  useEffect(() => void reload(), [reload]);
  return { ...state, reload, show };
};

/** Says how old the data below it is, and never lets old data look like new. */
export const Freshness = ({
  data: { value, at, hasFailed },
}: {
  readonly data: Pick<Loaded<unknown>, 'value' | 'at' | 'hasFailed'>;
}) => {
  const { t, locale } = usePreferences();
  const time = at === null ? '' : formatTimestamp(locale, at);
  if (hasFailed) {
    return (
      <p className="warning">
        <CircleAlert size={20} aria-hidden="true" />
        {value === null ? t('admin.loadFailed') : t('admin.stale', { time })}
      </p>
    );
  }
  return (
    <p className="helper">{value === null ? t('admin.loading') : t('admin.asOf', { time })}</p>
  );
};

/** The result of the last action in one part of the page. */
export interface Outcome {
  readonly text: string;
  readonly isFailure: boolean;
}

/** Both places are always present, so that each result is read out. */
export const OutcomeNote = ({ outcome }: { readonly outcome: Outcome | null }) => (
  <>
    <div role="alert" className="form-failure">
      {outcome?.isFailure && (
        <p className="field-error">
          <CircleAlert size={16} aria-hidden="true" />
          {outcome.text}
        </p>
      )}
    </div>
    <div aria-live="polite" className="form-failure">
      {outcome?.isFailure === false && <p>{outcome.text}</p>}
    </div>
  </>
);

/** Null if it is no whole number in this range. */
export const wholeNumber = (text: string, min: number, max: number): number | null => {
  const value = /^\d{1,15}$/.test(text.trim()) ? Number(text) : Number.NaN;
  return value >= min && value <= max ? value : null;
};

export const NumberField = ({
  id,
  label,
  value,
  min,
  max,
  isInvalid,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly min: number;
  readonly max: number;
  readonly isInvalid: boolean;
  readonly onChange: (value: string) => void;
}) => {
  const { t } = usePreferences();
  return (
    <div className="field field-wide">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        aria-invalid={isInvalid}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.value)}
      />
      {isInvalid ? (
        <span id={`${id}-hint`} className="field-error">
          <CircleAlert size={16} aria-hidden="true" />
          {t('admin.numberInvalid', { min, max })}
        </span>
      ) : (
        <span id={`${id}-hint`} className="helper">
          {t('admin.numberRange', { min, max })}
        </span>
      )}
    </div>
  );
};
