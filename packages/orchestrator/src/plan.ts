import {
  AiHubError,
  chargeMatchesMode,
  simulatedCredits,
  type AnswerStage,
  type Capability,
  type Charge,
  type DemoAction,
  type DemoStage,
  type Estimate,
  type RunMode,
  type SimulatedCredits,
  type TaskRequest,
  type TaskType,
  type Uuid,
} from '@ai-hub/contracts';
import { FORM_DESTINATION } from '@ai-hub/fixtures';
import { mockPriceOf, type AnswerPrice, type ModelSelection } from '@ai-hub/providers';
import { addCharges, creditsOf, noCharge, simulatedCharge } from './charge.ts';

export interface PlannedAnswer {
  readonly modelId: string;
  readonly stage: AnswerStage | null;
  readonly price: AnswerPrice;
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
  /** One, except for a comparison, a council and a question with a review. */
  readonly answers: readonly PlannedAnswer[];
  readonly flow: ToolFlow | null;
  /** The one price list of all answers. */
  readonly priceVersion: string;
  /** The most the task can cost: every answer and the tool. */
  readonly charge: Charge;
  /** The same in simulated credits. Zero outside mock mode. */
  readonly credits: SimulatedCredits;
}

/**
 * The time one answer may stay silent. A local model first has to be loaded, and it can think
 * for a while before it writes.
 */
export const SILENCE_LIMIT_SECONDS: Readonly<Record<RunMode, number>> = {
  mock: 30,
  local: 120,
  live: 30,
};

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

/** The part of a request that says what its models must be able to do. */
export type TaskKind = Pick<TaskRequest, 'taskType' | 'outputFormat'>;

const flowOf = ({ taskType, outputFormat }: TaskKind): ToolFlow | null => {
  if (taskType !== 'studio') return FLOWS[taskType] ?? null;
  return outputFormat === 'video'
    ? { capability: 'video_output', stages: RENDERING, credits: simulatedCredits(20) }
    : { capability: 'image_output', stages: RENDERING, credits: simulatedCredits(10) };
};

const answersOf = ({
  taskType,
  modelId,
  additionalModelIds: others = [],
  reviewModelId,
}: TaskRequest): readonly Omit<PlannedAnswer, 'price'>[] => {
  if (taskType === 'council') {
    return [
      { modelId, stage: 'draft' },
      { modelId: others[0] ?? modelId, stage: 'critique' },
      { modelId: others[1] ?? modelId, stage: 'synthesis' },
    ];
  }
  const models = taskType === 'compare' ? [modelId, ...others] : [modelId];
  return [
    ...models.map((id) => ({ modelId: id, stage: null })),
    ...(reviewModelId === undefined ? [] : [{ modelId: reviewModelId, stage: 'review' as const }]),
  ];
};

const refuse = (humanMessage: string): AiHubError =>
  new AiHubError({
    code: 'CAPABILITY_UNAVAILABLE',
    humanMessage,
    requestId: crypto.randomUUID(),
    retryable: false,
    details: {},
  });

/** What every model of the task must be able to do. */
export const capabilitiesOf = (request: TaskKind): readonly Capability[] => {
  const flow = flowOf(request);
  return flow ? ['text', flow.capability] : ['text'];
};

/** Every model that the task names. Each one must be able to do its part. */
export const modelIdsOf = ({
  modelId,
  additionalModelIds = [],
  reviewModelId,
}: TaskRequest): readonly string[] => [
  modelId,
  ...additionalModelIds,
  ...(reviewModelId === undefined ? [] : [reviewModelId]),
];

/** In the contract since 2.7.0 and built in P4-01. Until then nobody gets a task that ignores them. */
const NOT_BUILT = ['instructionId', 'isTemporary'] as const;

export type PriceOf = ModelSelection['priceOf'];

const simulatedPriceOf: PriceOf = (modelId) => {
  const price = mockPriceOf(modelId);
  if (!price) throw refuse('There is no such simulated model');
  return price;
};

/**
 * Without `priceOf`, every answer has the price of its simulated model. Throws CAPABILITY_UNAVAILABLE for a
 * task that cannot run in its mode.
 */
export const planTask = (request: TaskRequest, priceOf: PriceOf = simulatedPriceOf): TaskPlan => {
  const { mode, taskType } = request;
  const flow = flowOf(request);
  const notBuilt = NOT_BUILT.find((field) => request[field] !== undefined);
  if (notBuilt) throw refuse(`"${notBuilt}" is not available yet`);
  // The tool steps are simulated. A council and a review need instructions that only a script has.
  if (mode !== 'mock' && (flow || taskType === 'council' || request.reviewModelId !== undefined)) {
    throw refuse(`"${taskType}" exists only in mock mode`);
  }
  const answers = answersOf(request).map((answer) => ({
    ...answer,
    price: priceOf(answer.modelId),
  }));
  const prices = answers.map(({ price }) => price);
  const [first] = prices;
  if (!first || prices.some(({ charge }) => !chargeMatchesMode(mode, charge))) {
    throw refuse('A model has no price for this mode');
  }
  // An estimate names one price list.
  if (prices.some(({ priceVersion }) => priceVersion !== first.priceVersion)) {
    throw refuse('The models have different price lists');
  }
  const charge = prices.reduce(
    (sum, price) => addCharges(sum, price.charge),
    flow ? simulatedCharge(flow.credits) : noCharge(first.charge),
  );
  const { priceVersion } = first;
  return { answers, flow, priceVersion, charge, credits: creditsOf(charge) };
};

export interface EstimateContext {
  readonly estimateId: Uuid;
  readonly epoch: Uuid;
  readonly expiresAt: string;
}

export const estimateTask = (
  request: TaskRequest,
  context: EstimateContext,
  priceOf?: PriceOf,
): Estimate => {
  const { answers, flow, priceVersion, charge } = planTask(request, priceOf);
  return {
    ...context,
    mode: request.mode,
    priceVersion,
    worstCaseCharge: charge,
    limits: {
      maxOutputTokens: request.maxOutputTokens,
      maxSteps: answers.length + (flow?.stages.length ?? 0),
      timeoutSeconds: SILENCE_LIMIT_SECONDS[request.mode],
    },
    featureFlags: [],
    breakdown: [
      ...answers.map(({ modelId, stage, price }) => ({
        item: 'model_output' as const,
        charge: price.charge,
        ...(answers.length > 1 && { modelId }),
        ...(stage && { stage }),
      })),
      ...(flow ? [{ item: 'tool' as const, charge: simulatedCharge(flow.credits) }] : []),
    ],
    warnings: request.mode === 'mock' ? ['simulated'] : [],
  };
};
