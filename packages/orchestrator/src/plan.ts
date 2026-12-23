import {
  simulatedCredits,
  type Capability,
  type Charge,
  type CouncilStage,
  type DemoAction,
  type DemoStage,
  type Estimate,
  type SimulatedCredits,
  type TaskRequest,
  type TaskType,
  type Uuid,
} from '@ai-hub/contracts';
import { FORM_DESTINATION, MOCK_PRICE_VERSION } from '@ai-hub/fixtures';
import { MOCK_ANSWER_CREDITS } from '@ai-hub/providers';

export interface PlannedAnswer {
  readonly modelId: string;
  readonly stage: CouncilStage | null;
}

/**
 * The simulated steps before the answer. Their credits pay for the simulation and not for an
 * action, so they are the same if the person denies the action or does not decide in time.
 */
export interface ToolFlow {
  readonly capability: Capability;
  readonly stages: readonly DemoStage[];
  readonly credits: SimulatedCredits;
  /** Asked before this stage. Without an approval, it and the later stages never happen. */
  readonly approval?: {
    readonly before: DemoStage;
    readonly actionCode: DemoAction;
    readonly action: string;
    readonly destination: string;
  };
}

export interface TaskPlan {
  /** One, except for a comparison and a council. */
  readonly answers: readonly PlannedAnswer[];
  readonly flow: ToolFlow | null;
  /** The most the task can cost: every answer and the tool. */
  readonly credits: SimulatedCredits;
}

/** The time one simulated answer may stay silent. */
export const SILENCE_LIMIT_SECONDS = 30;

const RENDERING = ['rendering', 'rendering', 'rendering', 'rendering'] as const;

const FLOWS: Partial<Record<TaskType, ToolFlow>> = {
  create: {
    capability: 'tools',
    stages: ['outlining', 'writing', 'building_file', 'checking_file'],
    credits: simulatedCredits(5),
  },
  research: {
    capability: 'search',
    stages: ['collecting_sources', 'reading_sources', 'writing'],
    credits: simulatedCredits(5),
  },
  agent: {
    capability: 'computer',
    stages: ['opening_page', 'reading_page', 'submitting_form'],
    credits: simulatedCredits(5),
    approval: {
      before: 'submitting_form',
      actionCode: 'submit_sample_form',
      action: 'Submit the registration form on the sample site (simulated)',
      destination: FORM_DESTINATION,
    },
  },
  code: {
    capability: 'code',
    stages: ['planning', 'writing', 'running_checks'],
    credits: simulatedCredits(5),
  },
  voice: {
    capability: 'audio_in',
    stages: ['transcribing', 'speaking'],
    credits: simulatedCredits(5),
  },
  automation: {
    capability: 'tools',
    stages: ['planning', 'running_step', 'running_step', 'running_step'],
    credits: simulatedCredits(5),
  },
};

const flowOf = ({ taskType, outputFormat }: TaskRequest): ToolFlow | null => {
  if (taskType !== 'studio') return FLOWS[taskType] ?? null;
  return outputFormat === 'video'
    ? { capability: 'video_output', stages: RENDERING, credits: simulatedCredits(20) }
    : { capability: 'image_output', stages: RENDERING, credits: simulatedCredits(10) };
};

const answersOf = ({
  taskType,
  modelId,
  additionalModelIds: others = [],
}: TaskRequest): readonly PlannedAnswer[] => {
  if (taskType === 'council') {
    return [
      { modelId, stage: 'draft' },
      { modelId: others[0] ?? modelId, stage: 'critique' },
      { modelId: others[1] ?? modelId, stage: 'synthesis' },
    ];
  }
  const models = taskType === 'compare' ? [modelId, ...others] : [modelId];
  return models.map((id) => ({ modelId: id, stage: null }));
};

export const planTask = (request: TaskRequest): TaskPlan => {
  const answers = answersOf(request);
  const flow = flowOf(request);
  const credits = simulatedCredits(answers.length * MOCK_ANSWER_CREDITS + (flow?.credits ?? 0));
  return { answers, flow, credits };
};

export const simulatedCharge = (credits: SimulatedCredits): Charge => ({
  kind: 'simulated',
  simulatedCredits: credits,
});

export interface EstimateContext {
  readonly estimateId: Uuid;
  readonly epoch: Uuid;
  readonly expiresAt: string;
}

export const estimateTask = (request: TaskRequest, context: EstimateContext): Estimate => {
  const { answers, flow, credits } = planTask(request);
  return {
    ...context,
    mode: 'mock',
    priceVersion: MOCK_PRICE_VERSION,
    worstCaseCharge: simulatedCharge(credits),
    limits: {
      maxOutputTokens: request.maxOutputTokens,
      maxSteps: answers.length + (flow?.stages.length ?? 0),
      timeoutSeconds: SILENCE_LIMIT_SECONDS,
    },
    featureFlags: [],
    breakdown: [
      ...answers.map(({ modelId, stage }) => ({
        item: 'model_output' as const,
        charge: simulatedCharge(MOCK_ANSWER_CREDITS),
        ...(answers.length > 1 && { modelId }),
        ...(stage && { stage }),
      })),
      ...(flow ? [{ item: 'tool' as const, charge: simulatedCharge(flow.credits) }] : []),
    ],
    warnings: ['simulated'],
  };
};
