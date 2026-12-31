import { Square } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { usePreferences } from './preferences.tsx';

/**
 * A real question that is being answered, with the only button that stops it. The button never takes
 * the place or the focus of another one, so a second Enter after the confirmation, or a key that is
 * held down, does nothing (QA-P7-08-02).
 */
export const RealRunning = ({
  isNew,
  onStop,
}: {
  /** The person has just sent it here. Otherwise the page found it, and the focus stays. */
  readonly isNew: boolean;
  readonly onStop: () => void;
}) => {
  const { t } = usePreferences();
  const panel = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const takesFocus = useRef(isNew);
  // After the dialog has closed and given the focus back. The next step from here is the button.
  useLayoutEffect(() => {
    if (takesFocus.current) status.current?.focus();
  }, []);
  // It goes away with the answer, so the focus moves to the title of the view.
  useLayoutEffect(() => {
    const own = panel.current;
    return () => {
      if (own?.contains(document.activeElement)) {
        document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
      }
    };
  }, []);
  return (
    <div ref={panel} className="panel">
      <p ref={status} tabIndex={-1}>
        <strong>{t('real.running')}</strong>
      </p>
      <p>{t('real.stopNote')}</p>
      <div className="button-row">
        <button
          type="button"
          className="button button-secondary"
          onClick={({ detail }) => {
            // The second half of a double click or double tap, whose first half was somewhere else.
            if (detail <= 1) onStop();
          }}
        >
          <Square size={16} aria-hidden="true" />
          {t('real.stop')}
        </button>
      </div>
    </div>
  );
};
