import type { LocalState, ModelDescriptor, StepRun, WorkflowRun } from '@ai-hub/contracts';
import { orderSteps } from '@ai-hub/contracts';
import { formatTimestamp } from '@ai-hub/i18n';
import { cutLabels } from '@ai-hub/workflow';
import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Hand,
  Info,
  LoaderCircle,
  MessageSquare,
  Play,
  RotateCcw,
  Square,
  Trash2,
} from 'lucide-react';
import { use, useId, useState } from 'react';
import { MessageCard } from './Conversation.tsx';
import { EndedContext, EndedNote, useHasEnded } from './access.tsx';
import { ConfirmDialog } from './Modal.tsx';
import { usePreferences } from './preferences.tsx';
import { navigate, routeHref } from './route.ts';
import { simulatedAmount } from './task-request.ts';
import type { Workflows } from './use-workflows.ts';
import {
  cutText,
  failureText,
  kindOf,
  kindText,
  modelNames,
  statusText,
  stepName,
} from './workflow-text.ts';

export const RunBadge = ({
  status,
  isInterrupted = false,
}: {
  readonly status: StepRun['status'] | WorkflowRun['status'];
  readonly isInterrupted?: boolean;
}) => {
  const { t } = usePreferences();
  if (isInterrupted) {
    return (
      <span className="badge badge-warning">
        <CircleAlert size={14} aria-hidden="true" />
        {t('workflow.statusInterrupted')}
      </span>
    );
  }
  const Icon = {
    pending: CircleDashed,
    running: LoaderCircle,
    waiting_approval: Hand,
    completed: CircleCheck,
    failed: CircleAlert,
    skipped: CircleDashed,
    cancelled: Square,
  }[status];
  const tone = {
    pending: ' badge-neutral',
    running: '',
    waiting_approval: ' badge-warning',
    completed: ' badge-neutral',
    failed: ' badge-warning',
    skipped: ' badge-neutral',
    cancelled: ' badge-neutral',
  }[status];
  return (
    <span className={`badge${tone}`}>
      <Icon size={14} aria-hidden="true" />
      {statusText(t, status)}
    </span>
  );
};

const StepResult = ({
  run,
  step,
  state,
  models,
  isInterrupted,
}: {
  readonly run: WorkflowRun;
  readonly step: StepRun;
  readonly state: LocalState;
  readonly models: readonly ModelDescriptor[];
  readonly isInterrupted: boolean;
}) => {
  const { t } = usePreferences();
  const { stepId, status, request, runId, charge } = step;
  const { steps } = run.workflow;
  const source = steps.find(({ id }) => id === stepId);
  const cut = request ? cutLabels(request.prompt) : [];
  const failure = failureText(t, step, use(EndedContext));
  const hasEnded = status === 'completed' || status === 'failed' || status === 'cancelled';
  const answers = state.messages.filter(
    (message) =>
      runId !== null &&
      message.runId === runId &&
      message.role === 'assistant' &&
      message.conversationId === run.conversationId,
  );
  const isAnswerGone = status === 'completed' && request !== null && answers.length === 0;
  return (
    <>
      <div className="message-meta">
        <RunBadge status={status} isInterrupted={isInterrupted && status === 'running'} />
        {source && <span>{kindText(t, kindOf(source))}</span>}
        {hasEnded && request && (
          <span>
            {charge
              ? t('workflow.stepUsed', { credits: simulatedAmount(charge) })
              : t('workflow.stepUsedUnknown')}
          </span>
        )}
      </div>
      {failure !== null && (
        <p className="warning">
          <CircleAlert size={20} aria-hidden="true" />
          {failure}
        </p>
      )}
      {cut.length > 0 && (
        <p className="helper">{t('workflow.resultCut', { names: cutText(t, cut) })}</p>
      )}
      {answers.length > 0 && (
        <div className={source && kindOf(source) === 'compare' ? 'comparison' : 'live-answers'}>
          {answers.map((message) => (
            <MessageCard
              key={message.id}
              message={message}
              state={state}
              modelName={(modelId) => (modelId === null ? '' : modelNames(models, [modelId]))}
            />
          ))}
        </div>
      )}
      {isAnswerGone && <p className="helper">{t('workflow.answerGone')}</p>}
    </>
  );
};

