import {
  BETA_LIMITS,
  simulatedCredits,
  type CreatedInvite,
  type InviteSummary,
  type Uuid,
} from '@ai-hub/contracts';
import { formatTimestamp } from '@ai-hub/i18n';
import { Copy, EyeOff } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  Freshness,
  NumberField,
  OutcomeNote,
  wholeNumber,
  type Administration,
  type Loaded,
  type Outcome,
} from './admin-data.tsx';
import { ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { failureMessage, failureOf } from './reason-text.ts';

/** The server refuses a longer one. */
const MAX_INVITE_DAYS = 30;
const DAY_MS = 86_400_000;
/** So that the longest one is not refused if the clock of the server is a little behind. */
const CLOCK_MARGIN_MS = 60_000;

/** Tells invites apart without a name. It is no part of the code, so anyone may know it. */
const inviteNumber = (id: Uuid): string => `${id.slice(0, 4)}-${id.slice(4, 8)}`.toUpperCase();

/** The only place that ever shows the code. It is kept nowhere and leaves with this component. */
const InviteCode = ({
  created: { id: inviteId, invite: code },
  onHide,
}: {
  readonly created: CreatedInvite;
  readonly onHide: () => void;
}) => {
  const { t } = usePreferences();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  useEffect(() => box.current?.focus(), []);
  const copy = async (): Promise<void> => {
    setOutcome(null);
    try {
      await navigator.clipboard.writeText(code);
      setOutcome({ text: t('admin.inviteCopied'), isFailure: false });
    } catch {
      setOutcome({ text: t('admin.inviteNotCopied'), isFailure: true });
    }
  };
  return (
    <div ref={box} className="suggestion" role="group" aria-labelledby={`${id}-text`} tabIndex={-1}>
      <p id={`${id}-text`}>{t('admin.inviteReady')}</p>
      <p className="mono invite-code">{code}</p>
      <p>
        <strong>{t('admin.inviteNumber', { number: inviteNumber(inviteId) })}</strong>
      </p>
      <p className="helper">{t('admin.inviteNumberHint')}</p>
      <OutcomeNote outcome={outcome} />
      <div className="button-row">
        <button type="button" className="button" onClick={() => void copy()}>
          <Copy size={16} aria-hidden="true" />
          {t('admin.inviteCopy')}
        </button>
        <button type="button" className="button button-secondary" onClick={onHide}>
          <EyeOff size={16} aria-hidden="true" />
          {t('admin.inviteHide')}
        </button>
      </div>
    </div>
  );
};

const STATE_TEXT = {
  open: 'admin.stateOpen',
  expired: 'admin.stateExpired',
  revoked: 'admin.stateRevoked',
  used: 'admin.stateUsed',
  ended: 'admin.stateEnded',
} as const satisfies Record<InviteSummary['state'], string>;

const InviteItem = ({
  invite,
  isWorking,
  onRevoke,
}: {
  readonly invite: InviteSummary;
  readonly isWorking: boolean;
  readonly onRevoke: () => void;
}) => {
  const { t, locale } = usePreferences();
  const id = useId();
  const { state, credits, createdAt, expiresAt, accessEndsAt } = invite;
  // An administrator has no end, and this version has only one, whose access cannot be ended.
  const canRevoke = state === 'open' || (state === 'used' && accessEndsAt !== null);
  const time = (at: string): string => formatTimestamp(locale, at);
  return (
    <li>
      <div>
        <p id={`${id}-number`}>
          <strong>{t('admin.inviteNumber', { number: inviteNumber(invite.id) })}</strong>
        </p>
        <p id={`${id}-facts`}>
          {t('admin.inviteFacts', {
            credits: t('server.creditsAmount', { credits }),
            time: time(createdAt),
          })}{' '}
          <span className={state === 'open' ? 'badge' : 'badge badge-neutral'}>
            {t(STATE_TEXT[state])}
          </span>
        </p>
        {(state === 'open' || state === 'expired') && (
          <p className="helper">{t('admin.inviteUntil', { time: time(expiresAt) })}</p>
        )}
        {state === 'used' && (
          <p className="helper">
            {accessEndsAt === null
              ? t('admin.accessNoEnd')
              : t('admin.accessUntil', { time: time(accessEndsAt) })}
          </p>
        )}
        {state === 'ended' && accessEndsAt !== null && (
          <p className="helper">{t('admin.accessEnded', { time: time(accessEndsAt) })}</p>
        )}
      </div>
      {canRevoke && (
        <button
          type="button"
          id={`${id}-revoke`}
          className="button button-secondary"
          aria-disabled={isWorking}
          aria-labelledby={`${id}-revoke ${id}-number`}
          aria-describedby={`${id}-facts`}
          onClick={() => {
            if (!isWorking) onRevoke();
          }}
        >
          {t(
            isWorking
              ? 'server.working'
              : state === 'open'
                ? 'admin.cancelInvite'
                : 'admin.endAccess',
          )}
        </button>
      )}
    </li>
  );
};

export const AdminInvites = ({
  administration,
  data,
  limit,
  onChanged,
}: {
  readonly administration: Administration;
  readonly data: Loaded<readonly InviteSummary[]>;
  /** The most credits of one invite. Null while nobody knows it. */
  readonly limit: number | null;
  /** The tasks of a person whose access has ended are stopped. */
  readonly onChanged: () => void;
}) => {
  const { t } = usePreferences();
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const [credits, setCredits] = useState('');
  const [days, setDays] = useState('7');
  const [invalid, setInvalid] = useState<readonly ('credits' | 'days')[]>([]);
  const [shown, setShown] = useState<CreatedInvite | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [asked, setAsked] = useState<InviteSummary | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const create = async (amount: number, lifetime: number): Promise<void> => {
    setWorking('create');
    setOutcome(null);
    try {
      const expiresAt = new Date(Date.now() + lifetime * DAY_MS - CLOCK_MARGIN_MS).toISOString();
      setShown(await administration.createInvite({ credits: simulatedCredits(amount), expiresAt }));
      setCredits('');
    } catch (error) {
      const failure = failureOf(error);
      setOutcome({
        text: failure === 'SERVER_FAILED' ? t('admin.inviteUnsure') : failureMessage(t, failure),
        isFailure: true,
      });
    } finally {
      setWorking(null);
      void data.reload();
    }
  };

  const submit = (): void => {
    if (working || limit === null) return;
    const amount = wholeNumber(credits, 1, limit);
    const lifetime = wholeNumber(days, 1, MAX_INVITE_DAYS);
    const found = [
      ...(amount === null ? (['credits'] as const) : []),
      ...(lifetime === null ? (['days'] as const) : []),
    ];
    setInvalid(found);
    if (found[0]) document.getElementById(`${id}-${found[0]}`)?.focus();
    if (amount !== null && lifetime !== null) void create(amount, lifetime);
  };

  const revoke = async (invite: InviteSummary): Promise<void> => {
    if (working) return;
    setWorking(invite.id);
    setOutcome(null);
    try {
      const invites = await administration.revoke(invite.id);
      data.show(invites);
      // Somebody may have used it in the last moment. Then their access has ended.
      const hasEnded = invites.some((one) => one.id === invite.id && one.state === 'ended');
      setOutcome({ text: t(hasEnded ? 'admin.endDone' : 'admin.cancelDone'), isFailure: false });
      // The button is gone.
      title.current?.focus();
    } catch (error) {
      const failure = failureOf(error);
      setOutcome({
        text: failure === 'SERVER_FAILED' ? t('admin.endUnsure') : failureMessage(t, failure),
        isFailure: true,
      });
      void data.reload();
    } finally {
      setWorking(null);
      onChanged();
    }
  };

  const isOpen = asked?.state === 'open';
  return (
    <section className="panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} ref={title} tabIndex={-1}>
        {t('admin.invitesTitle')}
      </h2>
      <p>{t('admin.inviteRule', { days: BETA_LIMITS.accessDays })}</p>
      {shown ? (
        <InviteCode
          created={shown}
          onHide={() => {
            setShown(null);
            title.current?.focus();
          }}
        />
      ) : (
        limit !== null && (
          <form
            noValidate
            aria-label={t('admin.inviteCreate')}
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <NumberField
              id={`${id}-credits`}
              label={t('admin.inviteCredits')}
              value={credits}
              min={1}
              max={limit}
              isInvalid={invalid.includes('credits')}
              onChange={setCredits}
            />
            <NumberField
              id={`${id}-days`}
              label={t('admin.inviteDays')}
              value={days}
              min={1}
              max={MAX_INVITE_DAYS}
              isInvalid={invalid.includes('days')}
              onChange={setDays}
            />
            <div className="button-row">
              <button type="submit" className="button" aria-disabled={working !== null}>
                {t(working === 'create' ? 'server.working' : 'admin.inviteCreate')}
              </button>
            </div>
          </form>
        )
      )}
      <OutcomeNote outcome={outcome} />
      <Freshness data={data} />
      {data.value &&
        (data.value.length === 0 ? (
          <p>{t('admin.invitesNone')}</p>
        ) : (
          <ul className="notes invites">
            {data.value.map((invite) => (
              <InviteItem
                key={invite.id}
                invite={invite}
                isWorking={working === invite.id}
                onRevoke={() => setAsked(invite)}
              />
            ))}
          </ul>
        ))}
      {asked && (
        <ConfirmDialog
          title={t(isOpen ? 'admin.cancelAsk' : 'admin.endAsk')}
          body={
            <>
              <p>
                <strong>{t('admin.inviteNumber', { number: inviteNumber(asked.id) })}</strong>
              </p>
              <p>
                {isOpen
                  ? t('admin.cancelWhat')
                  : t('admin.endWhat', { days: BETA_LIMITS.contentDays })}
              </p>
            </>
          }
          cancel={t('reset.cancel')}
          confirm={t(isOpen ? 'admin.cancelInvite' : 'admin.endAccess')}
          onCancel={() => setAsked(null)}
          onConfirm={() => {
            setAsked(null);
            void revoke(asked);
          }}
        />
      )}
    </section>
  );
};
