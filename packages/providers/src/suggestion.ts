import type {
  Charge,
  ModelDescriptor,
  ModelSuggestion,
  ModelTier,
  RoutePreference,
} from '@ai-hub/contracts';
import type { ModelNeeds } from './registry.ts';

const amountOf = (charge: Charge): number =>
  charge.kind === 'simulated' ? charge.simulatedCredits : charge.amountMicroIdr;

interface Priced extends ModelDescriptor {
  readonly tier: ModelTier;
  readonly answerCharge: Charge;
}

/** Someone has to have classified the model and named its price, or nobody can compare it. */
const isPriced = (model: ModelDescriptor): model is Priced =>
  model.tier !== undefined && model.answerCharge !== undefined;

/** The order of two IDs does not depend on a language, so it is the same on every computer. */
const byCostThenId = (a: Priced, b: Priced): number =>
  amountOf(a.answerCharge) - amountOf(b.answerCharge) || (a.id < b.id ? -1 : 1);

/**
 * The cheapest model that can do the task: of all models for `economy`, and otherwise of the named
 * tier. A tier without one gives no suggestion, never a model of another tier (ADR-019). The same
 * models give the same suggestion in any order.
 */
export const suggestModel = (
  models: readonly ModelDescriptor[],
  preference: RoutePreference,
  { mode, capabilities, maxOutputTokens }: Omit<ModelNeeds, 'modelIds'>,
): ModelSuggestion => {
  const capable = models
    .filter(isPriced)
    .filter(
      (model) =>
        model.enabled &&
        model.mode === mode &&
        model.maxOutputTokens >= maxOutputTokens &&
        capabilities.every((capability) => model.capabilities.includes(capability)),
    )
    .sort(byCostThenId);
  const isOfAll = preference === 'economy';
  const cheapest = isOfAll ? capable[0] : capable.find(({ tier }) => tier === preference);
  const none = capable.length === 0 ? 'none_capable' : 'none_in_tier';
  return {
    preference,
    modelId: cheapest?.id ?? null,
    reason: cheapest ? (isOfAll ? 'lowest_cost' : 'lowest_cost_in_tier') : none,
    answerCharge: cheapest?.answerCharge ?? null,
    capableModels: capable.length,
  };
};
