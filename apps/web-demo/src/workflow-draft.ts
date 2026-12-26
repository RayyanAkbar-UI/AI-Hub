import {
  orderSteps,
  type OUTPUT_FORMATS,
  WORKFLOW_LIMITS,
  WorkflowSchema,
  type ModelDescriptor,
  type PromptPart,
  type Uuid,
  type Workflow,
  type WorkflowStep,
} from '@ai-hub/contracts';
import type { Translate } from '@ai-hub/i18n';

export const STEP_KINDS = ['ask', 'compare', 'council', 'create', 'approval'] as const;
export type StepKind = (typeof STEP_KINDS)[number];
export type DocumentFormat = (typeof OUTPUT_FORMATS.create)[number];

/** A part of the instructions while it is edited. The key keeps its place on the screen. */
export type DraftPart = { readonly key: Uuid } & (
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'input' }
  /** Null until the person has chosen a step. */
  | { readonly type: 'step_result'; readonly stepId: Uuid | null }
);

/** Keeps every choice of the person, also those that the current kind does not use. */
export interface DraftStep {
  readonly id: Uuid;
  readonly kind: StepKind;
  readonly title: string;
  readonly dependsOn: readonly Uuid[];
  readonly modelId: string;
  /** The second model of a comparison, or the one for the critique. */
  readonly secondId: string;
  /** The third model of a comparison. */
  readonly thirdId: string | null;
  readonly synthesisId: string;
  readonly reviewModelId: string | null;
  readonly format: DocumentFormat;
  readonly prompt: readonly DraftPart[];
}

/** A workflow while it is edited. Unlike a stored one, it may have faults. */
export interface WorkflowDraft {
  readonly id: Uuid;
  readonly title: string;
  readonly steps: readonly DraftStep[];
  readonly createdAt: string | null;
  /** `updatedAt` of the stored version that it began with. Null for a new one. */
  readonly basedOn: string | null;
}

const newId = (): Uuid => crypto.randomUUID();

export const newPart = (part: PromptPart | { type: 'step_result'; stepId: null }): DraftPart => ({
  key: newId(),
  ...part,
});

export const newStep = (
  models: readonly ModelDescriptor[],
  dependsOn: readonly Uuid[] = [],
): DraftStep => {
  const [first = '', second = first] = models.filter(({ enabled }) => enabled).map(({ id }) => id);
  return {
    id: newId(),
    kind: 'ask',
    title: '',
    dependsOn,
    modelId: first,
    secondId: second,
    thirdId: null,
    synthesisId: first,
    reviewModelId: null,
    format: 'docx',
    prompt: [{ key: newId(), type: 'text', text: '' }],
  };
};

export const newDraft = (models: readonly ModelDescriptor[]): WorkflowDraft => ({
  id: newId(),
  title: '',
  steps: [newStep(models)],
  createdAt: null,
  basedOn: null,
});

/** The prepared example, in the language on the screen. */
export const exampleDraft = (t: Translate, models: readonly ModelDescriptor[]): WorkflowDraft => {
  const ideas = newStep(models);
  const advice = newStep(models, [ideas.id]);
  const check = newStep(models, [advice.id]);
  const proposal = newStep(models, [advice.id, check.id]);
  const text = (value: string): DraftPart => newPart({ type: 'text', text: value });
  const resultOf = ({ id }: DraftStep): DraftPart => newPart({ type: 'step_result', stepId: id });
  return {
    ...newDraft(models),
    title: t('workflow.exampleName'),
    steps: [
      {
        ...ideas,
        title: t('workflow.exampleStep1'),
        prompt: [text(t('workflow.exampleText1')), newPart({ type: 'input' })],
      },
      {
        ...advice,
        kind: 'council',
        title: t('workflow.exampleStep2'),
        prompt: [text(t('workflow.exampleText2')), resultOf(ideas)],
      },
      { ...check, kind: 'approval', title: t('workflow.exampleStep3') },
      {
        ...proposal,
        kind: 'create',
        title: t('workflow.exampleStep4'),
        prompt: [text(t('workflow.exampleText4')), resultOf(advice)],
      },
    ],
  };
};

