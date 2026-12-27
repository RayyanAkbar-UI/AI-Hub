import {
  WORKFLOW_LIMITS,
  type LocalState,
  type ModelDescriptor,
  type Schedule,
  type Workflow,
} from '@ai-hub/contracts';
import type { DryRun, DryStep } from '@ai-hub/workflow';
import { CalendarPlus, CircleAlert, Info, ListChecks, Pencil, Play } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { EndedNote, useHasEnded } from './access.tsx';
import { usePreferences } from './preferences.tsx';
import { failureMessage, failureOf, type Failure } from './reason-text.ts';
import { navigate, routeHref } from './route.ts';
import { needsInput as asksForInput } from './schedule-draft.ts';
import { momentText } from './schedule-text.ts';
import { simulatedAmount } from './task-request.ts';
import type { Schedules } from './use-schedules.ts';
import { highestStepCost, type Workflows } from './use-workflows.ts';
import { kindOf, kindText, modelNames, stepName } from './workflow-text.ts';

/** The answer to one question about one workflow with one input. */
interface Checked {
  readonly key: string;
  readonly plan: DryRun | null;
  /** Null if there is a plan. */
  readonly failure: Failure | null;
}

const PlannedStep = ({
  step,
  workflow,
  models,
}: {
  readonly step: DryStep;
  readonly workflow: Workflow;
  readonly models: readonly ModelDescriptor[];
}) => {
  const { t } = usePreferences();
  const { stepId, charge, errorCode, modelIds, prompt, isInputCut } = step;
  const source = workflow.steps.find(({ id }) => id === stepId);
  return (
    <li className="workflow-plan-step">
      <h3>{stepName(t, workflow.steps, stepId)}</h3>
      {source && <p className="helper">{kindText(t, kindOf(source))}</p>}
      {step.kind === 'approval' ? (
        <p className="helper">{t('workflow.approvalHint')}</p>
      ) : (
        <>
          <p className="helper">{t('workflow.models', { names: modelNames(models, modelIds) })}</p>
          {charge ? (
            <p>{t('workflow.stepCost', { credits: simulatedAmount(charge) })}</p>
          ) : (
            <p className="warning">
              <CircleAlert size={20} aria-hidden="true" />
              {t('workflow.stepCostUnknown', {
                reason: failureMessage(t, errorCode ?? 'unexpected'),
              })}
            </p>
          )}
          {isInputCut && (
            <p className="warning">
              <CircleAlert size={20} aria-hidden="true" />
              {t('workflow.inputCut')}
            </p>
          )}
          <details>
            <summary>{t('workflow.showPrompt')}</summary>
            <p className="helper">{t('workflow.promptNote')}</p>
            <p className="message-text workflow-prompt">{prompt}</p>
          </details>
        </>
      )}
    </li>
  );
};

