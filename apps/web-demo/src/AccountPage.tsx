import { AiHubError, BROWSER_LIMITS, type Account, type AccountAccess } from '@ai-hub/contracts';
import { formatTimestamp } from '@ai-hub/i18n';
import { CircleAlert, Download, LogOut, Trash2 } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { daysUntil, endedText } from './access.tsx';
import { saveFile } from './files.ts';
import { Leftovers, type Leftover } from './Leftovers.tsx';
import { Modal } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { useReal } from './real-answers.ts';
import { failureMessage, failureOf } from './reason-text.ts';
import { useNow } from './use-now.ts';

type Action = 'sign_out' | 'export' | 'delete';
interface Result {
  readonly action: Action;
  /** Null after a success. */
  readonly error: unknown;
}

const Access = ({ access }: { readonly access: AccountAccess }) => {
  const { t, locale } = usePreferences();
  const now = useNow();
  const { endsAt, deletesAt } = access;
  if (endsAt === null || deletesAt === null) return <p>{t('access.noEnd')}</p>;
  const until = { time: formatTimestamp(locale, deletesAt) };
  const ended = endedText(t, locale, access);
  if (ended !== null) {
    return (
      <>
        <p className="warning">
          <CircleAlert size={20} aria-hidden="true" />
          {ended}
        </p>
        <p>{t('access.stillWorks', until)}</p>
        <p>{t('access.browserKeeps')}</p>
      </>
    );
  }
  const days = daysUntil(endsAt, now);
  return (
    <>
      <p>
        {t('access.activeUntil', { time: formatTimestamp(locale, endsAt) })}{' '}
        <strong>{days > 0 ? t('access.daysLeft', { days }) : t('access.lastDay')}</strong>
      </p>
      <p>{t('access.afterEnd', until)}</p>
      <p>{t('access.browserKeeps')}</p>
    </>
  );
};