export const draftOf = (
  { id, title, steps, createdAt, updatedAt }: Workflow,
  models: readonly ModelDescriptor[],
): WorkflowDraft => ({
  id,
  title,
  createdAt,
  basedOn: updatedAt,
  steps: steps.map((step): DraftStep => {
    const base = { ...newStep(models), id: step.id, title: step.title, dependsOn: step.dependsOn };
    if (step.kind === 'approval') return { ...base, kind: 'approval' };
    const { taskType, modelId, reviewModelId, outputFormat, prompt } = step;
    const [second = taskType === 'council' ? modelId : base.secondId, other] =
      step.additionalModelIds ?? [];
    return {
      ...base,
      kind: taskType,
      modelId,
      secondId: second,
      thirdId: taskType === 'compare' ? (other ?? null) : null,
      synthesisId: taskType === 'council' ? (other ?? modelId) : modelId,
      reviewModelId: reviewModelId ?? null,
      format: outputFormat ?? base.format,
      prompt: prompt.map(newPart),
    };
  }),
});

const storedStep = (step: DraftStep): WorkflowStep => {
  const { id, kind, dependsOn, modelId, secondId, thirdId, synthesisId, reviewModelId } = step;
  const base = { id, title: step.title.trim(), dependsOn: [...dependsOn] };
  if (kind === 'approval') return { ...base, kind };
  return {
    ...base,
    kind: 'task',
    taskType: kind,
    modelId,
    ...(kind === 'compare' && {
      additionalModelIds: [secondId, ...(thirdId === null ? [] : [thirdId])],
    }),
    ...(kind === 'council' && { additionalModelIds: [secondId, synthesisId] }),
    ...(kind === 'ask' && reviewModelId !== null && { reviewModelId }),
    ...(kind === 'create' && { outputFormat: step.format }),
    prompt: step.prompt.flatMap((part): PromptPart[] => {
      if (part.type === 'input') return [{ type: 'input' }];
      if (part.type === 'step_result') {
        return part.stepId === null ? [] : [{ type: 'step_result', stepId: part.stepId }];
      }
      // An empty field says nothing, so nothing is lost without it.
      const text = part.text.trim();
      return text === '' ? [] : [{ type: 'text', text }];
    }),
  };
};

/** What can be stored, or null if the contract refuses it. */
export const workflowOf = (draft: WorkflowDraft, now: string): Workflow | null => {
  const parsed = WorkflowSchema.safeParse({
    id: draft.id,
    title: draft.title.trim(),
    steps: draft.steps.map(storedStep),
    createdAt: draft.createdAt ?? now,
    updatedAt: now,
  });
  return parsed.success ? parsed.data : null;
};

export type Fault =
  | {
      readonly code:
        | 'name'
        | 'stepTitle'
        | 'text'
        | 'long'
        | 'same'
        | 'review'
        | 'model'
        | 'missing'
        | 'choose'
        | 'noResult'
        | 'other';
    }
  | { readonly code: 'notWaited'; readonly number: number }
  /** The numbers of the steps, each waiting for the next one and the last for the first. */
  | { readonly code: 'circle'; readonly numbers: readonly number[] };

export interface PlacedFault {
  /** Null if it is not about one step. */
  readonly stepId: Uuid | null;
  readonly fault: Fault;
}

const modelsIn = (step: DraftStep): readonly string[] => {
  const { kind, modelId, secondId, thirdId, synthesisId, reviewModelId } = step;
  switch (kind) {
    case 'ask':
      return reviewModelId === null ? [modelId] : [modelId, reviewModelId];
    case 'compare':
      return thirdId === null ? [modelId, secondId] : [modelId, secondId, thirdId];
    case 'council':
      return [modelId, secondId, synthesisId];
    case 'create':
      return [modelId];
    case 'approval':
      return [];
  }
};

/** Follows steps that cannot be ordered until one comes again. */
const circleIn = (steps: readonly DraftStep[]): readonly number[] | null => {
  const byId = new Map(steps.map((step) => [step.id, step]));
  // Removed steps are a fault of their own.
  const known = steps.map((step) => ({
    ...step,
    dependsOn: step.dependsOn.filter((id) => byId.has(id) && id !== step.id),
  }));
  if (orderSteps(known.map(storedStep))) return null;
  const waiting = new Map(known.map((step) => [step.id, step]));
  for (let changed = true; changed;) {
    changed = false;
    for (const [id, { dependsOn }] of waiting) {
      if (dependsOn.some((other) => waiting.has(other))) continue;
      waiting.delete(id);
      changed = true;
    }
  }
  const path: Uuid[] = [];
  let [next] = waiting.keys();
  while (next !== undefined && !path.includes(next)) {
    path.push(next);
    next = waiting.get(next)?.dependsOn.find((other) => waiting.has(other));
  }
  return path
    .slice(path.findIndex((id) => id === next))
    .map((id) => steps.findIndex((step) => step.id === id) + 1);
};

