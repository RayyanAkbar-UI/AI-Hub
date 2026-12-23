import { formatTimestamp } from '@ai-hub/i18n';
import { actionText } from './demo-text.ts';
import { Modal } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import type { PendingApproval } from './run-view.ts';
import { simulatedAmount } from './task-request.ts';

/** Escape denies. Only the approve button approves. */
export const ApprovalDialog = ({
  approval,
  onDecide,
  onStop,
}: {
  readonly approval: PendingApproval;
  readonly onDecide: (decision: 'approve' | 'deny') => void;
  readonly onStop: () => void;
}) => {
  const { t, locale } = usePreferences();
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
          <button type="button" className="button" onClick={() => onDecide('approve')}>
            {t('approval.approve')}
          </button>
        </>
      }
    >
      <p>
        <span className="badge">{t('history.simulatedBadge')}</span>
      </p>
      <p>{t('approval.intro')}</p>
      <dl className="facts">
        <dt>{t('approval.action')}</dt>
        <dd>{actionText(t, approval.action, approval.actionCode)}</dd>
        {approval.destination && (
          <>
            <dt>{t('approval.destination')}</dt>
            <dd className="mono">{approval.destination}</dd>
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
      <p>{t('approval.expiresNote')}</p>
    </Modal>
  );
};
