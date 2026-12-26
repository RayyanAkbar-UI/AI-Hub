import {
  AiHubError,
  chargeMatchesMode,
  ModelDescriptorSchema,
  type Capability,
  type ModelDescriptor,
  type RunMode,
  type TaskRequest,
  type UnavailableReason,
  type Uuid,
} from '@ai-hub/contracts';
import { KNOWN_PRICES, type AnswerPrice, type PriceList } from './prices.ts';
import { createFail, type Fail, type ModelProvider } from './provider.ts';

/** What a task needs from every model it names. */
export interface ModelNeeds {
  readonly mode: RunMode;
  readonly modelIds: readonly string[];
  readonly capabilities: readonly Capability[];
  readonly maxOutputTokens: number;
}

/**
 * Returns the named model or says why it cannot be used. It never returns another one, so the
 * person decides what happens next.
 */
export const requireModel = (
  models: readonly ModelDescriptor[],
  modelId: string,
  { mode, capabilities, maxOutputTokens }: Omit<ModelNeeds, 'modelIds'>,
  fail: Fail,
): ModelDescriptor => {
  const model = models.find((item) => item.id === modelId && item.mode === mode);
  if (!model) throw fail('CAPABILITY_UNAVAILABLE', 'There is no such model in this mode');
  if (model.unavailableReason === 'mode_disabled') {
    throw fail('MODE_DISABLED', `The mode "${mode}" is switched off`);
  }
  if (!model.enabled) {
    const reason = model.unavailableReason ?? 'not_verified';
    throw fail('CAPABILITY_UNAVAILABLE', 'The model is switched off', false, { reason });
  }
  const missing = capabilities.find((capability) => !model.capabilities.includes(capability));
  if (missing) {
    const details = { capability: missing };
    throw fail('CAPABILITY_UNAVAILABLE', `The model has no ${missing}`, false, details);
  }
  if (maxOutputTokens > model.maxOutputTokens) {
    throw fail('INVALID_INPUT', 'The output limit is above the limit of the model');
  }
  return model;
};

export interface ModelSource {
  /** Shown to the person, for example "Ollama". */
  readonly name: string;
  readonly mode: RunMode;
  readonly provider: ModelProvider;
  /**
   * The list of models is part of the program. Only such a source is asked while its mode is
   * switched off. Any other one might open a connection.
   */
  readonly hasFixedList?: boolean;
}

export interface SourceStatus {
  readonly name: string;
  readonly mode: RunMode;
  /** Null if the source answered. Its models can still be switched off one by one. */
  readonly unavailableReason: UnavailableReason | null;
}

export interface RegistrySnapshot {
  readonly models: readonly ModelDescriptor[];
  readonly sources: readonly SourceStatus[];
}

/** The chosen models of one task, ready for the engine. */
export interface ModelSelection {
  readonly provider: Pick<
    ModelProvider,
    'stream' | 'describeDocument' | 'planResearch' | 'planBrowser'
  >;
  readonly priceOf: (modelId: string) => AnswerPrice;
}

export interface ModelRegistry {
  /** Asks every source whose mode is on. Never throws because one of them is unavailable. */
  read(): Promise<RegistrySnapshot>;
  /** Checks mode, state, capabilities and limits of every named model, or throws AiHubError. */
  select(needs: ModelNeeds): Promise<ModelSelection>;
}

export interface ModelRegistryOptions {
  readonly sources: readonly ModelSource[];
  /** Mock alone unless told otherwise. Live is not a choice, whatever a caller passes. */
  readonly modes?: readonly Exclude<RunMode, 'live'>[];
  readonly prices?: readonly PriceList[];
  readonly newId?: () => Uuid;
}

const switchOff = (model: ModelDescriptor, reason: UnavailableReason): ModelDescriptor => ({
  ...model,
  enabled: false,
  unavailableReason: reason,
});

