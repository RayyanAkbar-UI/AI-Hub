import type {
  Artifact,
  Draft,
  Instruction,
  MediaOptions,
  ModelDescriptor,
  OutputFormat,
  StoredFile,
  TaskType,
  Uuid,
} from '@ai-hub/contracts';
import { MAX_CONTEXT_ITEMS, MAX_PROMPT_CHARS } from '@ai-hub/contracts';
import type { Translate } from '@ai-hub/i18n';
import { CircleAlert, CircleOff, Play, Square } from 'lucide-react';
import { useId, type KeyboardEvent, type Ref } from 'react';
import { formatText } from './demo-text.ts';
import { Dictation } from './Dictation.tsx';
import { mediaNote, mediaText, NO_MEDIA_CHOICE, type MediaChoice } from './media-choice.ts';
import { MediaFields } from './Media.tsx';
import { failureMessage } from './reason-text.ts';
import { usePreferences } from './preferences.tsx';
import { ModelChoiceControl, SuggestionBox, type ModelChoice } from './Suggestion.tsx';
import { formatsOf, simulatedAmount } from './task-request.ts';
import type { ShownEstimate } from './use-estimate.ts';
import type { ShownSuggestion } from './use-suggestion.ts';
import type { DraftChange } from './use-workspace.ts';

/** The name of a model with its tier and price, as far as the list says them. */
const modelText = (t: Translate, { displayName, tier, answerCharge }: ModelDescriptor): string =>
  [
    displayName,
    tier && t(`tier.${tier}`),
    answerCharge && t('billing.balance', { credits: simulatedAmount(answerCharge) }),
  ]
    .filter(Boolean)
    .join(' · ');

export const ModelSelect = ({
  label,
  models,
  value,
  disabled,
  describedBy,
  none,
  onChange,
}: {
  readonly label: string;
  readonly models: readonly ModelDescriptor[];
  readonly value: string | undefined;
  readonly disabled: boolean;
  readonly describedBy?: string | undefined;
  /** Offered first, for a model that the task can do without. Its value is empty. */
  readonly none?: string;
  readonly onChange: (id: string) => void;
}) => {
  const { t } = usePreferences();
  const id = useId();
  return (
    <div className="field">
      {/* Not around the list, whose names would then belong to the label. */}
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)}
      >
        {none !== undefined && <option value="">{none}</option>}
        {/* Stored by another version. It stays the choice until the person makes a new one. */}
        {value && models.length > 0 && !models.some(({ id }) => id === value) && (
          <option value={value} disabled>
            {t('composer.modelUnavailable', { name: value, reason: t('model.unlisted') })}
          </option>
        )}
        {models.map((model) => (
          <option key={model.id} value={model.id} disabled={!model.enabled}>
            {model.unavailableReason === null
              ? modelText(t, model)
              : t('composer.modelUnavailable', {
                  name: model.displayName,
                  reason: t(`model.${model.unavailableReason}`),
                })}
          </option>
        ))}
      </select>
    </div>
  );
};

