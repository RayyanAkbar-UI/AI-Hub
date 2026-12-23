import { Square } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { usePreferences } from './preferences.tsx';

/** Stops the running task from a view that has no composer. */
export const StopBar = ({ onStop }: { readonly onStop: () => void }) => {
  const { t } = usePreferences();
  const button = useRef<HTMLButtonElement>(null);
  // The button goes away with the task, so the focus moves to the title of the view.
  useLayoutEffect(() => {
    const own = button.current;
    return () => {
      if (own && document.activeElement === own) {
        document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
      }
    };
  }, []);
  return (
    <div className="stop-bar">
      <button ref={button} type="button" className="button button-secondary" onClick={onStop}>
        <Square size={16} aria-hidden="true" />
        {t('run.stop')}
      </button>
    </div>
  );
};
