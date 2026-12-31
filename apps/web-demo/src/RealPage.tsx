import type { LiveHeldList, LiveStatus, MicroIdr, Uuid } from '@ai-hub/contracts';
import { formatMicroIdr } from '@ai-hub/i18n';
import { CircleAlert, CircleCheck, OctagonX, RefreshCw } from 'lucide-react';
import { useId, useState } from 'react';
import { Freshness, OutcomeNote, useLoaded, type Loaded, type Outcome } from './admin-data.tsx';
import { ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { PROVIDER_NAMES, realReasonText } from './real-answers.ts';
import { RealHeld } from './RealHeld.tsx';
import { jakartaDay, lastDayOf, remainingOf } from './real-money.ts';
import { failureMessage, failureOf } from './reason-text.ts';
import { newTaskHref } from './route.ts';

/** What the page may ask of the service, which checks the role itself every time. */
export interface RealAdministration {
  readonly end: () => Promise<LiveStatus>;
  readonly readHeld: () => Promise<LiveHeldList['reservations']>;
  readonly settle: (id: Uuid, billed: MicroIdr) => Promise<LiveHeldList['reservations']>;
}

/** The numbers as they are stored. Wrong ones are shown too, and their reason names them as wrong. */
const Amounts = ({ status }: { readonly status: LiveStatus }) => {
  const { t, locale } = usePreferences();
  const { approval, calls, settledMicroIdr, reservedMicroIdr, held } = status;
  if (!approval) return null;
  const money = (amount: MicroIdr): string => formatMicroIdr(locale, amount);
  return (
    <dl className="facts">
      <dt>{t('real.provider')}</dt>
      <dd>{PROVIDER_NAMES[approval.provider]}</dd>
      <dt>{t('composer.model')}</dt>
      <dd>{approval.modelId}</dd>
      <dt>{t('real.firstDay')}</dt>
      <dd>{t('real.day', { day: jakartaDay(locale, Date.parse(approval.startsAt)) })}</dd>
      <dt>{t('real.lastDay')}</dt>
      <dd>{t('real.day', { day: lastDayOf(locale, approval.endsAt) })}</dd>
      <dt>{t('real.limit')}</dt>
      <dd>{money(approval.limitMicroIdr)}</dd>
      <dt>{t('real.used')}</dt>
      <dd>
        {held.count > 0
          ? t('real.usedOpen', { amount: money(settledMicroIdr) })
          : money(settledMicroIdr)}
      </dd>
      <dt>{t('real.reserved')}</dt>
      <dd>{money(reservedMicroIdr)}</dd>
      <dt>{t('real.held')}</dt>
      <dd>{t('real.heldCount', { amount: money(held.amountMicroIdr), count: held.count })}</dd>
      <dt>{t('real.left')}</dt>
      <dd>{money(remainingOf(status))}</dd>
      <dt>{t('real.calls')}</dt>
      <dd>{t('real.callsOf', { used: calls, limit: approval.maxCalls })}</dd>
    </dl>
  );
};

const State = ({ data }: { readonly data: Loaded<LiveStatus> }) => {
  const { t } = usePreferences();
  const id = useId();
  const status = data.value;
  return (
    <section className="panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t('real.stateTitle')}</h2>
      <Freshness data={data} />
      {status &&
        (status.offReason === null ? (
          <p className="mode-notice">
            <CircleCheck size={20} aria-hidden="true" />
            {t('real.on')}
          </p>
        ) : (
          <div className="warning">
            <CircleAlert size={20} aria-hidden="true" />
            <div>
              <p>
                <strong>{t('real.off')}</strong>
              </p>
              <p>{realReasonText(t, status.offReason)}</p>
            </div>
          </div>
        ))}
      {status && <Amounts status={status} />}
      <p>{t('real.moneyNote')}</p>
      <p className="helper">{t('real.fixed')}</p>
      {status?.offReason === null && (
        <div className="button-row">
          <a className="button button-secondary" href={newTaskHref()}>
            {t('real.askLink')}
          </a>
        </div>
      )}
    </section>
  );
};

/** Ends the approval. Nothing on this page starts, raises or prolongs one. */
const End = ({
  administration,
  data,
  onChanged,
}: {
  readonly administration: RealAdministration;
  readonly data: Loaded<LiveStatus>;
  /** A stopped answer can leave a cost that nobody knows. */
  readonly onChanged: () => void;
}) => {
  const { t } = usePreferences();
  const id = useId();
  const [isWorking, setIsWorking] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const status = data.value;
  // The button stays if nothing can be read, because then somebody may need it most.
  const isOver = status !== null && (!status.approval || status.offReason === 'stopped');
  if (isOver && !outcome) return null;

  const end = async (): Promise<void> => {
    if (isWorking) return;
    setIsWorking(true);
    setOutcome(null);
    try {
      data.show(await administration.end());
      setOutcome({ text: t('real.endDone'), isFailure: false });
    } catch (error) {
      const failure = failureOf(error);
      setOutcome({
        text: failure === 'SERVER_FAILED' ? t('real.endUnsure') : failureMessage(t, failure),
        isFailure: true,
      });
      void data.reload();
    } finally {
      setIsWorking(false);
      onChanged();
    }
  };

  return (
    <section className="panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t('real.endTitle')}</h2>
      <p>{t('real.endBody')}</p>
      <OutcomeNote outcome={outcome} />
      <div className="button-row">
        <button
          type="button"
          className="button button-danger"
          // Not removed after the end, which would take the focus away.
          aria-disabled={isWorking || isOver}
          onClick={() => {
            if (!isWorking && !isOver) setIsAsking(true);
          }}
        >
          <OctagonX size={16} aria-hidden="true" />
          {t(isWorking ? 'server.working' : 'real.endTitle')}
        </button>
      </div>
      {isAsking && (
        <ConfirmDialog
          title={t('real.endAsk')}
          body={t('real.endWhat')}
          cancel={t('reset.cancel')}
          confirm={t('real.endConfirm')}
          onCancel={() => setIsAsking(false)}
          onConfirm={() => {
            setIsAsking(false);
            void end();
          }}
        />
      )}
    </section>
  );
};

const Administrate = ({
  administration,
  data,
  reload,
}: {
  readonly administration: RealAdministration;
  readonly data: Loaded<LiveStatus>;
  /** Increases when the person asks for the newest data. */
  readonly reload: number;
}) => {
  const held = useLoaded(administration.readHeld);
  const [seen, setSeen] = useState(reload);
  if (seen !== reload) {
    setSeen(reload);
    void held.reload();
  }
  return (
    <>
      <End administration={administration} data={data} onChanged={() => void held.reload()} />
      <RealHeld
        administration={administration}
        data={held}
        approvalId={data.value ? (data.value.approval?.id ?? null) : undefined}
        onChanged={() => {
          void data.reload();
          void held.reload();
        }}
      />
    </>
  );
};

/** Real money: whether it can be spent now, what was spent and what nobody knows yet. */
export const RealPage = ({
  onRead,
  administration,
}: {
  readonly onRead: () => Promise<LiveStatus>;
  /** Only for an administrator. */
  readonly administration: RealAdministration | undefined;
}) => {
  const { t } = usePreferences();
  const data = useLoaded(onRead);
  const [reload, setReload] = useState(0);
  return (
    <>
      <h1 tabIndex={-1}>{t('real.title')}</h1>
      <p className="intro">{t('real.intro')}</p>
      <div className="button-row">
        <button
          type="button"
          className="button button-secondary"
          onClick={() => {
            void data.reload();
            setReload(reload + 1);
          }}
        >
          <RefreshCw size={16} aria-hidden="true" />
          {t('server.creditsRefresh')}
        </button>
      </div>
      <State data={data} />
      {administration && (
        <Administrate administration={administration} data={data} reload={reload} />
      )}
    </>
  );
};