/** Shows what a start would do and cost. Nothing runs until the person accepts that amount. */
export const WorkflowStart = ({
  workflow,
  state,
  models,
  workflows,
  planned,
}: {
  readonly workflow: Workflow;
  readonly state: LocalState;
  readonly models: readonly ModelDescriptor[];
  readonly workflows: Workflows;
  /** The time of a schedule, which brings its own input. Only the acceptance below decides it. */
  readonly planned?: {
    readonly schedule: Schedule;
    readonly dueAt: string;
    readonly schedules: Schedules;
  };
}) => {
  const { t, locale } = usePreferences();
  const hasEnded = useHasEnded();
  const id = useId();
  const [checked, setChecked] = useState<Checked | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [isMissing, setIsMissing] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isSkipping, setIsSkipping] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const planTitle = useRef<HTMLHeadingElement>(null);

  const needsInput = asksForInput(workflow);
  const input = planned
    ? planned.schedule.input
    : needsInput
      ? (workflows.inputs[workflow.id] ?? '')
      : '';
  // The workflow was changed after its schedule was saved.
  const lacksInput = planned !== undefined && needsInput && input.trim() === '';
  // A plan is shown only for exactly this version and this input.
  const key = JSON.stringify([state.epoch, workflow, input]);
  const wanted = useRef(key);
  useEffect(() => {
    wanted.current = key;
  }, [key]);
  const shown = checked?.key === key ? checked : null;
  const isChecking = checking === key;
  const plan = shown?.plan ?? null;

  // Only for a new answer. An older plan that fits again must not take the focus while typing.
  useEffect(() => {
    if (checked?.plan) planTitle.current?.focus();
  }, [checked]);

  const check = (): void => {
    if (isChecking || lacksInput || hasEnded) return;
    if (needsInput && input.trim() === '') {
      setIsMissing(true);
      field.current?.focus();
      return;
    }
    setIsMissing(false);
    setChecking(key);
    workflows
      .check(workflow, input)
      .then(
        (found): Checked => ({ key, plan: found, failure: null }),
        (error: unknown): Checked => ({ key, plan: null, failure: failureOf(error) }),
      )
      .then((result) => {
        if (wanted.current === key) setChecked(result);
        setChecking((current) => (current === key ? null : current));
      })
      .catch(() => undefined);
  };

  const cost = plan ? simulatedAmount(plan.knownCharge) : 0;
  const balance = state.simulatedCreditBalance;
  const isComplete = plan !== null && plan.unknownSteps.length === 0;
  // The balance may have changed since the check, here or in another tab.
  const highest = plan ? highestStepCost(plan) : 0;
  const isBlocked = highest > balance;
  const start = (): void => {
    if (!plan || !isComplete || isBlocked || isStarting) return;
    setIsStarting(true);
    void workflows
      .start({
        workflow,
        input,
        plan,
        balance,
        ...(planned && { planned: { scheduleId: planned.schedule.id, dueAt: planned.dueAt } }),
      })
      .then((run) => {
        setIsStarting(false);
        if (run === null) return;
        navigate({ view: 'workflows', page: 'run', id: run });
      });
  };

  const skip = (): void => {
    if (!planned || isSkipping || isStarting) return;
    setIsSkipping(true);
    const { schedule, dueAt, schedules } = planned;
    void schedules.skip({ scheduleId: schedule.id, dueAt }).then((isSkipped) => {
      setIsSkipping(false);
      if (isSkipped) navigate({ view: 'schedules', page: 'list', id: null, dueAt: null });
    });
  };

  return (
    <>
      <h1 tabIndex={-1}>{t('workflow.startTitle', { title: workflow.title })}</h1>
      <p className="intro">
        {planned
          ? t('schedule.dueIntro', {
              time: momentText(locale, planned.dueAt, planned.schedule.timeZone),
            })
          : t('workflow.startIntro')}
      </p>
      <form
        className="panel"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          check();
        }}
      >
        {hasEnded && <EndedNote text="access.noTask" />}
        {planned && needsInput && !lacksInput && (
          <details>
            <summary>{t('workflow.shownInput')}</summary>
            <p className="message-text workflow-prompt">{input}</p>
          </details>
        )}
        {lacksInput && (
          <p id={`${id}-lacks`} className="warning">
            <CircleAlert size={20} aria-hidden="true" />
            {t('schedule.dueInput')}
          </p>
        )}
        {needsInput && !planned && !hasEnded && (
          <div className="field field-wide">
            <label htmlFor={`${id}-input`}>{t('workflow.input')}</label>
            <textarea
              ref={field}
              id={`${id}-input`}
              rows={4}
              value={input}
              maxLength={WORKFLOW_LIMITS.inputChars}
              aria-invalid={isMissing}
              aria-describedby={`${id}-hint${isMissing ? ` ${id}-missing` : ''}`}
              onChange={(event) => {
                setIsMissing(false);
                workflows.setInput(workflow.id, event.target.value);
              }}
            />
            <p id={`${id}-hint`} className="helper">
              {t('workflow.inputHint', { limit: WORKFLOW_LIMITS.inputChars })}
            </p>
            {isMissing && (
              <p id={`${id}-missing`} role="alert" className="warning">
                <CircleAlert size={20} aria-hidden="true" />
                {t('workflow.inputMissing')}
              </p>
            )}
          </div>
        )}
        <div className="button-row">
          {!hasEnded && (
            <button
              type="submit"
              className={plan ? 'button button-secondary' : 'button'}
              aria-disabled={isChecking || lacksInput}
              aria-describedby={lacksInput ? `${id}-lacks` : undefined}
            >
              <ListChecks size={16} aria-hidden="true" />
              {t(isChecking ? 'workflow.checking' : 'workflow.check')}
            </button>
          )}
          {planned ? (
            <>
              <button
                type="button"
                className="button button-secondary"
                aria-disabled={isSkipping || isStarting}
                onClick={skip}
              >
                {t('schedule.skip')}
              </button>
              <a
                className="button button-secondary"
                href={routeHref({
                  view: 'schedules',
                  page: 'edit',
                  id: planned.schedule.id,
                  dueAt: null,
                })}
              >
                <Pencil size={16} aria-hidden="true" />
                {t('schedule.edit')}
              </a>
            </>
          ) : (
            <>
              <a
                className="button button-secondary"
                href={routeHref({ view: 'workflows', page: 'edit', id: workflow.id })}
              >
                <Pencil size={16} aria-hidden="true" />
                {t('workflow.editTitle')}
              </a>
              <a
                className="button button-secondary"
                href={routeHref({
                  view: 'schedules',
                  page: 'new',
                  id: workflow.id,
                  dueAt: null,
                })}
              >
                <CalendarPlus size={16} aria-hidden="true" />
                {t('schedule.new')}
              </a>
            </>
          )}
        </div>
        {shown && !plan && (
          <p role="alert" className="warning">
            <CircleAlert size={20} aria-hidden="true" />
            {t('workflow.checkFailed', {
              reason: failureMessage(t, shown.failure ?? 'unexpected'),
            })}
          </p>
        )}
      </form>
      {plan && !hasEnded && (
        <section className="panel" aria-labelledby={`${id}-plan`}>
          <h2 ref={planTitle} id={`${id}-plan`} tabIndex={-1}>
            {t('workflow.planTitle')}
          </h2>
          <p className="helper">{t('workflow.planNote')}</p>
          <ol className="workflow-plan">
            {plan.steps.map((step) => (
              <PlannedStep key={step.stepId} step={step} workflow={workflow} models={models} />
            ))}
          </ol>
          <p className="mode-notice">
            <Info size={20} aria-hidden="true" />
            {t('workflow.simulated')}
          </p>
          {isComplete ? (
            <>
              <p>
                <strong>{t('workflow.total', { credits: cost })}</strong>
              </p>
              {isBlocked ? (
                <p id={`${id}-blocked`} role="alert" className="warning">
                  <CircleAlert size={20} aria-hidden="true" />
                  {t('workflow.stepAboveBalance', { needed: highest, credits: balance })}
                </p>
              ) : (
                balance < cost && (
                  <p className="warning">
                    <CircleAlert size={20} aria-hidden="true" />
                    {t('workflow.aboveBalance', { credits: balance })}
                  </p>
                )
              )}
              <p className="helper">{t('workflow.acceptNote')}</p>
              <p className="helper">{t('workflow.whileOpen')}</p>
              <div className="button-row">
                <button
                  type="button"
                  className="button"
                  aria-disabled={isStarting || isBlocked}
                  aria-describedby={isBlocked ? `${id}-blocked` : undefined}
                  onClick={start}
                >
                  <Play size={16} aria-hidden="true" />
                  {t('workflow.accept', { credits: cost })}
                </button>
              </div>
            </>
          ) : (
            <p className="warning">
              <CircleAlert size={20} aria-hidden="true" />
              {t('workflow.totalUnknown')}
            </p>
          )}
        </section>
      )}
    </>
  );
};
