import type { HeldReservation } from '@ai-hub/contracts';
import { formatTimestamp } from '@ai-hub/i18n';
import { useId, useRef, useState } from 'react';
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

const HeldItem = ({
  item: { credits, heldSince },
  isWorking,
  onSettle,
}: {
  readonly item: HeldReservation;
  readonly isWorking: boolean;
  readonly onSettle: (used: number) => void;
}) => {
  const { t, locale } = usePreferences();
  const id = useId();
  const [text, setText] = useState('');
  const [isInvalid, setIsInvalid] = useState(false);
  const [asked, setAsked] = useState<number | null>(null);
  const amount = (value: number): string => t('server.creditsAmount', { credits: value });
  return (
    <li>
      <form
        className="held-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (isWorking) return;
          const used = wholeNumber(text, 0, credits);
          setIsInvalid(used === null);
          if (used === null) document.getElementById(`${id}-used`)?.focus();
          else setAsked(used);
        }}
      >
        <p id={`${id}-title`}>
          <strong>
            {t('admin.heldItem', {
              credits: amount(credits),
              time: formatTimestamp(locale, heldSince),
            })}
          </strong>
        </p>
        <NumberField
          id={`${id}-used`}
          label={t('admin.heldUsed')}
          value={text}
          min={0}
          max={credits}
          isInvalid={isInvalid}
          onChange={(value) => {
            setIsInvalid(false);
            setText(value);
          }}
        />
        <div className="button-row">
          <button
            type="submit"
            className="button button-secondary"
            aria-disabled={isWorking}
            aria-describedby={`${id}-title`}
          >
            {t(isWorking ? 'server.working' : 'admin.settle')}
          </button>
        </div>
      </form>
      {asked !== null && (
        <ConfirmDialog
          title={t('admin.settleAsk')}
          body={t('admin.settleWhat', { used: amount(asked), left: amount(credits - asked) })}
          cancel={t('reset.cancel')}
          confirm={t('admin.settle')}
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

/** Credits of tasks whose usage nobody knows. Only a person decides what they have used. */
export const AdminHeld = ({
  administration,
  data,
  onChanged,
}: {
  readonly administration: Administration;
  readonly data: Loaded<readonly HeldReservation[]>;
  readonly onChanged: () => void;
}) => {
  const { t } = usePreferences();
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const settle = async (item: HeldReservation, used: number): Promise<void> => {
    if (working) return;
    setWorking(item.id);
    setOutcome(null);
    try {
      data.show(await administration.settle(item.id, used));
      setOutcome({ text: t('admin.settleDone'), isFailure: false });
      // The form is gone with its button.
      title.current?.focus();
    } catch (error) {
      const failure = failureOf(error);
      setOutcome({
        text: failure === 'INVALID_INPUT' ? t('admin.settleGone') : failureMessage(t, failure),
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
        {t('admin.heldTitle')}
      </h2>
      <p>{t('admin.heldIntro')}</p>
      <Freshness data={data} />
      <OutcomeNote outcome={outcome} />
      {data.value &&
        (data.value.length === 0 ? (
          <p>{t('admin.heldNone')}</p>
        ) : (
          <ul className="notes">
            {data.value.map((item) => (
              <HeldItem
                key={item.id}
                item={item}
                isWorking={working === item.id}
                onSettle={(used) => void settle(item, used)}
              />
            ))}
          </ul>
        ))}
    </section>
  );
};