const EstimateLine = ({ shown }: { readonly shown: ShownEstimate | null }) => {
  const { t } = usePreferences();
  if (!shown) return <p className="estimate">{t('billing.estimateLoading')}</p>;
  if (!shown.estimate) {
    return (
      <p className="estimate">
        {shown.error === 'suggestion_changed'
          ? t('suggestion.changed')
          : shown.error
            ? failureMessage(t, shown.error)
            : t('billing.estimateLoading')}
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

/** The cost, and the media that it belongs to. The estimate has one amount for all of them. */
export const CostLine = ({
  shown,
  made,
}: {
  readonly shown: ShownEstimate | null;
  readonly made?: string | undefined;
}) => (
  <div className="cost">
    {made && <p className="made">{made}</p>}
    <EstimateLine shown={shown} />
  </div>
);

/** Only useful if a task has several parts. */
const EstimateDetails = ({
  shown,
  models,
  tool,
}: {
  readonly shown: ShownEstimate | null;
  readonly models: readonly ModelDescriptor[];
  /** What the tool makes. */
  readonly tool?: string | undefined;
}) => {
  const { t } = usePreferences();
  const breakdown = shown?.estimate?.breakdown ?? [];
  if (breakdown.length < 2) return null;
  const itemText = {
    model_input: t('billing.itemInput'),
    model_output: t('billing.itemOutput'),
    tool: tool ?? t('billing.itemTool'),
    gateway: t('billing.itemOther'),
    tax: t('billing.itemOther'),
  };
  return (
    // Whoever asks several models sees at once what each of them costs.
    <details className="estimate-details" open={breakdown.some(({ modelId }) => modelId)}>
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
  /** Absent like in the next choices: nothing but the default. */
  readonly modelChoice?: ModelChoice;
  readonly reviewer?: string | null;
  readonly second: string | null;
  readonly third?: string | null;
  readonly critique: string | null;
  readonly synthesis: string | null;
  readonly format: OutputFormat | null;
  readonly attachmentId: string | null;
  /** Files of the project. */
  readonly fileIds?: readonly Uuid[];
  readonly useNotes: boolean;
  /** Of images, videos and sounds. */
  readonly media?: MediaChoice;
}

const NO_FILES: readonly StoredFile[] = [];

/** Every file is chosen on its own, and only as many as one task can use. */
const ProjectFileChoice = ({
  files,
  chosen,
  disabled,
  onChange,
}: {
  readonly files: readonly StoredFile[];
  readonly chosen: readonly Uuid[];
  readonly disabled: boolean;
  readonly onChange: (fileIds: readonly Uuid[]) => void;
}) => {
  const { t } = usePreferences();
  const id = useId();
  const isFull = chosen.length >= MAX_CONTEXT_ITEMS;
  return (
    <fieldset className="file-choice" aria-describedby={`${id}-limit`}>
      <legend>{t('context.choose')}</legend>
      <p id={`${id}-limit`} className="helper">
        {t('context.limit', { count: MAX_CONTEXT_ITEMS })}
      </p>
      <div>
        {files.map((file) => {
          const isChosen = chosen.includes(file.id);
          return (
            <label key={file.id} className="checkbox">
              <input
                type="checkbox"
                checked={isChosen}
                disabled={disabled || (isFull && !isChosen)}
                onChange={() =>
                  onChange(
                    isChosen ? chosen.filter((other) => other !== file.id) : [...chosen, file.id],
                  )
                }
              />
              {file.displayName}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
};

export const Composer = ({
  place,
  draft,
  taskType,
  models,
  modelId,
  isBlocked,
  choices,
  media,
  makesFiles = false,
  attachments,
  projectFiles = NO_FILES,
  notesAvailable,
  hasLostChoice = false,
  instructions,
  suggestion,
  conflict = null,
  isWaiting = false,
  running,
  unavailable,
  estimate,
  promptRef,
  onDraft,
  onChoices,
  onStart,
  onStop,
}: {
  /** The conversation, or the project of a new one. */
  readonly place: string;
  readonly draft: Draft;
  readonly taskType: TaskType;
  readonly models: readonly ModelDescriptor[];
  /** Null if no model is available and none was chosen. */
  readonly modelId: string | null;
  /** The chosen model is not available, so nothing can start. */
  readonly isBlocked: boolean;
  readonly choices: Choices;
  /** What the task asks for. Absent if it makes no media. */
  readonly media?: MediaOptions | undefined;
  /** Makes new files, and does not hand out prepared ones. */
  readonly makesFiles?: boolean;
  readonly attachments: readonly Artifact[];
  /** Uploads that this task may use, if the person chooses them. */
  readonly projectFiles?: readonly StoredFile[];
  readonly notesAvailable: boolean;
  /** What the person had chosen from the project was changed somewhere else. */
  readonly hasLostChoice?: boolean;
  /** Absent if a task can't have any. */
  readonly instructions?:
    | {
        readonly items: readonly Instruction[];
        readonly chosen: Instruction | undefined;
        readonly isLost: boolean;
        readonly onChoose: (id: Uuid | null) => void;
      }
    | undefined;
  /** Absent if this client makes no suggestions, or the task has several models. */
  readonly suggestion?:
    | {
        readonly shown: ShownSuggestion | null;
        readonly isRefused: boolean;
        readonly onAskAgain: () => void;
      }
    | undefined;
  /** A further model that cannot take part. Nothing can start until the person changes it. */
  readonly conflict?: 'review' | 'third' | null;
  /** The suggestion and its cost do not both belong to the task on the screen yet. */
  readonly isWaiting?: boolean;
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
  const { modelChoice = 'manual', reviewer = null, third = null } = choices;
  const isSuggested = suggestion !== undefined && modelChoice !== 'manual';
  const cannotStart = unavailable || isBlocked;
  const format = choices.format ?? formats[0] ?? null;
  const made = media && mediaText(t, format, media);
  const note = media ? mediaNote(t, format, makesFiles) : null;

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!running && !cannotStart && !isWaiting) onStart();
  };

  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        if (running) onStop();
        else if (!isWaiting) onStart();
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
      <Dictation
        place={place}
        text={draft.text}
        disabled={running}
        onText={(text) => onDraft({ text })}
      />
      {suggestion && (
        <ModelChoiceControl
          value={modelChoice}
          disabled={running}
          onChange={(choice) => onChoices({ modelChoice: choice })}
        />
      )}
      {isSuggested && (
        <SuggestionBox
          shown={suggestion.shown}
          models={models}
          isRefused={suggestion.isRefused}
          disabled={running}
          onAskAgain={suggestion.onAskAgain}
        />
      )}
      <div className="composer-controls">
        {!isSuggested && (
          <ModelSelect
            label={t('composer.model')}
            models={models}
            value={modelId ?? undefined}
            disabled={running}
            describedBy={isBlocked && !conflict ? `${id}-blocked` : undefined}
            onChange={(chosen) => onDraft({ modelId: chosen })}
          />
        )}
        {taskType === 'ask' && models.length > 1 && (
          <ModelSelect
            label={t('review.label')}
            none={t('review.none')}
            // Without the model that answers, unless it is the choice that has to change.
            models={models.filter(({ id: other }) => other !== modelId || other === reviewer)}
            value={reviewer ?? ''}
            disabled={running}
            describedBy={reviewer ? `${id}-review` : undefined}
            onChange={(chosen) => onChoices({ reviewer: chosen || null })}
          />
        )}
        {taskType === 'compare' && (
          <>
            <ModelSelect
              label={t('composer.secondModel')}
              models={models.filter(({ id: other }) => other !== modelId && other !== third)}
              value={choices.second ?? undefined}
              disabled={running}
              onChange={(second) => onChoices({ second })}
            />
            <ModelSelect
              label={t('composer.thirdModel')}
              none={t('composer.noThirdModel')}
              models={models.filter(
                ({ id: other }) =>
                  other === third || (other !== modelId && other !== choices.second),
              )}
              value={third ?? ''}
              disabled={running}
              describedBy={conflict === 'third' ? `${id}-blocked` : undefined}
              onChange={(chosen) => onChoices({ third: chosen || null })}
            />
          </>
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
              aria-describedby={note ? `${id}-media` : undefined}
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
        {media && (
          <MediaFields
            media={media}
            choice={choices.media ?? NO_MEDIA_CHOICE}
            describedBy={note ? `${id}-media` : undefined}
            disabled={running}
            onChange={(chosen) => onChoices({ media: chosen })}
          />
        )}
        {note && (
          <p id={`${id}-media`} className="helper control-note">
            {note}
          </p>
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
      {projectFiles.length > 0 && (
        <ProjectFileChoice
          files={projectFiles}
          chosen={choices.fileIds ?? []}
          disabled={running}
          onChange={(fileIds) => onChoices({ fileIds })}
        />
      )}
      {instructions && (
        <div className="instruction-choice">
          {instructions.items.length > 0 && (
            <div className="field">
              <label htmlFor={`${id}-instruction`}>{t('instruction.choose')}</label>
              <select
                id={`${id}-instruction`}
                value={instructions.chosen?.id ?? ''}
                disabled={running}
                aria-describedby={instructions.chosen ? `${id}-instruction-used` : undefined}
                onChange={(event) => instructions.onChoose(event.target.value || null)}
              >
                <option value="">{t('instruction.none')}</option>
                {instructions.items.map(({ id: instructionId, title }) => (
                  <option key={instructionId} value={instructionId}>
                    {title}
                  </option>
                ))}
              </select>
            </div>
          )}
          <a href="#instructions">{t('instruction.manage')}</a>
        </div>
      )}
      {instructions?.chosen && (
        <p id={`${id}-instruction-used`} className="helper">
          {t('instruction.used', { name: instructions.chosen.title })}
        </p>
      )}
      {instructions?.isLost && (
        <p role="alert" className="warning">
          <CircleAlert size={20} aria-hidden="true" />
          {t('instruction.lost')}
        </p>
      )}
      {hasLostChoice && (
        <p role="alert" className="warning">
          <CircleAlert size={20} aria-hidden="true" />
          {t('memory.choiceLost')}
        </p>
      )}
      {taskType === 'ask' && reviewer && conflict !== 'review' && (
        <p id={`${id}-review`} className="helper">
          {t('review.hint')}
        </p>
      )}
      {conflict && (
        <p
          id={conflict === 'review' ? `${id}-review` : `${id}-blocked`}
          role="alert"
          className="warning"
        >
          <CircleOff size={20} aria-hidden="true" />
          {t(conflict === 'review' ? 'review.blocked' : 'composer.thirdBlocked')}
        </p>
      )}
      {isBlocked && !conflict && !isSuggested && (
        <p id={`${id}-blocked`} className="warning">
          <CircleOff size={20} aria-hidden="true" />
          {t('composer.modelBlocked')}
        </p>
      )}
      <EstimateDetails shown={isBlocked ? null : estimate} models={models} tool={made} />
      <div className="composer-actions">
        {!isBlocked && <CostLine shown={estimate} made={made} />}
        {/* One button in one place, so keyboard focus survives the change. */}
        <button
          type="submit"
          className={running ? 'button button-secondary' : 'button'}
          disabled={!running && cannotStart}
          // Not `disabled`, which would take the focus away for a moment after every task.
          aria-disabled={!running && isWaiting}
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