export const createModelRegistry = (options: ModelRegistryOptions): ModelRegistry => {
  const { sources, prices = KNOWN_PRICES } = options;
  const fail = createFail(options.newId ?? (() => crypto.randomUUID()));
  const modes = new Set<RunMode>(options.modes ?? ['mock']);
  modes.delete('live');

  const priceOf = ({ id, mode, priceVersion }: ModelDescriptor): AnswerPrice | undefined => {
    const list = prices.find((item) => item.priceVersion === priceVersion);
    const charge = list?.chargeOf(id);
    return list && charge && chargeMatchesMode(mode, charge)
      ? { priceVersion: list.priceVersion, charge }
      : undefined;
  };

  /** What the list of models says an answer costs is always what is charged for it. */
  const withPrice = (listed: ModelDescriptor): ModelDescriptor => {
    const { answerCharge: _claimed, ...model } = listed;
    const price = priceOf(model);
    if (price) return { ...model, answerCharge: price.charge };
    // An unknown price is not a price of zero.
    return model.enabled ? switchOff(model, 'missing_price') : model;
  };

  const readSource = async (source: ModelSource) => {
    const { name, mode, provider } = source;
    const isOn = modes.has(mode);
    const status = (unavailableReason: UnavailableReason | null): SourceStatus => ({
      name,
      mode,
      unavailableReason,
    });
    if (!isOn && !source.hasFixedList) {
      return { source, status: status('mode_disabled'), models: [] };
    }
    try {
      const models = ModelDescriptorSchema.array().parse(await provider.listModels());
      if (models.some((model) => model.mode !== mode)) throw new TypeError('Another mode');
      return {
        source,
        status: status(isOn ? null : 'mode_disabled'),
        models: models.map((model) => withPrice(isOn ? model : switchOff(model, 'mode_disabled'))),
      };
    } catch (error) {
      if (!isOn) return { source, status: status('mode_disabled'), models: [] };
      const isMissing = error instanceof AiHubError && error.data.code === 'CAPABILITY_UNAVAILABLE';
      return { source, status: status(isMissing ? 'not_installed' : 'not_verified'), models: [] };
    }
  };

  const readAll = async () => {
    const results = await Promise.all(sources.map(readSource));
    const count = new Map<string, number>();
    const keyOf = ({ mode, id }: ModelDescriptor): string => `${mode} ${id}`;
    for (const model of results.flatMap(({ models }) => models)) {
      count.set(keyOf(model), (count.get(keyOf(model)) ?? 0) + 1);
    }
    // With two models of one name, nobody could tell which one answers.
    return results.map((result) => ({
      ...result,
      models: result.models.map((model) =>
        model.enabled && count.get(keyOf(model)) !== 1 ? switchOff(model, 'not_verified') : model,
      ),
    }));
  };

  return {
    read: async () => {
      const results = await readAll();
      return {
        models: results.flatMap(({ models }) => models),
        sources: results.map(({ status }) => status),
      };
    },

    select: async (needs) => {
      if (!modes.has(needs.mode)) {
        throw fail('MODE_DISABLED', `The mode "${needs.mode}" is switched off`);
      }
      const results = await readAll();
      const models = results.flatMap((result) => result.models);
      const chosen = new Map(
        needs.modelIds.map((modelId) => {
          const model = requireModel(models, modelId, needs, fail);
          const provider = results.find((result) => result.models.includes(model))?.source.provider;
          const price = priceOf(model);
          if (!provider || !price) throw fail('CAPABILITY_UNAVAILABLE', 'The model has no price');
          return [modelId, { provider, price }] as const;
        }),
      );
      const requireChosen = (modelId: string) => {
        const model = chosen.get(modelId);
        if (!model) throw fail('CAPABILITY_UNAVAILABLE', 'The model was not chosen for this task');
        return model;
      };
      return {
        provider: {
          stream: (request: TaskRequest, signal, call) =>
            requireChosen(request.modelId).provider.stream(request, signal, call),
          describeDocument: async (request, ...rest) => {
            const { provider } = requireChosen(request.modelId);
            if (!provider.describeDocument) {
              throw fail('CAPABILITY_UNAVAILABLE', 'The model cannot describe a file');
            }
            return provider.describeDocument(request, ...rest);
          },
          planResearch: async (request, ...rest) => {
            const { provider } = requireChosen(request.modelId);
            if (!provider.planResearch) {
              throw fail('CAPABILITY_UNAVAILABLE', 'The model cannot plan research');
            }
            return provider.planResearch(request, ...rest);
          },
          planBrowser: async (request, ...rest) => {
            const { provider } = requireChosen(request.modelId);
            if (!provider.planBrowser) {
              throw fail('CAPABILITY_UNAVAILABLE', 'The model cannot plan a browser task');
            }
            return provider.planBrowser(request, ...rest);
          },
        },
        priceOf: (modelId) => requireChosen(modelId).price,
      };
    },
  };
};
