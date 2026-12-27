import type {
  BrowserAction,
  BrowserPlanStep,
  BrowserStepResult,
  SourceCheck,
} from '@ai-hub/contracts';
import type { Translate } from '@ai-hub/i18n';
import { plainText } from './plain-text.ts';

export const sourceOutcomeText = (t: Translate, { outcome }: SourceCheck): string =>
  t(`research.${outcome}`);

export const sourceReasonText = (t: Translate, { outcome, reason }: SourceCheck): string | null => {
  switch (reason) {
    case null:
      return outcome === 'unused' ? t('research.whyUnused') : null;
    case 'address_not_allowed':
      return t('research.whyAddress');
    case 'too_many_redirects':
      return t('research.whyRedirects');
    case 'not_found':
      return t('research.whyNotFound');
    case 'too_large':
      return t('research.whyTooLarge');
    case 'wrong_type':
      return t('research.whyType');
    case 'timeout':
      return t('research.whyTimeout');
    case 'limit_reached':
      return t('research.whyLimit');
  }
};

/** The names in it come from a model or a page, so `show` makes them safe for where they stand. */
export const browserActionText = (
  t: Translate,
  action: BrowserAction,
  show: (text: string) => string = plainText,
): string => {
  switch (action.type) {
    case 'open':
      return t('browser.open', { address: show(action.url) });
    case 'read':
      return t('browser.read');
    case 'follow_link':
      return t('browser.followLink', { target: show(action.target) });
    case 'fill':
      return t('browser.fill', { target: show(action.target), value: show(action.value) });
    case 'screenshot':
      return t('browser.screenshot');
    case 'submit':
      return t('browser.submit', { target: show(action.target) });
  }
};

export const browserReasonText = (
  t: Translate,
  { action, reason }: Pick<BrowserStepResult, 'action' | 'reason'>,
): string | null => {
  switch (reason) {
    case null:
      return null;
    case 'address_not_allowed':
      return t('browser.whyAddress');
    case 'sensitive_action':
      return t('browser.whySensitive');
    case 'not_found':
      return t('browser.whyNotFound');
    case 'timeout':
      // Only the answer came too late. The form may have arrived all the same.
      return t(action.type === 'submit' ? 'browser.whyLate' : 'browser.whyTimeout');
    case 'page_error':
      return t('browser.whyPage');
  }
};

export interface LoggedStep {
  readonly action: BrowserAction;
  readonly needsApproval: boolean;
  /** Null as long as nothing has happened with it. */
  readonly result: BrowserStepResult | null;
}

/** The plan with what became of each step. */
export const loggedSteps = (
  plan: readonly BrowserPlanStep[] | null,
  log: readonly BrowserStepResult[],
): readonly LoggedStep[] =>
  plan
    ? plan.map(({ action, needsApproval }, index) => ({
        action,
        needsApproval,
        result: log.find((step) => step.index === index) ?? null,
      }))
    : log.map((result) => ({
        action: result.action,
        needsApproval: result.action.type === 'submit',
        result,
      }));
