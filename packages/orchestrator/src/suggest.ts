import {
  AiHubError,
  type ModelDescriptor,
  type ModelSuggestion,
  type SuggestModelRequest,
  type TaskRequest,
} from '@ai-hub/contracts';
import { suggestModel } from '@ai-hub/providers';
import { capabilitiesOf } from './plan.ts';

/** The suggestion for a task. It chooses nothing: the request that follows names its model. */
export const suggestFor = (
  models: readonly ModelDescriptor[],
  { preference, mode, maxOutputTokens, ...task }: SuggestModelRequest,
): ModelSuggestion =>
  suggestModel(models, preference, { mode, maxOutputTokens, capabilities: capabilitiesOf(task) });

/**
 * Refuses a request whose suggestion is no longer the one that the person saw. Must run for the
 * estimate and for the start, before anything else about its models is checked, so that the page
 * learns that it has to ask again. The other model is never taken instead.
 */
export const requireSuggested = (
  models: readonly ModelDescriptor[],
  request: TaskRequest,
): void => {
  const { routePreference: preference, modelId } = request;
  if (preference === undefined) return;
  if (suggestFor(models, { ...request, preference }).modelId === modelId) return;
  throw new AiHubError({
    code: 'INVALID_INPUT',
    humanMessage: 'AI Hub now suggests another model, or none',
    requestId: crypto.randomUUID(),
    retryable: false,
    details: { reason: 'suggestion_changed' },
  });
};
