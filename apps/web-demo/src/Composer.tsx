import type { Artifact, Draft, ModelDescriptor, OutputFormat, TaskType } from '@ai-hub/contracts';
import { MAX_PROMPT_CHARS } from '@ai-hub/contracts';
import { ERROR_MESSAGE_KEYS } from '@ai-hub/i18n';
import { CircleOff, Play, Square } from 'lucide-react';
import { useId, type KeyboardEvent, type Ref } from 'react';
import { formatText } from './demo-text.ts';
import { usePreferences } from './preferences.tsx';
import { formatsOf, simulatedAmount } from './task-request.ts';
import type { ShownEstimate } from './use-estimate.ts';
import type { DraftChange } from './use-workspace.ts';

const ModelSelect = ({
  label,
  models,
  value,
  disabled,
  describedBy,
  onChange,
}: {
  readonly label: string;
  readonly models: readonly ModelDescriptor[];
  readonly value: string | undefined;
  readonly disabled: boolean;
  readonly describedBy?: string | undefined;
  readonly onChange: (id: string) => void;
}) => {
  const { t } = usePreferences();
  return (
    <label className="field">
      {label}
      <select
        value={value}
        disabled={disabled}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)}
      >
        {/* Stored by another version. It stays the choice until the person makes a new one. */}
        {value !== undefined && models.length > 0 && !models.some(({ id }) => id === value) && (
          <option value={value} disabled>
            {t('composer.modelUnavailable', { name: value, reason: t('model.unlisted') })}
          </option>
        )}
        {models.map((model) => (
          <option key={model.id} value={model.id} disabled={!model.enabled}>
            {model.unavailableReason === null
              ? model.displayName
              : t('composer.modelUnavailable', {
                  name: model.displayName,
                  reason: t(`model.${model.unavailableReason}`),
                })}
          </option>
        ))}
      </select>
    </label>
  );
};

export const EstimateLine = ({ shown }: { readonly shown: ShownEstimate | null }) => {
  const { t } = usePreferences();
  if (!shown) return <p className="estimate">{t('billing.estimateLoading')}</p>;
  if (!shown.estimate) {
    return (
      <p className="estimate">
        {shown.error ? t(ERROR_MESSAGE_KEYS[shown.error]) : t('billing.estimateLoading')}
      </p>
    );
  }
  return (
    <p className="estimate">
      {t('billing.estimate', { credits: simulatedAmount(shown.estimate.worstCaseCharge) })}
      {shown.estimate.warnings.includes('low_balance') && <> · {t('billing.lowBalance')}</>}
    </p>
  );
};

/** Only useful if a task has several parts. */
const EstimateDetails = ({
  shown,
  models,
}: {
  readonly shown: ShownEstimate | null;
  readonly models: readonly ModelDescriptor[];
}) => {
  const { t } = usePreferences();
  const breakdown = shown?.estimate?.breakdown ?? [];
  if (breakdown.length < 2) return null;
  const itemText = {
    model_input: t('billing.itemInput'),
    model_output: t('billing.itemOutput'),
    tool: t('billing.itemTool'),
    gateway: t('billing.itemOther'),
    tax: t('billing.itemOther'),
  };
  return (
    <details className="estimate-details">
      <summary>{t('billing.breakdown')}</summary>
      <ul>
        {breakdown.map(({ item, charge, modelId, stage }, index) => (
          <li key={index}>
            {t('billing.breakdownItem', {
              part: [
                stage && t(`council.${stage}`),
                modelId && (models.find(({ id }) => id === modelId)?.displayName ?? modelId),
                itemText[item],
              ]
                .filter(Boolean)
                .join(' · '),
              credits: simulatedAmount(charge),
            })}
          </li>
        ))}
      </ul>
    </details>
  );
};

/** Choices that are kept on the screen only. */
export interface Choices {
  readonly second: string | null;
  readonly critique: string | null;
  readonly synthesis: string | null;
  readonly format: OutputFormat | null;
  readonly attachmentId: string | null;
  readonly useNotes: boolean;
}

