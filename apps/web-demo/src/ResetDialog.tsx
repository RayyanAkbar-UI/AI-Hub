import { Trash2 } from 'lucide-react';
import { useRef } from 'react';
import { usePreferences } from './preferences.tsx';

export const ResetDialog = ({
  disabled,
  onConfirm,
}: {
  readonly disabled: boolean;
  readonly onConfirm: () => void;
}) => {
  const { t } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        className="button button-secondary"
        disabled={disabled}
        onClick={() => dialog.current?.showModal()}
      >
        <Trash2 size={16} aria-hidden="true" />
        {t('reset.action')}
      </button>
      {/* The native modal dialog traps focus, closes on Escape and restores focus. */}
      <dialog ref={dialog} aria-labelledby="reset-title" aria-describedby="reset-body">
        <h2 id="reset-title">{t('reset.title')}</h2>
        <p id="reset-body">{t('reset.body')}</p>
        <div className="dialog-actions">
          <button
            type="button"
            className="button button-secondary"
            onClick={() => dialog.current?.close()}
          >
            {t('reset.cancel')}
          </button>
          <button
            type="button"
            className="button button-danger"
            onClick={() => {
              dialog.current?.close();
              onConfirm();
            }}
          >
            {t('reset.confirm')}
          </button>
        </div>
      </dialog>
    </>
  );
};
