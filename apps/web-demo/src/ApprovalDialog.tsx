import { formatTimestamp } from '@ai-hub/i18n';
import { useId } from 'react';
import { actionText } from './demo-text.ts';
import { Modal } from './Modal.tsx';
import { plainText } from './plain-text.ts';
import { usePreferences } from './preferences.tsx';
import type { PendingApproval } from './run-view.ts';
import { simulatedAmount } from './task-request.ts';

/** Escape denies. Only the approve button approves. */
export const ApprovalDialog = ({
  approval,
  onDecide,
  onStop,
  onStopAll,
}: {
  readonly approval: PendingApproval;
  readonly onDecide: (decision: 'approve' | 'deny') => void;
  readonly onStop: () => void;
  /** Only if something else runs as well, because the bar behind the dialog cannot be reached. */
  readonly onStopAll?: (() => void) | undefined;
}) => {
  const { t, locale } = usePreferences();
  const id = useId();
  return (
    <Modal
      title={t('approval.title')}
      onDismiss={() => onDecide('deny')}
      actions={
        <>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => onDecide('deny')}
          >
            {t('approval.deny')}
          </button>
          <button type="button" className="button button-secondary" onClick={onStop}>
            {t('approval.stopTask')}
          </button>
          {onStopAll && (
            <button type="button" className="button button-secondary" onClick={onStopAll}>
              {t('run.stopAll')}
            </button>
          )}
          <button type="button" className="button" onClick={() => onDecide('approve')}>
            {t('approval.approve')}
          </button>
        </>
      }
    >
      <p>
        <span className="badge">{t('history.simulatedBadge')}</span>
      </p>
      <p>{t(approval.fields ? 'browser.approvalIntro' : 'approval.intro')}</p>
      <dl className="facts">
        <dt>{t('approval.action')}</dt>
        <dd>{plainText(actionText(t, approval.action, approval.actionCode))}</dd>
        {approval.destination && (
          <>
            <dt>{t('approval.destination')}</dt>
            <dd className="mono">{plainText(approval.destination)}</dd>
          </>
        )}
        {approval.worstCaseCharge && (
          <>
            <dt>{t('approval.cost')}</dt>
            <dd>
              {t('approval.costValue', { credits: simulatedAmount(approval.worstCaseCharge) })}
            </dd>
          </>
        )}
        <dt>{t('approval.expires')}</dt>
        <dd>{formatTimestamp(locale, approval.expiresAt)}</dd>
      </dl>
      {approval.fields && (
        <section className="sent-values" aria-labelledby={`${id}-fields`}>
          <h3 id={`${id}-fields`}>{t('approval.fields')}</h3>
          <dl>
            {approval.fields.map(({ label, value }, index) => (
              <div key={index}>
                <dt>{plainText(label)}</dt>
                <dd className={value === '' ? 'helper' : undefined}>
                  {value === '' ? t('approval.emptyValue') : plainText(value)}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <p>{t('approval.expiresNote')}</p>
    </Modal>
  );
};