export const Composer = ({
  draft,
  taskType,
  models,
  modelId,
  isBlocked,
  choices,
  attachments,
  notesAvailable,
  running,
  unavailable,
  estimate,
  promptRef,
  onDraft,
  onChoices,
  onStart,
  onStop,
}: {
  readonly draft: Draft;
  readonly taskType: TaskType;
  readonly models: readonly ModelDescriptor[];
  /** Null if no model is available and none was chosen. */
  readonly modelId: string | null;
  /** The chosen model is not available, so nothing can start. */
  readonly isBlocked: boolean;
  readonly choices: Choices;
  readonly attachments: readonly Artifact[];
  readonly notesAvailable: boolean;
  readonly running: boolean;
  /** The service cannot run this kind of task yet. */
  readonly unavailable: boolean;
  readonly estimate: ShownEstimate | null;
  readonly promptRef: Ref<HTMLTextAreaElement>;
  readonly onDraft: (change: DraftChange) => void;
  readonly onChoices: (change: Partial<Choices>) => void;
  readonly onStart: () => void;
  readonly onStop: () => void;
}) => {
  const { t } = usePreferences();
  const id = useId();
  const formats = formatsOf(taskType);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!running && !unavailable && !isBlocked) onStart();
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
        ref={promptRef}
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
        <ModelSelect
          label={t('composer.model')}
          models={models}
          value={modelId ?? undefined}
          disabled={running}
          describedBy={isBlocked ? `${id}-blocked` : undefined}
          onChange={(chosen) => onDraft({ modelId: chosen })}
        />
        {taskType === 'compare' && (
          <ModelSelect
            label={t('composer.secondModel')}
            models={models.filter(({ id: other }) => other !== modelId)}
            value={choices.second ?? undefined}
            disabled={running}
            onChange={(second) => onChoices({ second })}
          />
        )}
        {taskType === 'council' && (
          <>
            <ModelSelect
              label={t('composer.critiqueModel')}
              models={models}
              value={choices.critique ?? undefined}
              disabled={running}
              onChange={(critique) => onChoices({ critique })}
            />
            <ModelSelect
              label={t('composer.synthesisModel')}
              models={models}
              value={choices.synthesis ?? undefined}
              disabled={running}
              onChange={(synthesis) => onChoices({ synthesis })}
            />
          </>
        )}
        {formats.length > 0 && (
          <label className="field">
            {t('composer.format')}
            <select
              value={choices.format ?? formats[0]}
              disabled={running}
              onChange={(event) => onChoices({ format: event.target.value as OutputFormat })}
            >
              {formats.map((format) => (
                <option key={format} value={format}>
                  {formatText(t, format)}
                </option>
              ))}
            </select>
          </label>
        )}
        {attachments.length > 0 && (
          <label className="field">
            {t('composer.attachment')}
            <select
              value={choices.attachmentId ?? ''}
              disabled={running}
              onChange={(event) => onChoices({ attachmentId: event.target.value || null })}
            >
              <option value="">{t('composer.noAttachment')}</option>
              {attachments.map((file) => (
                <option key={file.id} value={file.id}>
                  {file.displayName}
                </option>
              ))}
            </select>
          </label>
        )}
        {notesAvailable && (
          <label className="checkbox">
            <input
              type="checkbox"
              checked={choices.useNotes}
              disabled={running}
              onChange={(event) => onChoices({ useNotes: event.target.checked })}
            />
            {t('composer.useNotes')}
          </label>
        )}
      </div>
      {isBlocked && (
        <p id={`${id}-blocked`} className="warning">
          <CircleOff size={20} aria-hidden="true" />
          {t('composer.modelBlocked')}
        </p>
      )}
      <EstimateDetails shown={isBlocked ? null : estimate} models={models} />
      <div className="composer-actions">
        {!isBlocked && <EstimateLine shown={estimate} />}
        {/* One button in one place, so keyboard focus survives the change. */}
        <button
          type="submit"
          className={running ? 'button button-secondary' : 'button'}
          disabled={!running && (unavailable || isBlocked)}
        >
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