export const AccountPage = ({
  account,
  access,
  onSignOut,
  onExport,
  onDelete,
  isNotStorable,
  pending,
  onDeleteLeftovers,
  statistics,
}: {
  readonly account: Account;
  /** The newest one. The one of `account` is as old as the sign-in. */
  readonly access: AccountAccess | null;
  readonly onSignOut: () => Promise<void>;
  /** Everything the server and this browser store about the person. */
  readonly onExport: () => Promise<unknown>;
  readonly onDelete: () => Promise<void>;
  /** True for a deletion that never began, because this browser cannot store anything. */
  readonly isNotStorable: (error: unknown) => boolean;
  readonly pending: readonly Leftover[];
  readonly onDeleteLeftovers: (epoch: string) => Promise<void>;
  readonly statistics: ReactNode;
}) => {
  const { t, locale } = usePreferences();
  const id = useId();
  const [working, setWorking] = useState<Action | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [isAsking, setIsAsking] = useState(false);

  const run = async (action: Action, work: () => Promise<void>): Promise<void> => {
    if (working) return;
    setWorking(action);
    setResult(null);
    try {
      await work();
      setResult({ action, error: null });
    } catch (error) {
      setResult({ action, error });
    } finally {
      setWorking(null);
    }
  };

  const exportData = async (): Promise<void> => {
    const text = JSON.stringify(await onExport(), null, 2);
    saveFile('ai-hub-data.json', 'application/json', new TextEncoder().encode(text));
  };

  const errorText = ({ action, error }: Result): string => {
    const code = error instanceof AiHubError ? error.data.code : null;
    if (action === 'delete') {
      if (isNotStorable(error)) return t('server.deleteNotNoted');
      if (code === 'INVALID_INPUT') return t('server.deleteRunning');
      if (code === 'SERVER_FAILED') return t('server.deleteUnclear');
    }
    return failureMessage(t, failureOf(error));
  };

  /** Next to the button it belongs to, and always present, so that it is read out. */
  const resultOf = (action: Action) => (
    <div role="alert" className="form-failure">
      {result?.action === action && result.error !== null && (
        <p className="field-error">
          <CircleAlert size={16} aria-hidden="true" />
          {errorText(result)}
        </p>
      )}
    </div>
  );

  const real = useReal();
  const { consent } = account;
  return (
    <>
      <h1 tabIndex={-1}>{t('nav.account')}</h1>
      <p className="intro">{t('server.accountIntro')}</p>
      {/* An unconfirmed one may still be an account in use, so only its owner decides, who has to
          sign out here first. */}
      <Leftovers
        pending={pending.filter(({ isConfirmed }) => isConfirmed)}
        onDelete={onDeleteLeftovers}
      />

      <section className="panel" aria-labelledby={`${id}-account`}>
        <h2 id={`${id}-account`}>{t('nav.account')}</h2>
        <dl className="facts">
          <dt>{t('server.accountName')}</dt>
          <dd>{account.displayName}</dd>
          <dt>{t('server.accountRole')}</dt>
          <dd>{t(account.role === 'admin' ? 'server.roleAdmin' : 'server.roleTester')}</dd>
          <dt>{t('server.accountConsent')}</dt>
          <dd>
            {consent
              ? t('server.accountConsentAt', { time: formatTimestamp(locale, consent.grantedAt) })
              : t('server.accountConsentNone')}
          </dd>
        </dl>
        <p>{t('server.gateStorage')}</p>
        <p>{t('server.signOutBody', { minutes: BROWSER_LIMITS.pauseSeconds / 60 })}</p>
        {resultOf('sign_out')}
        <div className="button-row">
          <button
            type="button"
            className="button button-secondary"
            aria-disabled={working !== null}
            onClick={() => void run('sign_out', onSignOut)}
          >
            <LogOut size={16} aria-hidden="true" />
            {t(working === 'sign_out' ? 'server.working' : 'server.signOut')}
          </button>
        </div>
      </section>

      {access && (
        <section className="panel" aria-labelledby={`${id}-access`}>
          <h2 id={`${id}-access`}>{t('access.title')}</h2>
          <Access access={access} />
        </section>
      )}

      {statistics}

      <section className="panel" aria-labelledby={`${id}-export`}>
        <h2 id={`${id}-export`}>{t('server.exportTitle')}</h2>
        <p>{t('server.exportBody')}</p>
        {real && <p>{t('real.exportAccount')}</p>}
        {resultOf('export')}
        <div role="status" className="form-failure">
          {result?.action === 'export' && result.error === null && t('server.exportDone')}
        </div>
        <div className="button-row">
          <button
            type="button"
            className="button button-secondary"
            aria-disabled={working !== null}
            onClick={() => void run('export', exportData)}
          >
            <Download size={16} aria-hidden="true" />
            {t(working === 'export' ? 'server.working' : 'server.exportAction')}
          </button>
        </div>
      </section>

      <section className="panel" aria-labelledby={`${id}-delete`}>
        <h2 id={`${id}-delete`}>{t('server.deleteTitle')}</h2>
        <p>{t('server.deleteIntro')}</p>
        <p>{t('server.deleteKept')}</p>
        {real && <p>{t('real.deleteKept')}</p>}
        {resultOf('delete')}
        <div className="button-row">
          <button
            type="button"
            className="button button-danger"
            aria-disabled={working !== null}
            onClick={() => {
              if (!working) setIsAsking(true);
            }}
          >
            <Trash2 size={16} aria-hidden="true" />
            {t(working === 'delete' ? 'server.working' : 'server.deleteAction')}
          </button>
        </div>
      </section>

      {isAsking && (
        <Modal
          title={t('server.deleteAsk')}
          onDismiss={() => setIsAsking(false)}
          actions={
            <>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setIsAsking(false)}
              >
                {t('reset.cancel')}
              </button>
              <button
                type="button"
                className="button button-danger"
                onClick={() => {
                  setIsAsking(false);
                  void run('delete', onDelete);
                }}
              >
                {t('server.deleteAction')}
              </button>
            </>
          }
        >
          <p>{t('server.deleteWhat')}</p>
          <p>{t('server.deleteKept')}</p>
          {real && <p>{t('real.deleteKept')}</p>}
        </Modal>
      )}
    </>
  );
};
