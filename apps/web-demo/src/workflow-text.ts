import type { ModelDescriptor, StepRun, Uuid, WorkflowRun, WorkflowStep } from '@ai-hub/contracts';
import { ERROR_MESSAGE_KEYS, type Translate } from '@ai-hub/i18n';
import type { StepKind } from './workflow-draft.ts';

export const kindOf = (step: WorkflowStep): StepKind =>
  step.kind === 'approval' ? 'approval' : step.taskType;

const KIND_KEYS = {
  ask: 'workflow.kindAsk',
  compare: 'workflow.kindCompare',
  council: 'workflow.kindCouncil',
  create: 'workflow.kindCreate',
  approval: 'workflow.kindApproval',
} as const satisfies Record<StepKind, string>;

export const kindText = (t: Translate, kind: StepKind): string => t(KIND_KEYS[kind]);

const STATUS_KEYS = {
  pending: 'workflow.statusPending',
  running: 'workflow.statusRunning',
  waiting_approval: 'workflow.statusWaiting',
  completed: 'workflow.statusCompleted',
  failed: 'workflow.statusFailed',
  skipped: 'workflow.statusSkipped',
  cancelled: 'workflow.statusCancelled',
} as const satisfies Record<StepRun['status'] | WorkflowRun['status'], string>;

export const statusText = (t: Translate, status: keyof typeof STATUS_KEYS): string =>
  t(STATUS_KEYS[status]);

/** Why a step failed. The same code can mean something else in a workflow than for a question. */
export const failureText = (
  t: Translate,
  { errorCode, request }: StepRun,
  hasEnded: boolean,
): string | null => {
  switch (errorCode) {
    case null:
      return null;
    case 'QUOTA_EXCEEDED':
      // Only the service refuses a request. Without one, the accepted amount was the limit.
      return t(request ? 'workflow.failedCredits' : 'workflow.failedAccepted');
    // A step uses nothing of a project, so no consent can be the reason.
    case 'FORBIDDEN':
      return t(hasEnded ? 'reason.accessEnded' : 'error.unexpected');
    case 'VALIDATION_FAILED':
      return t('workflow.failedResult');
    case 'UNKNOWN_USAGE':
      return t('workflow.failedUnknown');
    default:
      return t(ERROR_MESSAGE_KEYS[errorCode]);
  }
};

/** With the number that the step has in the editor and in the instructions. */
export const stepName = (
  t: Translate,
  steps: readonly { readonly id: Uuid; readonly title: string }[],
  id: Uuid,
): string => {
  const index = steps.findIndex((step) => step.id === id);
  const title = steps[index]?.title.trim();
  if (index < 0) return t('workflow.removedStep');
  return title
    ? t('workflow.stepNamed', { number: index + 1, title })
    : t('workflow.stepNumber', { number: index + 1 });
};

/** The names that the contract gives to data in a prompt, in the language on the screen. */
export const cutText = (t: Translate, labels: readonly string[]): string =>
  labels
    .map((label) => {
      const number = /^step (\d+)$/.exec(label)?.[1];
      return number === undefined
        ? t('workflow.shownInput')
        : t('workflow.stepNumber', { number: Number(number) });
    })
    .join(', ');

export const modelNames = (models: readonly ModelDescriptor[], ids: readonly string[]): string =>
  ids.map((id) => models.find((model) => model.id === id)?.displayName ?? id).join(', ');
