import {
  AiHubError,
  orderSteps,
  type AiHubClient,
  type Charge,
  type ErrorCode,
  type LanguagePreference,
  type Uuid,
  type Workflow,
} from '@ai-hub/contracts';
import { addCharges, anyCharge, kindOf, noCharge } from './charge.ts';
import { cutLabels, longestPrompt, previewPrompt } from './prompt.ts';
import { modelIdsOf, outputLimitOf, requestOf } from './request.ts';

export interface DryStep {
  readonly stepId: Uuid;
  readonly kind: 'task' | 'approval';
  /** Every model that the step asks, in the order of its answers. Empty for a stop. */
  readonly modelIds: readonly string[];
  /** With the results of other steps left open. Null for a stop. */
  readonly prompt: string | null;
  readonly isInputCut: boolean;
  /** The most that the step costs. Null if it could not be known. A stop costs nothing. */
  readonly charge: Charge | null;
  /** Why the cost is not known. */
  readonly errorCode: ErrorCode | null;
}

export interface DryRun {
  /** In the order in which they will run. */
  readonly steps: readonly DryStep[];
  /** The most that all steps with a known cost cost together. */
  readonly knownCharge: Charge;
  /** Steps whose cost could not be known. If there is one, `knownCharge` is not the whole cost. */
  readonly unknownSteps: readonly Uuid[];
}

/** Asks what every step costs at most. It starts, stores and reserves nothing. */
export const estimateWorkflow = async (options: {
  readonly client: AiHubClient;
  readonly workflow: Workflow;
  readonly input: string;
  readonly epoch: Uuid;
  readonly language: LanguagePreference;
  readonly newId: () => Uuid;
}): Promise<DryRun> => {
  const { client, workflow, input, epoch, language, newId } = options;
  const kind = kindOf(client.mode);
  const models = await client.listModels();

  const steps: DryStep[] = [];
  for (const step of orderSteps(workflow.steps) ?? []) {
    if (step.kind === 'approval') {
      steps.push({
        stepId: step.id,
        kind: 'approval',
        modelIds: [],
        prompt: null,
        isInputCut: false,
        charge: noCharge(kind),
        errorCode: null,
      });
      continue;
    }
    const prompt = previewPrompt(workflow, step, input);
    const request = requestOf(step, {
      clientRequestId: newId(),
      conversationId: null,
      mode: client.mode,
      prompt: longestPrompt(workflow, step, input),
      maxCharge: anyCharge(kind),
      maxOutputTokens: outputLimitOf(step, models),
      language,
    });
    let charge: Charge | null = null;
    let errorCode: ErrorCode | null = null;
    try {
      charge = (await client.estimate({ request, epoch })).worstCaseCharge;
    } catch (error) {
      // The state on the screen is gone, so no answer would fit it.
      if (!(error instanceof AiHubError) || error.data.code === 'STATE_RESET') throw error;
      errorCode = error.data.code;
    }
    steps.push({
      stepId: step.id,
      kind: 'task',
      modelIds: modelIdsOf(step),
      prompt,
      isInputCut: cutLabels(prompt).includes('input'),
      charge,
      errorCode,
    });
  }
  return {
    steps,
    knownCharge: steps.reduce(
      (sum, { charge }) => (charge ? addCharges(sum, charge) : sum),
      noCharge(kind),
    ),
    unknownSteps: steps.flatMap(({ stepId, charge }) => (charge ? [] : [stepId])),
  };
};
