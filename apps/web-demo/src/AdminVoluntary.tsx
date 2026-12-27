import {
  BETA_LIMITS,
  type FeedbackList,
  type StatisticsSummary,
  type TaskType,
} from '@ai-hub/contracts';
import { formatDay, formatNumber } from '@ai-hub/i18n';
import { useId } from 'react';
import { Freshness, type Loaded } from './admin-data.tsx';
import { usePreferences } from './preferences.tsx';

const TYPE_TEXT = {
  ask: 'nav.ask',
  compare: 'workflow.kindCompare',
  council: 'workflow.kindCouncil',
  create: 'nav.create',
  research: 'nav.research',
  studio: 'nav.studio',
  agent: 'nav.agent',
  code: 'nav.developer',
  voice: 'nav.voice',
  automation: 'nav.automation',
} as const satisfies Record<TaskType, string>;

const OUTCOME_TEXT = {
  completed: 'workflow.statusCompleted',
  failed: 'workflow.statusFailed',
  cancelled: 'workflow.statusCancelled',
} as const satisfies Record<StatisticsSummary['rows'][number]['outcome'], string>;

/** Totals of the testers who agreed, with what they leave out. */
export const AdminTotals = ({ data }: { readonly data: Loaded<StatisticsSummary> }) => {
  const { t, locale } = usePreferences();
  const id = useId();
  return (
    <section className="panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t('admin.totalsTitle')}</h2>
      <p>
        {t('admin.totalsRules', {
          days: BETA_LIMITS.statisticDays,
          count: BETA_LIMITS.minStatisticPeople,
        })}
      </p>
      <p>{t('admin.totalsHeld')}</p>
      <p>{t('admin.totalsHint')}</p>
      <Freshness data={data} />
      {data.value && (
        <>
          <p>{t('admin.totalsPeople', { people: data.value.people })}</p>
          {data.value.rows.length === 0 ? (
            <p>{t('admin.totalsNone')}</p>
          ) : (
            <ul className="notes">
              {data.value.rows.map((row) => (
                <li key={`${row.taskType}-${row.outcome}`}>
                  <div>
                    <h3>{`${t(TYPE_TEXT[row.taskType])}, ${t(OUTCOME_TEXT[row.outcome])}`}</h3>
                    <dl className="facts">
                      <dt>{t('admin.totalsPersons')}</dt>
                      <dd>{formatNumber(locale, row.people)}</dd>
                      <dt>{t('admin.totalsTasks')}</dt>
                      <dd>{formatNumber(locale, row.count)}</dd>
                      <dt>{t('admin.totalsCredits')}</dt>
                      <dd>{t('server.creditsAmount', { credits: row.credits })}</dd>
                      <dt>{t('admin.totalsSeconds')}</dt>
                      <dd>{t('admin.seconds', { seconds: row.medianSeconds })}</dd>
                    </dl>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
};

/** What testers have written. The server sends no person and no time with it. */
export const AdminFeedback = ({ data }: { readonly data: Loaded<FeedbackList['feedback']> }) => {
  const { t, locale } = usePreferences();
  const id = useId();
  return (
    <section className="panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t('admin.feedbackTitle')}</h2>
      <p>{t('admin.feedbackIntro')}</p>
      <Freshness data={data} />
      {data.value?.length === 0 && <p>{t('admin.feedbackNone')}</p>}
      {data.value && data.value.length > 0 && (
        <ul className="notes">
          {data.value.map(({ id: item, rating, text, day }) => (
            <li key={item}>
              <div>
                <p>
                  <strong>
                    {t('admin.feedbackItem', { rating, day: formatDay(locale, day) })}
                  </strong>
                </p>
                {/* Written by a person, so it is shown as plain text. */}
                <p className="feedback-words">{text || t('feedback.noWords')}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
