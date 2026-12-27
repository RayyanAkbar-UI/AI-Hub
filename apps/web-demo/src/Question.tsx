import { MAX_PROMPT_CHARS, type Uuid } from '@ai-hub/contracts';
import { ChevronLeft, ChevronRight, Pencil, Play } from 'lucide-react';
import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { Turn } from './branches.ts';
import { usePreferences } from './preferences.tsx';

/** True if the focused element has just left the page. Otherwise the focus is wanted elsewhere. */
const isFocusLost = (): boolean => document.activeElement === document.body;

export const QuestionEditor = ({
  text,
  canSend,
  estimate,
  onChange,
  onSend,
  onCancel,
}: {
  readonly text: string;
  readonly canSend: boolean;
  readonly estimate: ReactNode;
  readonly onChange: (text: string) => void;
  readonly onSend: () => void;
  readonly onCancel: () => void;
}) => {
  const { t } = usePreferences();
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  // The button that opened the editor is gone. A person who only switches versions stays there.
  useLayoutEffect(() => {
    if (isFocusLost()) field.current?.focus();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSend) onSend();
  };

  return (
    <form
      className="question-editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) onSend();
      }}
    >
      <label htmlFor={`${id}-text`}>{t('question.editLabel')}</label>
      <textarea
        ref={field}
        id={`${id}-text`}
        rows={3}
        maxLength={MAX_PROMPT_CHARS}
        aria-describedby={`${id}-hint`}
        value={text}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <p id={`${id}-hint`} className="helper">
        {t('question.editHint')}
      </p>
      {estimate}
      <div className="button-row">
        <button type="submit" className="button" disabled={!canSend}>
          <Play size={16} aria-hidden="true" />
          {t('question.send')}
        </button>
        <button type="button" className="button button-secondary" onClick={onCancel}>
          {t('reset.cancel')}
        </button>
      </div>
    </form>
  );
};

/** Always in the same place of the page, whichever version is shown. */
export const QuestionActions = ({
  turn: { questionId, versions },
  isEditing,
  onEdit,
  onVersion,
}: {
  readonly turn: Turn;
  readonly isEditing: boolean;
  /** Absent if no new version can be asked. */
  readonly onEdit: (() => void) | undefined;
  readonly onVersion: (questionId: Uuid) => void;
}) => {
  const { t } = usePreferences();
  const edit = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(isEditing);
  useLayoutEffect(() => {
    if (wasEditing.current && !isEditing && isFocusLost()) edit.current?.focus();
    wasEditing.current = isEditing;
  }, [isEditing]);

  const index = versions.indexOf(questionId);
  const step = (offset: number, label: string, icon: ReactNode) => {
    const target = versions[index + offset];
    return (
      <button
        type="button"
        className="button button-secondary button-icon"
        aria-label={label}
        title={label}
        // Not `disabled`, which would take the focus away at the first and last version.
        aria-disabled={target === undefined}
        onClick={() => target !== undefined && onVersion(target)}
      >
        {icon}
      </button>
    );
  };

  if (isEditing && versions.length < 2) return null;
  return (
    <div className="question-actions">
      {versions.length > 1 && (
        <div className="question-versions" role="group" aria-label={t('question.versions')}>
          {step(-1, t('question.previous'), <ChevronLeft size={16} aria-hidden="true" />)}
          <span className="helper" aria-live="polite">
            {t('question.version', { current: index + 1, total: versions.length })}
          </span>
          {step(1, t('question.next'), <ChevronRight size={16} aria-hidden="true" />)}
        </div>
      )}
      {!isEditing && onEdit && (
        <button ref={edit} type="button" className="button button-secondary" onClick={onEdit}>
          <Pencil size={16} aria-hidden="true" />
          {t('question.edit')}
        </button>
      )}
    </div>
  );
};
