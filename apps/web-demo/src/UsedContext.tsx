import type { LocalState, UsedContext as Used } from '@ai-hub/contracts';
import { useFiles } from './files.ts';
import { usePreferences } from './preferences.tsx';

const MAX_NOTE_START = 80;

/**
 * What a task was given from the project, and the custom instructions. The answer names only IDs, so a name is shown for as
 * long as its source exists and never comes back after that.
 */
export const UsedContext = ({
  items,
  state,
}: {
  readonly items: readonly Used[];
  readonly state: Pick<LocalState, 'notes' | 'files' | 'instructions'>;
}) => {
  const { t } = usePreferences();
  const { isGone } = useFiles();
  const nameOf = ({ source, sourceId }: Used): string => {
    if (source === 'note') {
      const note = state.notes.find(({ id }) => id === sourceId);
      if (!note) return t(isGone(sourceId) ? 'context.noteGone' : 'context.unconfirmed');
      const text = note.text.replaceAll(/\s+/g, ' ');
      const start = text.slice(0, MAX_NOTE_START);
      return t('context.note', { text: start === text ? text : `${start}…` });
    }
    if (source === 'instruction') {
      const instruction = state.instructions.find(({ id }) => id === sourceId);
      if (instruction) return t('context.instruction', { name: instruction.title });
      return t(isGone(sourceId) ? 'context.instructionGone' : 'context.unconfirmed');
    }
    const file = state.files.find(({ id }) => id === sourceId);
    if (file) return t('context.file', { name: file.displayName });
    return t(isGone(sourceId) ? 'context.fileGone' : 'context.unconfirmed');
  };
  const hasInstruction = items.some(({ source }) => source === 'instruction');
  if (items.length === 0) return <p className="helper">{t('context.none')}</p>;
  return (
    <div className="sources">
      <p className="sources-title">{t(hasInstruction ? 'context.usedTitle' : 'context.title')}</p>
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
