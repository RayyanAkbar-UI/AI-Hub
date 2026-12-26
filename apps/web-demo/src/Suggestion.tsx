import {
  ModelTierSchema,
  type ModelDescriptor,
  type ModelSuggestion,
  type RoutePreference,
} from '@ai-hub/contracts';
import type { Translate } from '@ai-hub/i18n';
import { CircleAlert, RotateCcw } from 'lucide-react';
import { useId, useRef } from 'react';
import { usePreferences } from './preferences.tsx';
import { SegmentedChoice } from './Segmented.tsx';
import { simulatedAmount } from './task-request.ts';
import type { ShownSuggestion } from './use-suggestion.ts';

/** `manual`: the person chooses the model, as everywhere without suggestions. */
export type ModelChoice = RoutePreference | 'manual';

export const ModelChoiceControl = ({
  value,
  disabled,
  onChange,
}: {
  readonly value: ModelChoice;
  readonly disabled: boolean;
  readonly onChange: (value: ModelChoice) => void;
}) => {
  const { t } = usePreferences();
  return (
    <SegmentedChoice<ModelChoice>
      legend={t('suggestion.legend')}
      showLegend
      disabled={disabled}
      options={[
        { value: 'manual', label: t('suggestion.manual') },
        ...ModelTierSchema.options.map((tier) => ({ value: tier, label: t(`tier.${tier}`) })),
      ]}
      value={value}
      onChange={onChange}
    />
  );
};

const reasonText = (
  t: Translate,
  { reason, preference, capableModels }: ModelSuggestion,
): string => {
  const tier = t(`tier.${preference}`);
  switch (reason) {
    case 'lowest_cost':
      return t('suggestion.lowestCost', { count: capableModels });
    case 'lowest_cost_in_tier':
      return t('suggestion.lowestCostInTier', { tier });
    case 'none_capable':
      return t('suggestion.noneCapable');
    case 'none_in_tier':
      return t('suggestion.noneInTier', { tier });
  }
};

/** Which model AI Hub suggests, why, and what it costs. Or why there is none, and what to do. */
export const SuggestionBox = ({
  shown,
  models,
  isRefused,
  disabled,
  onAskAgain,
}: {
  readonly shown: ShownSuggestion | null;
  readonly models: readonly ModelDescriptor[];
  /** The service suggests something else by now, although it was asked again. */
  readonly isRefused: boolean;
  readonly disabled: boolean;
  readonly onAskAgain: () => void;
}) => {
  const { t } = usePreferences();
  const id = useId();
  const box = useRef<HTMLElement>(null);
  const suggestion = shown?.suggestion ?? null;
  const model = models.find((one) => one.id === suggestion?.modelId);
  const isMissing = shown !== null && !model;
  return (
    <section ref={box} className="suggestion" aria-labelledby={`${id}-title`} tabIndex={-1}>
      <h2 id={`${id}-title`}>{t('suggestion.title')}</h2>
      <div className="suggestion-body" aria-live="polite">
        {!shown && <p>{t('suggestion.loading')}</p>}
        {(isRefused || shown?.hasChanged) && (
          <p className="warning">
            <CircleAlert size={20} aria-hidden="true" />
            {t('suggestion.changed')}
          </p>
        )}
        {suggestion && model && (
          <>
            <p>
              <strong>{model.displayName}</strong>
              {model.tier && <span className="badge badge-neutral">{t(`tier.${model.tier}`)}</span>}
            </p>
            <p>{reasonText(t, suggestion)}</p>
            {suggestion.answerCharge && (
              <p>{t('suggestion.cost', { credits: simulatedAmount(suggestion.answerCharge) })}</p>
            )}
            <p className="helper">{t('suggestion.sampleNote')}</p>
          </>
        )}
        {isMissing && (
          <p className="warning">
            <CircleAlert size={20} aria-hidden="true" />
            {suggestion ? reasonText(t, suggestion) : t('suggestion.failed')}
          </p>
        )}
      </div>
      {(isMissing || isRefused) && (
        <button
          type="button"
          className="button button-secondary"
          disabled={disabled}
          onClick={() => {
            // The button leaves with the answer, and the focus would be lost with it.
            box.current?.focus();
            onAskAgain();
          }}
        >
          <RotateCcw size={16} aria-hidden="true" />
          {t('suggestion.retry')}
        </button>
      )}
    </section>
  );
};
