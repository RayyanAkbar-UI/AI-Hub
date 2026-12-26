import type {
  Charge,
  LanguagePreference,
  ModelDescriptor,
  RunMode,
  TaskRequest,
  Uuid,
} from '@ai-hub/contracts';
import type { TaskStep } from './prompt.ts';

/** The same as for a question on the task page. */
const MAX_OUTPUT_TOKENS = 512;

/** Every model that a step asks, in the order of the answers. A council asks one three times. */
export const modelIdsOf = ({
  taskType,
  modelId,
  additionalModelIds: others = [],
  reviewModelId,
}: TaskStep): readonly string[] => {
  if (taskType === 'council') return [modelId, others[0] ?? modelId, others[1] ?? modelId];
  return [modelId, ...others, ...(reviewModelId === undefined ? [] : [reviewModelId])];
};

/** No more than every model of the step can write. The service refuses a model it does not know. */
export const outputLimitOf = (step: TaskStep, models: readonly ModelDescriptor[]): number => {
  const ids = modelIdsOf(step);
  return Math.min(
    MAX_OUTPUT_TOKENS,
    ...models.filter(({ id }) => ids.includes(id)).map((model) => model.maxOutputTokens),
  );
};

/** An ordinary task. It uses no project, notes, files or instructions, and allows no action. */
export const requestOf = (
  step: TaskStep,
  parts: {
    readonly clientRequestId: Uuid;
    /** Null for the first task, which begins the conversation. */
    readonly conversationId: Uuid | null;
    readonly mode: RunMode;
    readonly prompt: string;
    readonly maxCharge: Charge;
    readonly maxOutputTokens: number;
    readonly language: LanguagePreference;
  },
): TaskRequest => {
  const { conversationId, ...rest } = parts;
  const { taskType, modelId, additionalModelIds, reviewModelId, outputFormat } = step;
  return {
    ...rest,
    ...(conversationId !== null && { conversationId }),
    modelId,
    ...(additionalModelIds && { additionalModelIds }),
    ...(reviewModelId !== undefined && { reviewModelId }),
    taskType,
    attachmentIds: [],
    ...(outputFormat && { outputFormat }),
    memoryScope: 'none',
    toolPolicy: {
      // Only for the steps in which a file is made. Nothing in it leaves AI Hub.
      allowedCapabilities: taskType === 'create' ? ['tools'] : [],
      requireApproval: true,
    },
  };
};
