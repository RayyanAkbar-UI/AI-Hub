import { formatTimestamp } from '@ai-hub/i18n';
import { CircleAlert, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Modal } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';

/** The data of an account that is still in this browser although the account is or may be gone. */
export interface Leftover {
  readonly epoch: string;
  /** When the person asked for it, or since when the server deletes it by itself. */
  readonly at: string;
  /** False if the account may still exist on the server. */
  readonly isConfirmed: boolean;
  /** Nobody asked for it here. The access ended so long ago that the server should have done it. */
  readonly isExpired?: true;
}

const LeftoverPanel = ({
  leftover: { epoch, at, isConfirmed, isExpired },
  onDelete,
}: {
  readonly leftover: Leftover;
  readonly onDelete: (epoch: string) => Promise<void>;
}) => {
  const { t, locale } = usePreferences();
  const [state, setState] = useState<'idle' | 'asking' | 'working' | 'failed'>('idle');
  const time = formatTimestamp(locale, at);

  const work = async (): Promise<void> => {
    setState('working');
    try {
      await onDelete(epoch);
      setState('idle');
    } catch {
      setState('failed');
    }
  };

  return (
    <div className="panel">
      <p className="warning">
        <TriangleAlert size={20} aria-hidden="true" />
        {t(
          isConfirmed
            ? 'server.localLeft'
            : isExpired
              ? 'server.localPast'
              : 'server.localUnconfirmed',
          { time },
        )}
      </p>
      {!isConfirmed && <p>{t('server.localUnconfirmedHelp')}</p>}
      <div role="alert" className="form-failure">
        {state === 'failed' && (
          <p className="field-error">
            <CircleAlert size={16} aria-hidden="true" />
            {t('server.localFailed')}
          </p>
        )}
      </div>
      <div className="button-row">
        <button
          type="button"
          className="button button-danger"
          aria-disabled={state === 'working'}
          onClick={() => {
            if (state === 'working') return;
            // The only copy, and perhaps of an account that still exists.
            if (isConfirmed) void work();
            else setState('asking');
          }}
        >
          <Trash2 size={16} aria-hidden="true" />
          {t(state === 'working' ? 'server.working' : 'server.localRetry')}
        </button>
      </div>
      {state === 'asking' && (
        <Modal
          title={t('server.localAsk')}
          onDismiss={() => setState('idle')}
          actions={
            <>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setState('idle')}
              >
                {t('reset.cancel')}
              </button>
              <button type="button" className="button button-danger" onClick={() => void work()}>
                {t('server.localRetry')}
              </button>
            </>
          }
        >
          <p>{t('server.localWhat')}</p>
        </Modal>
      )}
    </div>
  );
};

export const Leftovers = ({
  pending,
  onDelete,
}: {
  readonly pending: readonly Leftover[];
  readonly onDelete: (epoch: string) => Promise<void>;
}) =>
  pending.map((leftover) => (
    <LeftoverPanel key={leftover.epoch} leftover={leftover} onDelete={onDelete} />
  ));
