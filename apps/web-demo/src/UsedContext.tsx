import type { LocalState, UsedContext as Used } from '@ai-hub/contracts';
import { usePreferences } from './preferences.tsx';

const MAX_NOTE_START = 80;

/**
 * What a task was given from the project. The answer names only IDs, so a name is shown for as
 * long as its source exists and never comes back after that.
 */
export const UsedContext = ({
  items,
  state,
}: {
  readonly items: readonly Used[];
  readonly state: Pick<LocalState, 'notes' | 'files'>;
}) => {
  const { t } = usePreferences();
  const nameOf = ({ source, sourceId }: Used): string => {
    if (source === 'note') {
      const note = state.notes.find(({ id }) => id === sourceId);
      if (!note) return t('context.noteGone');
      const text = note.text.replaceAll(/\s+/g, ' ');
      const start = text.slice(0, MAX_NOTE_START);
      return t('context.note', { text: start === text ? text : `${start}…` });
    }
    const file = state.files.find(({ id }) => id === sourceId);
    return file ? t('context.file', { name: file.displayName }) : t('context.fileGone');
  };
  if (items.length === 0) return <p className="helper">{t('context.none')}</p>;
  return (
    <div className="sources">
      <p className="sources-title">{t('context.title')}</p>
      <ul className="used-context">
        {items.map((item) => (
          <li key={item.sourceId}>
            {nameOf(item)}
            {item.isPartial && <span className="helper"> ({t('context.partial')})</span>}
          </li>
        ))}
      </ul>
    </div>
  );
};
