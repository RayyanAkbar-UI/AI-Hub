import {
  DEMO_ACTIONS,
  DEMO_STAGES,
  type DemoAction,
  type DemoStage,
  type OutputFormat,
} from '@ai-hub/contracts';
import type { Translate } from '@ai-hub/i18n';

/** A missing text for a listed code fails type checking, because the keys are derived from it. */
export const stageText = (t: Translate, code: string): string => {
  const known: DemoStage | undefined = DEMO_STAGES.find((stage) => stage === code);
  return known ? t(`stage.${known}`) : t('stage.other');
};

/** An action without a known code is shown exactly as the service described it. */
export const actionText = (t: Translate, action: string, code: string | undefined): string => {
  const known: DemoAction | undefined = DEMO_ACTIONS.find((item) => item === code);
  return known ? t(`action.${known}`) : action;
};

export const formatText = (t: Translate, format: OutputFormat): string => t(`format.${format}`);
