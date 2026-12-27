import { AiHubError, BETA_LIMITS, type ErrorCode } from '@ai-hub/contracts';
import { ERROR_MESSAGE_KEYS, type Translate } from '@ai-hub/i18n';

/**
 * A text for every `details.reason` that the server can send with a refusal, because it says more
 * than the code alone. A test compares this list with the server's.
 */
const REASON_TEXTS = {
  access_ended: (t) => t('reason.accessEnded'),
  browser_not_installed: (t) => t('browser.notInstalled'),
  content_deleted: (t) => t('reason.contentDeleted'),
  feedback_full: (t) => t('reason.feedbackFull'),
  last_administrator: (t) => t('reason.lastAdministrator'),
  ledger_mismatch: (t) => t('reason.ledgerMismatch'),
  open_runs: (t) => t('reason.openRuns', { count: BETA_LIMITS.openRunsPerPerson }),
  request_changed: (t) => t('reason.requestChanged'),
  store_full: (t) => t('created.storeFull'),
  suggestion_changed: (t) => t('suggestion.changedNotice'),
} as const satisfies Record<string, (t: Translate) => string>;

export type FailureReason = keyof typeof REASON_TEXTS;
export const REASONS_WITH_TEXT = Object.keys(REASON_TEXTS) as readonly FailureReason[];

/** What the screen says about a failure: its reason if the page knows it, and otherwise its code. */
export type Failure = ErrorCode | FailureReason | 'unexpected';

const isKnown = (reason: unknown): reason is FailureReason =>
  typeof reason === 'string' && Object.hasOwn(REASON_TEXTS, reason);

export const failureOf = (error: unknown): Failure => {
  if (!(error instanceof AiHubError)) return 'unexpected';
  const { code, details } = error.data;
  return isKnown(details.reason) ? details.reason : code;
};

export const failureMessage = (t: Translate, failure: Failure): string => {
  if (failure === 'unexpected') return t('error.unexpected');
  return isKnown(failure) ? REASON_TEXTS[failure](t) : t(ERROR_MESSAGE_KEYS[failure]);
};
