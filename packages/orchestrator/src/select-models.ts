import type { TaskRequest } from '@ai-hub/contracts';
import type { ModelRegistry, ModelSelection } from '@ai-hub/providers';
import { capabilitiesOf } from './plan.ts';

/**
 * Finds every model of a task in the registry. Give `priceOf` to `planTask` and `estimateTask`,
 * and both parts to `runTask`. Throws AiHubError if one model cannot do its part.
 */
export const selectModels = (
  registry: ModelRegistry,
  request: TaskRequest,
): Promise<ModelSelection> =>
  registry.select({
    mode: request.mode,
    modelIds: [request.modelId, ...(request.additionalModelIds ?? [])],
    capabilities: capabilitiesOf(request),
    maxOutputTokens: request.maxOutputTokens,
  });
