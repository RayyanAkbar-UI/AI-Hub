import {
  AiHubError,
  DEMO_SAMPLES,
  OUTPUT_FORMATS,
  simulatedCredits,
  type AiHubClient,
  type Capability,
  type Charge,
  type DemoSample,
  type Estimate,
  type LocalState,
  type Locale,
  type MediaOptions,
  type ModelDescriptor,
  type OutputFormat,
  type RoutePreference,
  type RunMode,
  type SimulatedCredits,
  type TaskRequest,
  type TaskType,
  type Uuid,
} from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import type { TaskView } from './route.ts';

export const MAX_OUTPUT_TOKENS = 512;

export const VIEW_TASK: Readonly<Record<TaskView, TaskType>> = {
  chat: 'ask',
  research: 'research',
  documents: 'create',
  studio: 'studio',
  developer: 'code',
  agent: 'agent',
  voice: 'voice',
  automation: 'automation',
};

/** The chat view also has the two ways to ask several models. */
export const viewOfTask = (taskType: TaskType): TaskView =>
  (Object.keys(VIEW_TASK) as TaskView[]).find((view) => VIEW_TASK[view] === taskType) ?? 'chat';

export const SAMPLE_TASK: Readonly<Record<DemoSample, TaskType>> = {
  study_plan: 'ask',
  sales_report: 'create',
  cost_comparison: 'compare',
  earlier_opening: 'council',
  coffee_habits: 'research',
  tasting_poster: 'studio',
  event_form: 'agent',
  monday_summary: 'automation',
  insufficient_credits: 'ask',
};

/** The tools that a task may use. Everything that is not named here is refused. */
const capabilitiesOf = (taskType: TaskType, format: OutputFormat | null): Capability[] => {
  switch (taskType) {
    case 'create':
    case 'automation':
      return ['tools'];
    case 'research':
      return ['search'];
    case 'studio':
      return [
        format === 'video' ? 'video_output' : format === 'audio' ? 'audio_out' : 'image_output',
      ];
    case 'agent':
      return ['computer'];
    case 'code':
      return ['code'];
    case 'voice':
      return ['audio_in', 'audio_out'];
    case 'ask':
    case 'compare':
    case 'council':
      return [];
  }
};

export const formatsOf = (taskType: TaskType): readonly OutputFormat[] =>
  taskType === 'create' || taskType === 'studio' ? OUTPUT_FORMATS[taskType] : [];

export const samplePrompts = (sample: DemoSample): readonly string[] =>
  (['id', 'en'] as const).map((locale) => createTranslator(locale)(`sample.${sample}`));

/** The prepared task with exactly this prompt, in either language. A changed prompt has none. */
export const findSample = (prompt: string, taskType: TaskType): DemoSample | undefined =>
  DEMO_SAMPLES.find(
    (sample) => SAMPLE_TASK[sample] === taskType && samplePrompts(sample).includes(prompt.trim()),
  );

/**
 * The model for the next task, or the reason why there is none. Only a person who has chosen
 * nothing gets a default. A choice that is not available stays visible and is never replaced.
 */
export const chosenModel = (
  models: readonly ModelDescriptor[],
  chosenId: string | null,
): { readonly model: ModelDescriptor | undefined; readonly isBlocked: boolean } => {
  const model = models.find(({ id, enabled }) => (chosenId === null ? enabled : id === chosenId));
  return model?.enabled
    ? { model, isBlocked: false }
    : { model: undefined, isBlocked: models.length > 0 };
};

/** AI Hub names another model for the preference by now, or none. Nothing was started. */
export const isSuggestionChanged = (error: unknown): boolean =>
  error instanceof AiHubError && error.data.details.reason === 'suggestion_changed';

export const isBrowserMissing = (error: unknown): boolean =>
  error instanceof AiHubError && error.data.details.reason === 'browser_not_installed';

/** Choices on the screen that are not part of the stored draft. */
export interface TaskOptions {
  readonly taskType: TaskType;
  readonly conversationId: Uuid | null;
  readonly projectId: Uuid | null;
  /** compare: the second model and the third, if there is one. council: the models of the critique and the synthesis. */
  readonly additionalModelIds: readonly string[];
  /** The model that AI Hub suggested and the person saw. Absent if the person chose one. */
  readonly suggested?: { readonly modelId: string; readonly preference: RoutePreference } | null;
  /** Checks the answer. Only for a question to one model. */
  readonly reviewModelId?: string | null;
  readonly outputFormat: OutputFormat | null;
  /** Number and shape, or length. Only for a format of the task type `studio`. */
  readonly media?: MediaOptions | undefined;
  /** A sample file. */
  readonly attachmentId: Uuid | null;
  /** Files of the project that the person has chosen one by one. */
  readonly fileIds?: readonly Uuid[];
  readonly useNotes: boolean;
  /** Custom instructions. Shown with their name before every start. */
  readonly instructionId?: Uuid | null;
  /** Of the state in which the person has chosen the notes, files and instructions. */
  readonly memoryRevision?: number;
  /** Belongs to the temporary chat of this page. Nothing of it is stored. */
  readonly isTemporary?: boolean;
}

