import type { LocalState } from '@ai-hub/contracts';
import { formatTimestamp } from '@ai-hub/i18n';
import { useState } from 'react';
import type { StoredSpace } from './extension.ts';
import { formatSize, memoryConsentOf } from './memory.ts';
import { ConfirmDialog, Modal } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import type { Workspace } from './use-workspace.ts';

/** Asks for the consent that the first note or upload needs. */
export const ConsentDialog = ({
  canStoreFiles,
  onAllow,
  onDecline,
}: {
  readonly canStoreFiles: boolean;
  readonly onAllow: () => void;
  readonly onDecline: () => void;
}) => {
  const { t } = usePreferences();
  return (
    <Modal
      title={t('consent.memoryTitle')}
      onDismiss={onDecline}
      actions={
        <>
          <button type="button" className="button button-secondary" onClick={onDecline}>
            {t('consent.memoryDecline')}
          </button>
          <button type="button" className="button" onClick={onAllow}>
            {t('consent.memoryAllow')}
          </button>
        </>
      }
    >
      {canStoreFiles ? (
        <>
          <p>{t('memory.what')}</p>
          <p>{t('memory.use')}</p>
          <p>{t('memory.change')}</p>
          <p>{t('memory.answersStay')}</p>
        </>
      ) : (
        <>
          <p>{t('consent.memoryBody')}</p>
          <p>{t('consent.memoryChange')}</p>
        </>
      )}
    </Modal>
  );
};

/** Nothing until the service has told it. */
export const UsedSpace = ({ space }: { readonly space: StoredSpace | null }) => {
  const { t, locale } = usePreferences();
  if (!space) return null;
  return t('memory.space', {
    used: formatSize(locale, space.usedBytes),
    limit: formatSize(locale, space.limitBytes),
  });
};

/** The consent as it is now, and the way to withdraw it. */
export const MemoryConsent = ({
  state,
  workspace,
}: {
  readonly state: LocalState;
  readonly workspace: Workspace;
}) => {
  const { t, locale } = usePreferences();
  const { canStoreFiles } = workspace;
  const [withdrawing, setWithdrawing] = useState(false);
  const consent = memoryConsentOf(state, canStoreFiles);
  return (
    <>
      <p>
        {consent
          ? t('consent.memoryStatusOn', { time: formatTimestamp(locale, consent.grantedAt) })
          : t('consent.memoryStatusOff')}
      </p>
      {canStoreFiles && (
        <>
          <p>{t('memory.use')}</p>
          <p>
            <UsedSpace space={workspace.space} />
          </p>
        </>
      )}
      {consent && (
        <div className="button-row">
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setWithdrawing(true)}
          >
            {t('consent.withdraw')}
          </button>
        </div>
      )}
      {withdrawing && consent && (
        <ConfirmDialog
          title={t('consent.withdrawTitle')}
          body={
            canStoreFiles ? (
              <>
                <p>
                  {t('memory.withdrawBody', {
                    notes: state.notes.length,
                    files: state.files.length,
                  })}
                </p>
                <p>{t('memory.answersStay')}</p>
                <p>{t('created.stay')}</p>
              </>
            ) : (
              t('consent.withdrawBody')
            )
          }
          cancel={t('reset.cancel')}
          confirm={t('consent.withdrawConfirm')}
          onCancel={() => setWithdrawing(false)}
          onConfirm={() => {
            setWithdrawing(false);
            void workspace.withdrawConsent(locale, state.memoryRevision);
          }}
        />
      )}
    </>
  );
};
