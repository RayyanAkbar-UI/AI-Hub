import type {
  AiHubClient,
  ModelDescriptor,
  ModelSuggestion,
  SuggestModelRequest,
} from '@ai-hub/contracts';
import { useCallback, useEffect, useState } from 'react';

export interface ShownSuggestion {
  /** Null if it could not be loaded, or if its model is not in the list. */
  readonly suggestion: ModelSuggestion | null;
  /** Another model was suggested for the same task a moment ago. */
  readonly hasChanged: boolean;
}

/**
 * The suggestion for the task on the screen, or null until there is one for exactly this kind of
 * task. It chooses nothing: the person sees the model and its cost before a start names it.
 */
export const useSuggestion = (
  client: AiHubClient,
  /** Null if the person chooses the model. */
  wanted: SuggestModelRequest | null,
  /** Reads the list again, because a new suggestion often means that the list has changed. */
  reloadModels: () => Promise<readonly ModelDescriptor[]>,
  /** Whatever else the answer depends on. */
  circumstances?: string,
): {
  readonly shown: ShownSuggestion | null;
  /** Counts the answers, so that a new one also asks for a new estimate. */
  readonly round: number;
  readonly askAgain: () => void;
} => {
  const [last, setLast] = useState<ShownSuggestion & { readonly key: string }>();
  const [round, setRound] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const key = wanted && JSON.stringify(wanted);

  useEffect(() => {
    if (key === null || !client.suggestModel) return;
    let ignore = false;
    const ask = async (): Promise<ModelSuggestion | null> => {
      const suggestion =
        (await client.suggestModel?.(JSON.parse(key) as SuggestModelRequest)) ?? null;
      const models = await reloadModels();
      const { modelId = null } = suggestion ?? {};
      const isKnown = models.some((model) => model.id === modelId && model.enabled);
      return modelId === null || isKnown ? suggestion : null;
    };
    void ask()
      .catch(() => null)
      .then((suggestion) => {
        if (ignore) return;
        setLast((before) => ({
          key,
          suggestion,
          hasChanged:
            before?.key === key &&
            before.suggestion !== null &&
            suggestion !== null &&
            before.suggestion.modelId !== suggestion.modelId,
        }));
        setRound((count) => count + 1);
      });
    return () => {
      ignore = true;
    };
  }, [client, key, reloadModels, circumstances, attempt]);

  return {
    shown: last && last.key === key ? last : null,
    round,
    askAgain: useCallback(() => setAttempt((count) => count + 1), []),
  };
};
