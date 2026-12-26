import {
  OUTPUT_FORMATS,
  WORKFLOW_LIMITS,
  type ModelDescriptor,
  type Uuid,
  type Workflow,
} from '@ai-hub/contracts';
import { ArrowDown, ArrowUp, CircleAlert, Info, Plus, Save, Trash2 } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ModelSelect } from './Composer.tsx';
import { formatText } from './demo-text.ts';
import { ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { navigate } from './route.ts';
import type { Workflows } from './use-workflows.ts';
import {
  faultsOf,
  faultText,
  isShownAtOnce,
  newPart,
  newStep,
  STEP_KINDS,
  workflowOf,
  type DocumentFormat,
  type DraftPart,
  type DraftStep,
  type StepKind,
  type WorkflowDraft,
} from './workflow-draft.ts';
import { kindText, stepName } from './workflow-text.ts';

/** Steps and parts have an ID of their own, so their fields do not need another one. */
const idOf = (field: string, key: Uuid): string => `workflow-${field}-${key}`;

const moved = <T,>(items: readonly T[], from: number, to: number): readonly T[] => {
  const item = items[from];
  return item === undefined ? items : items.toSpliced(from, 1).toSpliced(to, 0, item);
};

const IconButton = ({
  id,
  label,
  isOff = false,
  onClick,
  children,
}: {
  readonly id?: string;
  readonly label: string;
  /** Keeps the focus, for example when a step has reached the top. */
  readonly isOff?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) => (
  <button
    id={id}
    type="button"
    className="button button-secondary button-icon"
    aria-label={label}
    title={label}
    aria-disabled={isOff}
    onClick={() => {
      if (!isOff) onClick();
    }}
  >
    {children}
  </button>
);

/** Moves the focus once the change is on the screen. */
type FocusLater = (elementId: string) => void;

const Parts = ({
  step,
  number,
  steps,
  onChange,
  focusLater,
}: {
  readonly step: DraftStep;
  readonly number: number;
  readonly steps: readonly DraftStep[];
  readonly onChange: (change: Partial<DraftStep>) => void;
  readonly focusLater: FocusLater;
}) => {
  const { t } = usePreferences();
  const { prompt } = step;
  const used = prompt.flatMap((part) => (part.type === 'step_result' ? (part.stepId ?? []) : []));
  const sources = steps.filter(
    ({ id, kind }) => id !== step.id && kind !== 'compare' && kind !== 'approval',
  );
  const isFull = prompt.length >= WORKFLOW_LIMITS.promptParts;
  const setPart = (part: DraftPart): Partial<DraftStep> => ({
    prompt: prompt.map((other) => (other.key === part.key ? part : other)),
  });
  const add = (part: DraftPart): void => {
    onChange({ prompt: [...prompt, part] });
    focusLater(idOf(part.type === 'input' ? 'remove' : 'part', part.key));
  };
  const move = (from: number, to: number, button: 'up' | 'down'): void => {
    const part = prompt[from];
    if (!part) return;
    onChange({ prompt: moved(prompt, from, to) });
    focusLater(idOf(button, part.key));
  };

  return (
    <fieldset className="workflow-parts" aria-describedby={idOf('parts-hint', step.id)}>
      <legend tabIndex={-1} id={idOf('parts', step.id)}>
        {t('workflow.promptTitle')}
      </legend>
      <p id={idOf('parts-hint', step.id)} className="helper">
        {t('workflow.promptHint')}
      </p>
      <ol>
        {prompt.map((part, index) => {
          const place = { part: index + 1, step: number };
          const fieldId = idOf('part', part.key);
          return (
            <li key={part.key}>
              <div className="field field-wide">
                {part.type === 'text' && (
                  <>
                    <label htmlFor={fieldId}>{t('workflow.partText', { number: index + 1 })}</label>
                    <textarea
                      id={fieldId}
                      rows={3}
                      value={part.text}
                      maxLength={WORKFLOW_LIMITS.promptChars}
                      onChange={(event) => onChange(setPart({ ...part, text: event.target.value }))}
                    />
                  </>
                )}
                {part.type === 'input' && (
                  <>
                    <strong>{t('workflow.partInput', { number: index + 1 })}</strong>
                    <span className="helper">{t('workflow.partInputHint')}</span>
                  </>
                )}
                {part.type === 'step_result' && (
                  <>
                    <label htmlFor={fieldId}>
                      {t('workflow.partResult', { number: index + 1 })}
                    </label>
                    <select
                      id={fieldId}
                      value={part.stepId ?? ''}
                      onChange={({ target: { value: stepId } }) =>
                        onChange({
                          ...setPart({ ...part, stepId }),
                          // A result is there only after its step.
                          ...(!step.dependsOn.includes(stepId) && {
                            dependsOn: [...step.dependsOn, stepId],
                          }),
                        })
                      }
                    >
                      {part.stepId === null && (
                        <option value="" disabled>
                          {t('workflow.chooseResult')}
                        </option>
                      )}
                      {part.stepId !== null && !sources.some(({ id }) => id === part.stepId) && (
                        <option value={part.stepId} disabled>
                          {stepName(t, steps, part.stepId)}
                        </option>
                      )}
                      {sources
                        .filter(({ id }) => id === part.stepId || !used.includes(id))
                        .map(({ id }) => (
                          <option key={id} value={id}>
                            {stepName(t, steps, id)}
                          </option>
                        ))}
                    </select>
                  </>
                )}
              </div>
              <div className="button-row">
                <IconButton
                  id={idOf('up', part.key)}
                  label={t('workflow.partUp', place)}
                  isOff={index === 0}
                  onClick={() => move(index, index - 1, 'up')}
                >
                  <ArrowUp size={16} aria-hidden="true" />
                </IconButton>
                <IconButton
                  id={idOf('down', part.key)}
                  label={t('workflow.partDown', place)}
                  isOff={index === prompt.length - 1}
                  onClick={() => move(index, index + 1, 'down')}
                >
                  <ArrowDown size={16} aria-hidden="true" />
                </IconButton>
                <IconButton
                  id={idOf('remove', part.key)}
                  label={t('workflow.partRemove', place)}
                  onClick={() => {
                    onChange({ prompt: prompt.filter(({ key }) => key !== part.key) });
                    focusLater(idOf('parts', step.id));
                  }}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </IconButton>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="button-row">
        <button
          type="button"
          className="button button-secondary"
          aria-disabled={isFull}
          onClick={() => {
            if (!isFull) add(newPart({ type: 'text', text: '' }));
          }}
        >
          <Plus size={16} aria-hidden="true" />
          {t('workflow.addText')}
        </button>
        {!prompt.some(({ type }) => type === 'input') && (
          <button
            type="button"
            className="button button-secondary"
            aria-disabled={isFull}
            onClick={() => {
              if (!isFull) add(newPart({ type: 'input' }));
            }}
          >
            <Plus size={16} aria-hidden="true" />
            {t('workflow.addInput')}
          </button>
        )}
        {sources.some(({ id }) => !used.includes(id)) && (
          <button
            type="button"
            className="button button-secondary"
            aria-disabled={isFull}
            onClick={() => {
              if (!isFull) add(newPart({ type: 'step_result', stepId: null }));
            }}
          >
            <Plus size={16} aria-hidden="true" />
            {t('workflow.addResult')}
          </button>
        )}
      </div>
    </fieldset>
  );
};

const Models = ({
  step,
  models,
  onChange,
}: {
  readonly step: DraftStep;
  readonly models: readonly ModelDescriptor[];
  readonly onChange: (change: Partial<DraftStep>) => void;
}) => {
  const { t } = usePreferences();
  const { kind } = step;
  if (kind === 'approval') return null;
  const shared = { models, disabled: false };
  return (
    <>
      <ModelSelect
        {...shared}
        label={t('composer.model')}
        value={step.modelId}
        onChange={(modelId) => onChange({ modelId })}
      />
      {kind === 'ask' && (
        <ModelSelect
          {...shared}
          label={t('review.label')}
          none={t('review.none')}
          value={step.reviewModelId ?? ''}
          onChange={(id) => onChange({ reviewModelId: id || null })}
        />
      )}
      {kind === 'compare' && (
        <>
          <ModelSelect
            {...shared}
            label={t('composer.secondModel')}
            value={step.secondId}
            onChange={(secondId) => onChange({ secondId })}
          />
          <ModelSelect
            {...shared}
            label={t('composer.thirdModel')}
            none={t('composer.noThirdModel')}
            value={step.thirdId ?? ''}
            onChange={(id) => onChange({ thirdId: id || null })}
          />
        </>
      )}
      {kind === 'council' && (
        <>
          <ModelSelect
            {...shared}
            label={t('composer.critiqueModel')}
            value={step.secondId}
            onChange={(secondId) => onChange({ secondId })}
          />
          <ModelSelect
            {...shared}
            label={t('composer.synthesisModel')}
            value={step.synthesisId}
            onChange={(synthesisId) => onChange({ synthesisId })}
          />
        </>
      )}
      {kind === 'create' && (
        <label className="field">
          {t('composer.format')}
          <select
            value={step.format}
            onChange={(event) => onChange({ format: event.target.value as DocumentFormat })}
          >
            {OUTPUT_FORMATS.create.map((format) => (
              <option key={format} value={format}>
                {formatText(t, format)}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
};

const Step = ({
  step,
  index,
  steps,
  models,
  faults,
  onChange,
  onMove,
  onRemove,
  focusLater,
}: {
  readonly step: DraftStep;
  readonly index: number;
  readonly steps: readonly DraftStep[];
  readonly models: readonly ModelDescriptor[];
  readonly faults: readonly string[];
  readonly onChange: (change: Partial<DraftStep>) => void;
  readonly onMove: (to: number, button: 'up' | 'down') => void;
  readonly onRemove: () => void;
  readonly focusLater: FocusLater;
}) => {
  const { t } = usePreferences();
  const number = index + 1;
  // A removed step stays in the list until the person takes the mark away.
  const others = [
    ...steps.filter(({ id }) => id !== step.id).map(({ id }) => id),
    ...step.dependsOn.filter((id) => !steps.some((other) => other.id === id)),
  ];
  return (
    <section
      className="panel workflow-step"
      aria-labelledby={idOf('step', step.id)}
      aria-describedby={faults.length > 0 ? idOf('faults', step.id) : undefined}
    >
      <div className="workflow-step-head">
        <h3 id={idOf('step', step.id)} tabIndex={-1}>
          {stepName(t, steps, step.id)}
        </h3>
        <div className="button-row">
          <IconButton
            id={idOf('up', step.id)}
            label={t('workflow.stepUp', { number })}
            isOff={index === 0}
            onClick={() => onMove(index - 1, 'up')}
          >
            <ArrowUp size={16} aria-hidden="true" />
          </IconButton>
          <IconButton
            id={idOf('down', step.id)}
            label={t('workflow.stepDown', { number })}
            isOff={number === steps.length}
            onClick={() => onMove(index + 1, 'down')}
          >
            <ArrowDown size={16} aria-hidden="true" />
          </IconButton>
          <IconButton
            label={t('workflow.stepRemove', { number })}
            isOff={steps.length === 1}
            onClick={onRemove}
          >
            <Trash2 size={16} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      {faults.length > 0 && (
        <div id={idOf('faults', step.id)} className="warning">
          <CircleAlert size={20} aria-hidden="true" />
          <ul className="workflow-faults">
            {faults.map((fault) => (
              <li key={fault}>{fault}</li>
            ))}
          </ul>
        </div>
      )}
      <label className="field field-wide">
        {t('workflow.stepTitle')}
        <input
          id={idOf('title', step.id)}
          type="text"
          value={step.title}
          maxLength={80}
          autoComplete="off"
          onChange={(event) => onChange({ title: event.target.value })}
        />
      </label>
      <div className="composer-controls">
        <label className="field">
          {t('workflow.stepKind')}
          <select
            value={step.kind}
            onChange={(event) => onChange({ kind: event.target.value as StepKind })}
          >
            {STEP_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {kindText(t, kind)}
              </option>
            ))}
          </select>
        </label>
        <Models step={step} models={models} onChange={onChange} />
      </div>
      {step.kind === 'approval' && <p className="helper">{t('workflow.approvalHint')}</p>}
      {step.kind === 'compare' && <p className="helper">{t('workflow.compareHint')}</p>}
      {step.kind !== 'approval' && (
        <Parts
          step={step}
          number={number}
          steps={steps}
          onChange={onChange}
          focusLater={focusLater}
        />
      )}
      {others.length > 0 && (
        <fieldset className="file-choice">
          <legend>{t('workflow.waitsFor')}</legend>
          <div>
            {others.map((id) => {
              const isChosen = step.dependsOn.includes(id);
              return (
                <label key={id} className="checkbox">
                  <input
                    type="checkbox"
                    checked={isChosen}
                    onChange={() => {
                      onChange({
                        dependsOn: isChosen
                          ? step.dependsOn.filter((other) => other !== id)
                          : [...step.dependsOn, id],
                      });
                      // Its field is gone together with the mark.
                      if (!steps.some((other) => other.id === id)) {
                        focusLater(idOf('step', step.id));
                      }
                    }}
                  />
                  {stepName(t, steps, id)}
                </label>
              );
            })}
          </div>
        </fieldset>
      )}
    </section>
  );
};

/** Keeps what was written until it is saved or discarded, also while other views are shown. */
export const WorkflowEditor = ({
  draftKey,
  title,
  note,
  initial,
  stored,
  models,
  workflows,
}: {
  readonly draftKey: string;
  readonly title: string;
  readonly note?: string;
  /** Shown until the first change. */
  readonly initial: () => WorkflowDraft;
  /** The saved version, if there is one now. */
  readonly stored: Workflow | undefined;
  readonly models: readonly ModelDescriptor[];
  readonly workflows: Workflows;
}) => {
  const { t } = usePreferences();
  const id = useId();
  const [start] = useState(initial);
  const [hasTried, setHasTried] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const nextFocus = useRef<string | null>(null);
  const focusLater = (elementId: string): void => {
    nextFocus.current = elementId;
  };
  useLayoutEffect(() => {
    if (nextFocus.current === null) return;
    document.getElementById(nextFocus.current)?.focus();
    nextFocus.current = null;
  });

  const { [draftKey]: changed } = workflows.drafts;
  const draft = changed ?? start;
  const { steps } = draft;
  const setDraft = (change: Partial<WorkflowDraft>): void =>
    workflows.setDraft(draftKey, { ...draft, ...change });
  const changeStep = (stepId: Uuid, change: Partial<DraftStep>): void =>
    setDraft({
      steps: steps.map((step) => (step.id === stepId ? { ...step, ...change } : step)),
    });

  const faults = faultsOf(draft, models).filter((fault) => hasTried || isShownAtOnce(fault));
  const isChangedElsewhere =
    !isSaving && draft.basedOn !== null && stored?.updatedAt !== draft.basedOn;
  const isFull = steps.length >= WORKFLOW_LIMITS.steps;
  const summaryId = `${id}-faults`;

  const save = (): void => {
    if (isSaving) return;
    const workflow =
      faultsOf(draft, models).length > 0 ? null : workflowOf(draft, new Date().toISOString());
    if (!workflow) {
      setHasTried(true);
      focusLater(summaryId);
      return;
    }
    setIsSaving(true);
    void workflows.save(workflow, stored).then((isStored) => {
      setIsSaving(false);
      if (!isStored) return;
      workflows.setDraft(draftKey, null);
      navigate({ view: 'workflows', page: 'start', id: workflow.id });
    });
  };

  return (
    <>
      <h1 tabIndex={-1}>{title}</h1>
      {note !== undefined && !changed && (
        <p className="mode-notice">
          <Info size={20} aria-hidden="true" />
          {note}
        </p>
      )}
      {isChangedElsewhere && (
        <p className="warning">
          <CircleAlert size={20} aria-hidden="true" />
          {t('workflow.changedElsewhere')}
        </p>
      )}
      {faults.length > 0 && (
        <section
          id={summaryId}
          tabIndex={-1}
          className="warning workflow-summary"
          aria-labelledby={`${id}-faults-title`}
        >
          <CircleAlert size={20} aria-hidden="true" />
          <div>
            <h2 id={`${id}-faults-title`}>{t('workflow.faultsTitle')}</h2>
            <ul className="workflow-faults">
              {faults.map(({ stepId, fault }, index) => (
                <li key={index}>
                  {stepId !== null && (
                    <>
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => document.getElementById(idOf('step', stepId))?.focus()}
                      >
                        {stepName(t, steps, stepId)}
                      </button>{' '}
                    </>
                  )}
                  {faultText(t, fault)}
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
      <form
        className="workflow-form"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <label className="field field-wide">
          {t('workflow.name')}
          <input
            type="text"
            value={draft.title}
            maxLength={80}
            autoComplete="off"
            onChange={(event) => setDraft({ title: event.target.value })}
          />
        </label>
        <h2 id={`${id}-steps`} tabIndex={-1}>
          {t('workflow.stepsTitle')}
        </h2>
        <p className="helper">{t('workflow.priceNote')}</p>
        {steps.map((step, index) => (
          <Step
            key={step.id}
            step={step}
            index={index}
            steps={steps}
            models={models}
            faults={faults
              .filter(({ stepId }) => stepId === step.id)
              .map(({ fault }) => faultText(t, fault))}
            onChange={(change) => changeStep(step.id, change)}
            onMove={(to, button) => {
              setDraft({ steps: moved(steps, index, to) });
              focusLater(idOf(button, step.id));
            }}
            onRemove={() => {
              setDraft({ steps: steps.filter((other) => other !== step) });
              focusLater(`${id}-steps`);
            }}
            focusLater={focusLater}
          />
        ))}
        {isFull && (
          <p className="helper">{t('workflow.stepLimit', { count: WORKFLOW_LIMITS.steps })}</p>
        )}
        <div className="button-row">
          <button
            type="button"
            className="button button-secondary"
            aria-disabled={isFull}
            onClick={() => {
              if (isFull) return;
              const last = steps.at(-1);
              const step = newStep(models, last ? [last.id] : []);
              setDraft({ steps: [...steps, step] });
              focusLater(idOf('title', step.id));
            }}
          >
            <Plus size={16} aria-hidden="true" />
            {t('workflow.addStep')}
          </button>
        </div>
        <div className="button-row">
          <button type="submit" className="button" aria-disabled={isSaving}>
            <Save size={16} aria-hidden="true" />
            {t('workflow.save')}
          </button>
          {changed && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setIsDiscarding(true)}
            >
              {t('workflow.discard')}
            </button>
          )}
        </div>
      </form>
      {isDiscarding && (
        <ConfirmDialog
          title={t('workflow.discardTitle')}
          body={t('workflow.discardBody')}
          cancel={t('workflow.keepEditing')}
          confirm={t('workflow.discard')}
          onCancel={() => setIsDiscarding(false)}
          onConfirm={() => {
            setIsDiscarding(false);
            workflows.setDraft(draftKey, null);
            navigate({ view: 'workflows', page: 'list', id: null });
          }}
        />
      )}
    </>
  );
};
