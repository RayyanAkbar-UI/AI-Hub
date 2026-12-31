import { subtractMicroIdr, type LiveHeldList, type MicroIdr, type Uuid } from '@ai-hub/contracts';
import { formatMicroIdr, formatTimestamp } from '@ai-hub/i18n';
import { CircleAlert } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { Freshness, OutcomeNote, type Loaded, type Outcome } from './admin-data.tsx';
import { ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { parseRupiah } from './real-money.ts';
import { failureMessage, failureOf } from './reason-text.ts';
import type { RealAdministration } from './RealPage.tsx';

type Held = LiveHeldList['reservations'][number];

const HeldItem = ({
  item: { amountMicroIdr, reportedMicroIdr, heldSince, approvalId },
  currentApprovalId,
  isWorking,
  onSettle,
}: {
  readonly item: Held;
  /** Undefined as long as the page does not know it. */
  readonly currentApprovalId: Uuid | null | undefined;
  readonly isWorking: boolean;
  readonly onSettle: (billed: MicroIdr) => void;
}) => {
  const { t, locale } = usePreferences();
  const id = useId();
  const [text, setText] = useState('');
  const [isInvalid, setIsInvalid] = useState(false);
  const [asked, setAsked] = useState<MicroIdr | null>(null);
  const money = (amount: MicroIdr): string => formatMicroIdr(locale, amount);
  const isAbove = asked !== null && asked > amountMicroIdr;
  return (
    <li>
      <form
        className="held-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (isWorking) return;
          const billed = parseRupiah(locale, text);
          setIsInvalid(billed === null);
          if (billed === null) document.getElementById(`${id}-billed`)?.focus();
          else setAsked(billed);
        }}
      >
        <p id={`${id}-title`}>
          <strong>
            {t('real.heldItem', {
              amount: money(amountMicroIdr),
              time: formatTimestamp(locale, heldSince),
            })}
          </strong>
        </p>
        <p>
          {reportedMicroIdr === null
            ? t('real.heldNotReported')
            : t('real.heldReported', { amount: money(reportedMicroIdr) })}
        </p>
        {currentApprovalId !== undefined && approvalId !== currentApprovalId && (
          <p>{t('real.heldEarlier')}</p>
        )}
        <div className="field field-wide">
          <label htmlFor={`${id}-billed`}>{t('real.billed')}</label>
          <input
            id={`${id}-billed`}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={text}
            aria-invalid={isInvalid}
            aria-describedby={`${id}-hint`}
            onChange={(event) => {
              setIsInvalid(false);
              setText(event.target.value);
            }}
          />
          <span id={`${id}-hint`} className={isInvalid ? 'field-error' : 'helper'}>
            {isInvalid && <CircleAlert size={16} aria-hidden="true" />}
            {t(isInvalid ? 'real.billedInvalid' : 'real.billedHint')}
          </span>
        </div>
        <div className="button-row">
          <button
            type="submit"
            className="button button-secondary"
            aria-disabled={isWorking}
            aria-describedby={`${id}-title`}
          >
            {t(isWorking ? 'server.working' : 'real.settle')}
          </button>
        </div>
      </form>
      {asked !== null && (
        <ConfirmDialog
          title={t('real.settleAsk')}
          body={
            <>
              {isAbove ? (
                <p className="warning">
                  <CircleAlert size={20} aria-hidden="true" />
                  {t('real.settleAbove', { billed: money(asked), amount: money(amountMicroIdr) })}
                </p>
              ) : (
                <p>
                  {t('real.settleWhat', {
                    billed: money(asked),
                    left: money(subtractMicroIdr(amountMicroIdr, asked)),
                  })}
                </p>
              )}
              {asked === 0 && <p>{t('real.settleZero')}</p>}
            </>
          }
          cancel={t('reset.cancel')}
          confirm={t('real.settle')}
          onCancel={() => setAsked(null)}
          onConfirm={() => {
            setAsked(null);
            onSettle(asked);
          }}
        />
      )}
    </li>
  );
};

/** Real calls whose cost nobody knows. Only a person who reads the bill decides what they cost. */
export const RealHeld = ({
  administration,
  data,
  approvalId,
  onChanged,
}: {
  readonly administration: Pick<RealAdministration, 'settle'>;
  readonly data: Loaded<LiveHeldList['reservations']>;
  /** Undefined as long as the page does not know it. */
  readonly approvalId: Uuid | null | undefined;
  readonly onChanged: () => void;
}) => {
  const { t } = usePreferences();
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const [working, setWorking] = useState<Uuid | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const settle = async (item: Held, billed: MicroIdr): Promise<void> => {
    if (working) return;
    setWorking(item.id);
    setOutcome(null);
    try {
      data.show(await administration.settle(item.id, billed));
      setOutcome({ text: t('real.settleDone'), isFailure: false });
      // The form is gone with its button.
      title.current?.focus();
    } catch (error) {
      const failure = failureOf(error);
      setOutcome({
        text: failure === 'INVALID_INPUT' ? t('real.settleGone') : failureMessage(t, failure),
        isFailure: true,
      });
    } finally {
      setWorking(null);
      onChanged();
    }
  };

  return (
    <section className="panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} ref={title} tabIndex={-1}>
        {t('real.heldTitle')}
      </h2>
      <p>{t('real.heldIntro')}</p>
      <Freshness data={data} />
      <OutcomeNote outcome={outcome} />
      {data.value &&
        (data.value.length === 0 ? (
          <p>{t('real.heldNone')}</p>
        ) : (
          <ul className="notes">
            {data.value.map((item) => (
              <HeldItem
                key={item.id}
                item={item}
                currentApprovalId={approvalId}
                isWorking={working === item.id}
                onSettle={(billed) => void settle(item, billed)}
              />
            ))}
          </ul>
        ))}
    </section>
  );
};
