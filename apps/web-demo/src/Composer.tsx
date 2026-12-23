import type { Draft, ModelDescriptor } from '@ai-hub/contracts';
import { MAX_PROMPT_CHARS } from '@ai-hub/contracts';
import { Play, Square } from 'lucide-react';
import { useEffect, useId, type KeyboardEvent } from 'react';
import { usePreferences } from './preferences.tsx';
import type { DraftChange } from './use-workspace.ts';

export const Composer = ({
  draft,
  models,
  running,
  estimatedCredits,
  onDraft,
  onStart,
  onStop,
}: {
  readonly draft: Draft;
  readonly models: readonly ModelDescriptor[];
  readonly running: boolean;
  readonly estimatedCredits: number;
  readonly onDraft: (change: DraftChange) => void;
  readonly onStart: () => void;
  readonly onStop: () => void;
}) => {
  const { t } = usePreferences();
  const id = useId();

  useEffect(() => {
    if (!running) return;
    const stopOnEscape = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') onStop();
    };
    document.addEventListener('keydown', stopOnEscape);
    return () => document.removeEventListener('keydown', stopOnEscape);
  }, [running, onStop]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!running) onStart();
  };

  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        if (running) onStop();
        else onStart();
      }}
    >
      <label htmlFor={`${id}-prompt`}>{t('composer.promptLabel')}</label>
      <textarea
        id={`${id}-prompt`}
        rows={3}
        maxLength={MAX_PROMPT_CHARS}
        placeholder={t('composer.placeholder')}
        aria-describedby={`${id}-hint`}
        value={draft.text}
        onChange={(event) => onDraft({ text: event.target.value })}
        onKeyDown={onKeyDown}
      />
      <div className="composer-controls">
        <label className="model-picker">
          {t('composer.model')}
          <select
            value={draft.modelId ?? models[0]?.id}
            disabled={running}
            onChange={(event) => onDraft({ modelId: event.target.value })}
          >
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.displayName}
              </option>
            ))}
          </select>
        </label>
        <span className="estimate">{t('billing.estimate', { credits: estimatedCredits })}</span>
        {/* One button in one place, so keyboard focus survives the change. */}
        <button type="submit" className={running ? 'button button-secondary' : 'button'}>
          {running ? (
            <Square size={16} aria-hidden="true" />
          ) : (
            <Play size={16} aria-hidden="true" />
          )}
          {running ? t('run.stop') : t('run.start')}
        </button>
      </div>
      <p id={`${id}-hint`} className="helper">
        {t('composer.hint')}
      </p>
    </form>
  );
};