const faultsOfStep = (
  step: DraftStep,
  steps: readonly DraftStep[],
  models: readonly ModelDescriptor[],
): readonly Fault[] => {
  const faults: Fault[] = [];
  const isKnown = (id: Uuid): boolean => steps.some((other) => other.id === id);
  if (step.title.trim() === '') faults.push({ code: 'stepTitle' });
  const results =
    step.kind === 'approval' ? [] : step.prompt.filter((p) => p.type === 'step_result');
  if (
    step.dependsOn.some((id) => !isKnown(id)) ||
    results.some(({ stepId }) => stepId !== null && !isKnown(stepId))
  ) {
    faults.push({ code: 'missing' });
  }
  if (step.kind === 'approval') return faults;

  const texts = step.prompt.flatMap((part) => (part.type === 'text' ? part.text.trim() : []));
  const length = texts.reduce((sum, text) => sum + text.length, 0);
  if (length === 0) faults.push({ code: 'text' });
  if (length > WORKFLOW_LIMITS.promptChars) faults.push({ code: 'long' });
  if (results.some(({ stepId }) => stepId === null)) faults.push({ code: 'choose' });
  for (const { stepId } of results) {
    const index = steps.findIndex(({ id }) => id === stepId);
    const source = steps[index];
    if (!source) continue;
    if (source.kind === 'compare' || source.kind === 'approval') faults.push({ code: 'noResult' });
    else if (!step.dependsOn.includes(source.id)) {
      faults.push({ code: 'notWaited', number: index + 1 });
    }
  }

  const chosen = modelsIn(step);
  // Without the list, nobody can tell. The check before a start tells it later.
  if (
    models.length > 0 &&
    chosen.some((id) => !models.some((model) => model.id === id && model.enabled))
  ) {
    faults.push({ code: 'model' });
  }
  if (step.kind === 'compare' && new Set(chosen).size < chosen.length)
    faults.push({ code: 'same' });
  if (step.kind === 'ask' && step.reviewModelId === step.modelId) faults.push({ code: 'review' });
  return faults;
};

/** Everything that keeps the draft from being stored, in the order of the screen. */
export const faultsOf = (
  draft: WorkflowDraft,
  models: readonly ModelDescriptor[],
): readonly PlacedFault[] => {
  const { steps } = draft;
  const circle = circleIn(steps);
  const faults: PlacedFault[] = [
    ...(draft.title.trim() === '' ? [{ stepId: null, fault: { code: 'name' } } as const] : []),
    ...(circle ? [{ stepId: null, fault: { code: 'circle', numbers: circle } } as const] : []),
    ...steps.flatMap((step) =>
      faultsOfStep(step, steps, models).map((fault) => ({ stepId: step.id, fault })),
    ),
  ];
  if (faults.length === 0 && !workflowOf(draft, new Date(0).toISOString())) {
    return [{ stepId: null, fault: { code: 'other' } }];
  }
  return faults;
};

/** Faults that come from choices. The others are only fields that are still empty. */
export const isShownAtOnce = ({ fault }: PlacedFault): boolean =>
  !['name', 'stepTitle', 'text', 'choose'].includes(fault.code);

export const faultText = (t: Translate, fault: Fault): string => {
  switch (fault.code) {
    case 'name':
      return t('workflow.faultName');
    case 'stepTitle':
      return t('workflow.faultStepTitle');
    case 'text':
      return t('workflow.faultText');
    case 'long':
      return t('workflow.faultLong', { limit: WORKFLOW_LIMITS.promptChars });
    case 'same':
      return t('workflow.faultSame');
    case 'review':
      return t('workflow.faultReview');
    case 'model':
      return t('workflow.faultModel');
    case 'missing':
      return t('workflow.faultMissing');
    case 'choose':
      return t('workflow.faultChoose');
    case 'noResult':
      return t('workflow.faultNoResult');
    case 'notWaited':
      return t('workflow.faultNotWaited', { number: fault.number });
    case 'circle':
      return t('workflow.faultCircle', { steps: fault.numbers.join(' → ') });
    case 'other':
      return t('workflow.faultOther');
  }
};
