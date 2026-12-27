import { BETA_LIMITS, type ConsentRecord, type Locale } from '@ai-hub/contracts';
import { formatTimestamp } from '@ai-hub/i18n';
import { useId, useRef, useState } from 'react';
import { useHasEnded } from './access.tsx';
import { OutcomeNote, type Outcome } from './admin-data.tsx';
import { usePreferences } from './preferences.tsx';
import { failureMessage, failureOf } from './reason-text.ts';

/** Stored with the consent. Change it whenever the meaning of the text below changes. */
const STATISTICS_VERSION = 'statistics-1';

export type SetStatistics = (
  granted: boolean,
  text: { readonly consentVersion: string; readonly displayedLocale: Locale },
) => Promise<void>;

/** Off until the person says yes. Saying no sends nothing, because nothing changes. */
export const StatisticsConsent = ({
  consent,
  isAdmin,
  onSet,
}: {
  /** The one that counts now. */
  readonly consent: ConsentRecord | null;
  readonly isAdmin: boolean;
  readonly onSet: SetStatistics;
}) => {
  const { t, locale } = usePreferences();
  const id = useId();
  const hasEnded = useHasEnded();
  const title = useRef<HTMLHeadingElement>(null);
  const [isDeclined, setIsDeclined] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const set = async (granted: boolean): Promise<void> => {
    if (isWorking) return;
    setIsWorking(true);
    setOutcome(null);
    try {
      await onSet(granted, { consentVersion: STATISTICS_VERSION, displayedLocale: locale });
      setOutcome({
        text: t(granted ? 'statistics.onDone' : 'statistics.offDone'),
        isFailure: false,
      });
      setIsDeclined(!granted);
      // The button is gone.
      title.current?.focus();
    } catch (error) {
      setOutcome({ text: failureMessage(t, failureOf(error)), isFailure: true });
    } finally {
      setIsWorking(false);
    }
  };

  const isAsking = !consent && !hasEnded;
  return (
    <section className="panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} ref={title} tabIndex={-1}>
        {t('statistics.title')}
      </h2>
      {isAdmin && !consent ? (
        <p>{t('statistics.admin')}</p>
      ) : (
        <>
          <p>
            {consent
              ? t('statistics.isOn', { time: formatTimestamp(locale, consent.grantedAt) })
              : t('statistics.isOff')}
          </p>
          {isAsking && <h3>{t('statistics.ask')}</h3>}
          {(consent || isAsking) && (
            <>
              <p>{t('statistics.what')}</p>
              <p>{t('statistics.not')}</p>
              <p>{t('statistics.who', { count: BETA_LIMITS.minStatisticPeople })}</p>
              <p>{t('statistics.keep', { days: BETA_LIMITS.statisticDays })}</p>
            </>
          )}
          <OutcomeNote outcome={outcome} />
          {consent ? (
            <div className="button-row">
              <button
                type="button"
                className="button button-secondary"
                aria-disabled={isWorking}
                onClick={() => void set(false)}
              >
                {t(isWorking ? 'server.working' : 'statistics.stop')}
              </button>
            </div>
          ) : (
            isAsking && (
              // The same look for both answers, so that none is suggested.
              <div className="button-row">
                <button
                  type="button"
                  className="button button-secondary"
                  aria-disabled={isWorking}
                  onClick={() => void set(true)}
                >
                  {t(isWorking ? 'server.working' : 'statistics.yes')}
                </button>
                {!isDeclined && (
                  <button
                    type="button"
                    className="button button-secondary"
                    aria-disabled={isWorking}
                    onClick={() => {
                      if (isWorking) return;
                      setIsDeclined(true);
                      setOutcome({ text: t('statistics.isOff'), isFailure: false });
                      title.current?.focus();
                    }}
                  >
                    {t('statistics.no')}
                  </button>
                )}
              </div>
            )
          )}
        </>
      )}
    </section>
  );
};
