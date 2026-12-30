import { SquarePen, Square } from 'lucide-react';
import { usePreferences } from './preferences.tsx';
import { newTaskHref } from './route.ts';

/** Stands below a stored real question, where every other conversation has a form. */
export const RealEnd = ({
  running,
  onStop,
}: {
  readonly running: boolean;
  readonly onStop: () => void;
}) => {
  const { t } = usePreferences();
  return (
    <div className="panel">
      <p>{t(running ? 'real.stopNote' : 'real.oneQuestion')}</p>
      <div className="button-row">
        {running ? (
          <button type="button" className="button button-secondary" onClick={onStop}>
            <Square size={16} aria-hidden="true" />
            {t('real.stop')}
          </button>
        ) : (
          <a className="button button-secondary" href={newTaskHref()}>
            <SquarePen size={16} aria-hidden="true" />
            {t('nav.newTask')}
          </a>
        )}
      </div>
    </div>
  );
};