/** One run, from the stored state. It looks the same in every tab and after a reload. */
export const WorkflowRunPage = ({
  run,
  state,
  models,
  workflows,
}: {
  readonly run: WorkflowRun;
  readonly state: LocalState;
  readonly models: readonly ModelDescriptor[];
  readonly workflows: Workflows;
}) => {
  const { t, locale } = usePreferences();
  const hasEnded = useHasEnded();
  const id = useId();
  const [isDeleting, setIsDeleting] = useState(false);
  const [isDeciding, setIsDeciding] = useState(false);
  const { workflow, input, status, steps, maxCharge, conversationId } = run;
  const isOpen = run.finishedAt === null;
  const isInterrupted = status === 'running' && workflows.isInterrupted(run);
  const isStopping = isOpen && workflows.isStopping(run.id);
  const inOrder = (orderSteps(workflow.steps) ?? []).flatMap(
    ({ id: stepId }) => steps.find((step) => step.stepId === stepId) ?? [],
  );
  const used = steps.reduce((sum, { charge }) => sum + (charge ? simulatedAmount(charge) : 0), 0);
  // A step that still runs is not uncertain yet.
  const unknown = steps
    .filter((step) => step.request && !step.charge && step.status !== 'running')
    .reduce((sum, { request }) => sum + (request ? simulatedAmount(request.maxCharge) : 0), 0);
  const decide = (step: StepRun, decision: 'continue' | 'end'): void => {
    if (isDeciding) return;
    setIsDeciding(true);
    void workflows.decide(run, step.stepId, decision).then(() => {
      setIsDeciding(false);
      // The question is gone with its buttons.
      document.getElementById(`${id}-progress`)?.focus();
    });
  };

  return (
    <>
      <div className="page-title">
        <h1 tabIndex={-1}>{workflow.title}</h1>
        <RunBadge status={status} isInterrupted={isInterrupted} />
      </div>
      <section className="panel" aria-labelledby={`${id}-progress`}>
        <h2 id={`${id}-progress`} tabIndex={-1} aria-live="polite">
          {t('workflow.progress', {
            done: steps.filter((step) => step.status === 'completed').length,
            total: steps.length,
          })}
        </h2>
        <p className="helper">
          {t('workflow.startedAt', { time: formatTimestamp(locale, run.createdAt) })}
        </p>
        <p>{t('workflow.spent', { used, accepted: simulatedAmount(maxCharge) })}</p>
        {unknown > 0 && (
          <p className="warning">
            <CircleAlert size={20} aria-hidden="true" />
            {t('workflow.spentUnknown', { credits: unknown })}
          </p>
        )}
        <p className="mode-notice">
          <Info size={20} aria-hidden="true" />
          {t('workflow.simulated')}
        </p>
        {isOpen && <p className="helper">{t('workflow.whileOpen')}</p>}
        {isInterrupted && (
          <p role="alert" className="warning">
            <CircleAlert size={20} aria-hidden="true" />
            {t('workflow.interrupted')}
          </p>
        )}
        {hasEnded && <EndedNote text="access.noTask" />}
        <div className="button-row">
          {isInterrupted && !hasEnded && (
            <button type="button" className="button" onClick={() => workflows.resume(run.id)}>
              <Play size={16} aria-hidden="true" />
              {t('workflow.resume')}
            </button>
          )}
          {isOpen && (
            <button
              type="button"
              className="button button-secondary"
              aria-disabled={isStopping}
              onClick={() => {
                if (!isStopping) workflows.stop(run.id);
              }}
            >
              <Square size={16} aria-hidden="true" />
              {t(isStopping ? 'workflow.stopping' : 'workflow.stop')}
            </button>
          )}
          {conversationId !== null && (
            <a
              className="button button-secondary"
              href={routeHref({ view: 'chat', conversation: conversationId, project: null })}
            >
              <MessageSquare size={16} aria-hidden="true" />
              {t('workflow.toConversation')}
            </a>
          )}
          {!isOpen && !hasEnded && state.workflows.some((saved) => saved.id === workflow.id) && (
            <a
              className="button button-secondary"
              href={routeHref({ view: 'workflows', page: 'start', id: workflow.id })}
            >
              <RotateCcw size={16} aria-hidden="true" />
              {t('workflow.runAgain')}
            </a>
          )}
          {!isOpen && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setIsDeleting(true)}
            >
              <Trash2 size={16} aria-hidden="true" />
              {t('workflow.runDelete')}
            </button>
          )}
        </div>
        {input !== '' && (
          <details>
            <summary>{t('workflow.shownInput')}</summary>
            <p className="message-text workflow-prompt">{input}</p>
          </details>
        )}
      </section>
      <ol className="workflow-run">
        {inOrder.map((step) => (
          <li key={step.stepId} className="panel">
            <h2>{stepName(t, workflow.steps, step.stepId)}</h2>
            <StepResult
              run={run}
              step={step}
              state={state}
              models={models}
              isInterrupted={isInterrupted}
            />
            {step.status === 'waiting_approval' && (
              <div className="suggestion" role="group" aria-labelledby={`${id}-decision`}>
                <h3 id={`${id}-decision`}>{t('workflow.decisionTitle')}</h3>
                <p>{t('workflow.decisionBody')}</p>
                <div className="button-row">
                  {!hasEnded && (
                    <button
                      type="button"
                      className="button"
                      aria-disabled={isDeciding}
                      onClick={() => decide(step, 'continue')}
                    >
                      {t('workflow.continue')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="button button-secondary"
                    aria-disabled={isDeciding}
                    onClick={() => decide(step, 'end')}
                  >
                    {t('workflow.end')}
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ol>
      {isDeleting && !isOpen && (
        <ConfirmDialog
          title={t('workflow.runDeleteTitle')}
          body={t('workflow.runDeleteBody')}
          cancel={t('reset.cancel')}
          confirm={t('workflow.runDelete')}
          onCancel={() => setIsDeleting(false)}
          onConfirm={() => {
            setIsDeleting(false);
            void workflows.removeRun(run.id).then((isDeleted) => {
              if (isDeleted) navigate({ view: 'workflows', page: 'list', id: null });
            });
          }}
        />
      )}
    </>
  );
};