export const buildRequest = ({
  mode,
  prompt,
  model,
  options,
  state,
  uiLocale,
  questionId,
  parentId,
  maxCredits = state.simulatedCreditBalance,
}: {
  readonly mode: RunMode;
  readonly prompt: string;
  readonly model: ModelDescriptor;
  readonly options: TaskOptions;
  readonly state: LocalState;
  readonly uiLocale: Locale;
  readonly questionId?: Uuid;
  /** The message that a new question follows. Left out while only the cost is asked for. */
  readonly parentId?: Uuid | null;
  /** The most that the person has accepted. Without it, everything that is left. */
  readonly maxCredits?: SimulatedCredits;
}): TaskRequest => {
  const { taskType, conversationId, projectId, additionalModelIds, outputFormat } = options;
  const demoSample = findSample(prompt, taskType);
  const {
    attachmentId,
    fileIds = [],
    useNotes,
    instructionId,
    memoryRevision,
    isTemporary,
    suggested,
    reviewModelId,
    media,
  } = options;
  const severalModels = taskType === 'compare' || taskType === 'council';
  return {
    clientRequestId: crypto.randomUUID(),
    ...(projectId && { projectId }),
    ...(conversationId && { conversationId }),
    ...(questionId && { questionId }),
    ...(conversationId && !questionId && parentId !== undefined && { parentId }),
    modelId: model.id,
    ...(severalModels &&
      additionalModelIds.length > 0 && { additionalModelIds: [...additionalModelIds] }),
    ...(taskType === 'ask' && reviewModelId && { reviewModelId }),
    ...(suggested && { routePreference: suggested.preference }),
    mode,
    taskType,
    prompt,
    ...(demoSample && { demoSample }),
    attachmentIds: [...(attachmentId ? [attachmentId] : []), ...fileIds],
    ...(outputFormat && { outputFormat }),
    ...(media && { media }),
    memoryScope: useNotes ? 'project' : 'none',
    // Never of a newer state, so that a task never uses data under a consent nobody saw.
    ...((useNotes || fileIds.length > 0 || instructionId) &&
      memoryRevision !== undefined && { memoryRevision }),
    ...(instructionId && { instructionId }),
    ...(isTemporary && { isTemporary }),
    maxCharge: { kind: 'simulated', simulatedCredits: maxCredits },
    // A suggestion was made for this length, so it must not change with the model.
    maxOutputTokens: suggested
      ? MAX_OUTPUT_TOKENS
      : Math.min(MAX_OUTPUT_TOKENS, model.maxOutputTokens),
    toolPolicy: {
      allowedCapabilities: capabilitiesOf(taskType, outputFormat),
      requireApproval: true,
    },
    language: { uiLocale, responseLanguage: 'auto' },
  };
};

export const simulatedAmount = (charge: Charge): SimulatedCredits =>
  charge.kind === 'simulated' ? charge.simulatedCredits : simulatedCredits(0);

/**
 * The estimate for a start. The request carries the accepted cost as its limit, so the service
 * refuses to spend more. If the task costs more, or no cost was shown, nothing is accepted yet.
 */
export const quoteTask = async (
  client: Pick<AiHubClient, 'estimate'>,
  {
    epoch,
    accepted,
    task,
  }: {
    readonly epoch: Uuid;
    readonly accepted: SimulatedCredits | null;
    readonly task: Omit<Parameters<typeof buildRequest>[0], 'maxCredits'>;
  },
): Promise<{
  readonly request: TaskRequest;
  readonly estimate: Estimate;
  readonly isAccepted: boolean;
}> => {
  const request = buildRequest({ ...task, ...(accepted !== null && { maxCredits: accepted }) });
  const estimate = await client.estimate({ request, epoch }).catch((error: unknown) => {
    // Refused at the accepted cost. Without that limit, the estimate names the real cost.
    const isLimit = error instanceof AiHubError && error.data.code === 'QUOTA_EXCEEDED';
    if (!isLimit || accepted === null) throw error;
    return client.estimate({ request: buildRequest(task), epoch });
  });
  return {
    request,
    estimate,
    isAccepted: accepted !== null && simulatedAmount(estimate.worstCaseCharge) <= accepted,
  };
};
