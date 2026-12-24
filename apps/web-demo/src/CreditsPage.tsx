import type { CreditStatement, LedgerEntry } from '@ai-hub/contracts';
import { formatTimestamp } from '@ai-hub/i18n';
import { RefreshCw } from 'lucide-react';
import { useEffect, useId, useSyncExternalStore } from 'react';
import type { Readable } from './extension.ts';
import { usePreferences } from './preferences.tsx';

const ENTRY_TEXT = {
  grant: 'server.entryGrant',
  reserve: 'server.entryReserve',
  release: 'server.entryRelease',
  settle: 'server.entrySettle',
} as const satisfies Record<LedgerEntry['type'], string>;

/** The reservations that no later entry has closed, whatever became of their runs. */
const openReservations = (entries: readonly LedgerEntry[]): ReadonlySet<LedgerEntry> => {
  const closed = new Set(
    entries.filter(({ type }) => type === 'settle' || type === 'release').map(({ runId }) => runId),
  );
  return new Set(entries.filter(({ type, runId }) => type === 'reserve' && !closed.has(runId)));
};

export const CreditsPage = ({
  statement: source,
  onRefresh,
}: {
  readonly statement: Readable<CreditStatement | null>;
  readonly onRefresh: () => Promise<void>;
}) => {
  const { t, locale } = usePreferences();
  const id = useId();
  const statement = useSyncExternalStore(source.subscribe, source.get, source.get);
  useEffect(() => void onRefresh(), [onRefresh]);

  const amount = (credits: number): string => t('server.creditsAmount', { credits });
  const open = openReservations(statement?.entries ?? []);
  return (
    <>
      <h1 tabIndex={-1}>{t('nav.credits')}</h1>
      <p className="intro">{t('server.creditsIntro')}</p>
      {!statement && <p className="helper">{t('server.creditsLoading')}</p>}
      {statement && (
        <>
          <section className="panel" aria-labelledby={`${id}-balance`}>
            <h2 id={`${id}-balance`}>{t('billing.demoCredit')}</h2>
            <dl className="facts">
              <dt>{t('server.creditsAvailable')}</dt>
              <dd>{amount(statement.balance.available)}</dd>
              <dt>{t('server.creditsHeld')}</dt>
              <dd>{amount(statement.balance.reserved)}</dd>
              <dt>{t('server.creditsUsed')}</dt>
              <dd>{amount(statement.balance.settled)}</dd>
              <dt>{t('server.creditsGranted')}</dt>
              <dd>{amount(statement.balance.granted)}</dd>
            </dl>
            <p>{t('billing.noRealMoney')}</p>
            <div className="button-row">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => void onRefresh()}
              >
                <RefreshCw size={16} aria-hidden="true" />
                {t('server.creditsRefresh')}
              </button>
            </div>
          </section>

          <section className="panel" aria-labelledby={`${id}-held`}>
            <h2 id={`${id}-held`}>{t('server.heldTitle')}</h2>
            <p>
              <strong>
                {statement.balance.reserved === 0
                  ? t('server.heldNone')
                  : t('server.heldNow', { runs: open.size })}
              </strong>
            </p>
            <p>{t('server.heldBody')}</p>
            <p>{t('server.heldUnknown')}</p>
          </section>

          <section className="panel" aria-labelledby={`${id}-entries`}>
            <h2 id={`${id}-entries`}>{t('server.entriesTitle')}</h2>
            <ul className="notes">
              {statement.entries.map((entry) => (
                <li key={entry.id}>
                  <div>
                    <p>
                      {t(ENTRY_TEXT[entry.type])}{' '}
                      {open.has(entry) && (
                        <span className="badge badge-warning">{t('server.entryOpen')}</span>
                      )}
                    </p>
                    <p className="helper">
                      <time dateTime={entry.createdAt}>
                        {formatTimestamp(locale, entry.createdAt)}
                      </time>
                    </p>
                  </div>
                  <span className="amount">{amount(entry.amount)}</span>
                </li>
              ))}
            </ul>
            <p className="helper">{t('server.entriesNote')}</p>
          </section>
        </>
      )}
    </>
  );
};
