import type { BudgetStatus } from '@ai-hub/contracts';
import { formatTimestamp } from '@ai-hub/i18n';
import { CircleAlert, OctagonX, Pause, Play, RefreshCw } from 'lucide-react';
import { useId, useState } from 'react';
import {
  Freshness,
  OutcomeNote,
  useLoaded,
  type Administration,
  type Loaded,
  type Outcome,
} from './admin-data.tsx';
import { AdminHeld } from './AdminHeld.tsx';
import { AdminInvites } from './AdminInvites.tsx';
import { AdminFeedback, AdminTotals } from './AdminVoluntary.tsx';
import { ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { failureMessage, failureOf } from './reason-text.ts';
import { useNow } from './use-now.ts';

const useIsOver = (budget: BudgetStatus | null): boolean => {
  const now = useNow();
  return budget !== null && Date.parse(budget.endsAt) <= Date.parse(now);
};

/** What the last comparison with the records has found, and what the amounts show since then. */
const CheckResult = ({ budget }: { readonly budget: BudgetStatus }) => {
  const { t, locale } = usePreferences();
  const { reconciliation, integrity } = budget;
  if (!reconciliation) return <p className="helper">{t('admin.neverChecked')}</p>;
  const time = formatTimestamp(locale, reconciliation.checkedAt);
  const { differences } = reconciliation;
  if (Object.values(differences).some((count) => count > 0)) {
    return <p>{t('admin.checkedDifferent', { time, ...differences })}</p>;
  }
  return integrity === 'inconsistent' ? (
    <p>{t('admin.checkedBefore', { time })}</p>
  ) : (
    <p className="helper">{t('admin.checked', { time })}</p>
  );
};

/** The amounts as they are stored. Wrong ones are shown too, and named as wrong. */
const Budget = ({ data }: { readonly data: Loaded<BudgetStatus> }) => {
  const { t, locale } = usePreferences();
  const id = useId();
  const budget = data.value;
  const isOver = useIsOver(budget);
  const amount = (credits: number): string => t('server.creditsAmount', { credits });
  const taken = budget ? budget.settled + budget.reserved : 0;
  const percent = budget && budget.limit > 0 ? Math.floor((taken * 100) / budget.limit) : 0;
  return (
    <section className="panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t('admin.budgetTitle')}</h2>
      <Freshness data={data} />
      {budget && (
        <>
          {isOver ? (
            <p className="warning">
              <CircleAlert size={20} aria-hidden="true" />
              {t('admin.periodOver', { end: formatTimestamp(locale, budget.endsAt) })}
            </p>
          ) : (
            <p>
              {t('admin.period', {
                start: formatTimestamp(locale, budget.startsAt),
                end: formatTimestamp(locale, budget.endsAt),
              })}
            </p>
          )}
          {budget.integrity === 'inconsistent' && (
            <div className="warning">
              <CircleAlert size={20} aria-hidden="true" />
              <div>
                <h3>{t('admin.mismatchTitle')}</h3>
                <p>{t('admin.mismatch')}</p>
              </div>
            </div>
          )}
          {budget.alertPercent > 0 ? (
            <p className="warning">
              <CircleAlert size={20} aria-hidden="true" />
              {t('admin.alert', { percent: budget.alertPercent })}
            </p>
          ) : null}
          <div>
            {/* The sentence below it says the same. */}
            <div className="budget-bar" data-alert={budget.alertPercent > 0} aria-hidden="true">
              <div style={{ inlineSize: `${Math.min(percent, 100)}%` }} />
            </div>
            <p>{t('admin.share', { percent })}</p>
          </div>
          <dl className="facts">
            <dt>{t('admin.limit')}</dt>
            <dd>{amount(budget.limit)}</dd>
            <dt>{t('server.creditsUsed')}</dt>
            <dd>{amount(budget.settled)}</dd>
            <dt>{t('admin.reserved')}</dt>
            <dd>{amount(budget.reserved)}</dd>
            <dt>{t('admin.heldPart')}</dt>
            <dd>{amount(budget.held.credits)}</dd>
            <dt>{t('admin.left')}</dt>
            <dd>{amount(budget.limit - taken)}</dd>
          </dl>
          <CheckResult budget={budget} />
          <p className="helper">{t('admin.limitFixed')}</p>
        </>
      )}
    </section>
  );
};

const PAUSED_TEXT = {
  administrator: 'admin.pausedByAdmin',
  charge_above_reservation: 'admin.pausedByCharge',
  ledger_mismatch: 'admin.pausedByMismatch',
} as const;

/** The buttons stay if nothing can be read, because then somebody may need them most. */
const Tasks = ({
  administration,
  data,
  onChanged,
}: {
  readonly administration: Administration;
  readonly data: Loaded<BudgetStatus>;
  /** Stopped tasks can leave credits that are held. */
  readonly onChanged: () => void;
}) => {
  const { t } = usePreferences();
  const id = useId();
  const [working, setWorking] = useState<'pause' | 'stop' | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const budget = data.value;
  const isOver = useIsOver(budget);
  const isPaused = budget !== null && budget.pauseReason !== null;
  const isWrong = budget?.integrity === 'inconsistent';

  const run = async (
    action: 'pause' | 'stop',
    work: () => Promise<BudgetStatus>,
    done: string,
  ): Promise<void> => {
    if (working) return;
    setWorking(action);
    setOutcome(null);
    try {
      data.show(await work());
      setOutcome({ text: done, isFailure: false });
    } catch (error) {
      const failure = failureOf(error);
      const isUnsure = action === 'stop' && failure === 'SERVER_FAILED';
      setOutcome({
        text: isUnsure ? t('admin.stopUnsure') : failureMessage(t, failure),
        isFailure: true,
      });
      void data.reload();
    } finally {
      setWorking(null);
      onChanged();
    }
  };

  return (
    <section className="panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t('admin.tasksTitle')}</h2>
      {budget?.pauseReason ? (
        <p className="warning">
          <CircleAlert size={20} aria-hidden="true" />
          {t(PAUSED_TEXT[budget.pauseReason])}
        </p>
      ) : (
        budget && !isOver && <p>{t('admin.canStart')}</p>
      )}
      {isPaused && isWrong && <p id={`${id}-wrong`}>{t('reason.ledgerMismatch')}</p>}
      <p>{t('admin.pauseMeaning')}</p>
      <p>{t('admin.stopMeaning')}</p>
      <OutcomeNote outcome={outcome} />
      <div className="button-row">
        <button
          type="button"
          className="button button-secondary"
          aria-disabled={working !== null || (isPaused && isWrong)}
          aria-describedby={isPaused && isWrong ? `${id}-wrong` : undefined}
          onClick={() => {
            if (isPaused && isWrong) return;
            void run(
              'pause',
              () => administration.setPaused(!isPaused),
              t(isPaused ? 'admin.resumeDone' : 'admin.pauseDone'),
            );
          }}
        >
          {isPaused ? (
            <Play size={16} aria-hidden="true" />
          ) : (
            <Pause size={16} aria-hidden="true" />
          )}
          {t(working === 'pause' ? 'server.working' : isPaused ? 'admin.resume' : 'admin.pause')}
        </button>
        <button
          type="button"
          className="button button-danger"
          aria-disabled={working !== null}
          onClick={() => {
            if (!working) setIsAsking(true);
          }}
        >
          <OctagonX size={16} aria-hidden="true" />
          {t(working === 'stop' ? 'server.working' : 'admin.stopAll')}
        </button>
      </div>
      {isAsking && (
        <ConfirmDialog
          title={t('admin.stopAsk')}
          body={
            <>
              <p>{t('admin.stopWhat')}</p>
              <p>{t('admin.stopCredits')}</p>
            </>
          }
          cancel={t('reset.cancel')}
          confirm={t('admin.stopAll')}
          onCancel={() => setIsAsking(false)}
          onConfirm={() => {
            setIsAsking(false);
            void run('stop', administration.stopAll, t('admin.stopDone'));
          }}
        />
      )}
    </section>
  );
};

/** Totals and invites. The server names no person and sends no content here. */
export const AdminPage = ({ administration }: { readonly administration: Administration }) => {
  const { t } = usePreferences();
  const budget = useLoaded(administration.readBudget);
  const held = useLoaded(administration.readHeld);
  const invites = useLoaded(administration.readInvites);
  const totals = useLoaded(administration.readStatistics);
  const feedback = useLoaded(administration.readFeedback);
  const reloadAmounts = (): void => {
    void budget.reload();
    void held.reload();
  };
  return (
    <>
      <h1 tabIndex={-1}>{t('nav.admin')}</h1>
      <p className="intro">{t('admin.intro')}</p>
      <div className="button-row">
        <button
          type="button"
          className="button button-secondary"
          onClick={() => {
            reloadAmounts();
            void invites.reload();
            void totals.reload();
            void feedback.reload();
          }}
        >
          <RefreshCw size={16} aria-hidden="true" />
          {t('server.creditsRefresh')}
        </button>
      </div>
      <Budget data={budget} />
      <Tasks administration={administration} data={budget} onChanged={() => void held.reload()} />
      <AdminHeld administration={administration} data={held} onChanged={reloadAmounts} />
      <AdminInvites
        administration={administration}
        data={invites}
        limit={budget.value?.limit ?? null}
        onChanged={reloadAmounts}
      />
      <AdminTotals data={totals} />
      <AdminFeedback data={feedback} />
    </>
  );
};
