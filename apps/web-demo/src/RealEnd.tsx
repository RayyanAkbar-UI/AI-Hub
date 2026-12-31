import { SquarePen } from 'lucide-react';
import { usePreferences } from './preferences.tsx';
import { newTaskHref } from './route.ts';

/** Stands below an answered real question, where every other conversation has a form. */
export const RealEnd = () => {
  const { t } = usePreferences();
  return (
    <div className="panel">
      <p>{t('real.oneQuestion')}</p>
      <div className="button-row">
        <a className="button button-secondary" href={newTaskHref()}>
          <SquarePen size={16} aria-hidden="true" />
          {t('nav.newTask')}
        </a>
      </div>
    </div>
  );
};
