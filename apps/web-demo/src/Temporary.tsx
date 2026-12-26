import { Hourglass } from 'lucide-react';
import { useState } from 'react';
import { ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import type { TemporaryWorkspace } from './use-workspace.ts';

const isInUse = ({ chat, draft }: TemporaryWorkspace): boolean =>
  chat !== null || draft.text.trim() !== '';

/** What becomes of a temporary chat, said before the first question. */
export const TemporaryNotes = ({
  temporary,
  isServer,
}: {
  readonly temporary: TemporaryWorkspace;
  /** The service of this page is a server, which has to store the answer for a moment. */
  readonly isServer: boolean;
}) => {
  const { t } = usePreferences();
  const [ending, setEnding] = useState(false);
  return (
    <>
      <section className="panel" aria-label={t('temporary.title')}>
        <p>{t('temporary.endsDemo')}</p>
        {isServer && <p>{t('temporary.server')}</p>}
        <p>
          {t('temporary.without')} {t('temporary.cost')}
        </p>
        {isInUse(temporary) && (
          <div className="button-row">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setEnding(true)}
            >
              {t('temporary.end')}
            </button>
          </div>
        )}
      </section>
      {ending && isInUse(temporary) && (
        <ConfirmDialog
          title={t('temporary.endTitle')}
          body={t('temporary.endBody')}
          cancel={t('temporary.keep')}
          confirm={t('temporary.endConfirm')}
          onCancel={() => setEnding(false)}
          onConfirm={() => {
            setEnding(false);
            void temporary.end();
            // The button is gone, and the chat begins again from its title.
            setTimeout(() => document.querySelector<HTMLElement>('main h1')?.focus());
          }}
        />
      )}
    </>
  );
};

/** On every other view, so that nobody forgets it. */
export const TemporaryBanner = ({ temporary }: { readonly temporary: TemporaryWorkspace }) => {
  const { t } = usePreferences();
  if (!isInUse(temporary)) return null;
  return (
    <p className="mode-notice">
      <Hourglass size={20} aria-hidden="true" />
      <span>
        {t('temporary.open')} <a href="#temporary">{t('temporary.back')}</a>
      </span>
    </p>
  );
};
