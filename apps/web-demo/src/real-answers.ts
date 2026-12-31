import {
  AiHubError,
  LIVE_BOUNDS,
  LIVE_REFUSAL_CODES,
  type AiHubErrorData,
  type Conversation,
  type EstimateInput,
  type Estimate,
  type Job,
  type LiveApproval,
  type LiveOffReason,
  type LiveRequestRefusal,
  type LiveStatus,
  type Locale,
  type MicroIdr,
  type RunEvent,
  type StartRunInput,
  type TaskRequest,
} from '@ai-hub/contracts';
import { formatMicroIdr, type Translate } from '@ai-hub/i18n';
import { createContext, use, type ComponentType } from 'react';

/** Names of companies, so they are the same in every language. */
export const PROVIDER_NAMES = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
} as const satisfies Record<LiveApproval['provider'], string>;

export type RealReason = LiveOffReason | LiveRequestRefusal;

const reasonIn = ({ details }: AiHubErrorData): RealReason | null =>
  typeof details.reason === 'string' && Object.hasOwn(LIVE_REFUSAL_CODES, details.reason)
    ? (details.reason as RealReason)
    : null;

/** Null if the service has refused a real question for a reason that every task can have. */
export const realReasonOf = (error: unknown): RealReason | null =>
  error instanceof AiHubError ? reasonIn(error.data) : null;

/** One text for each word. The keys of the catalog are checked against the contract. */
export const realReasonText = (t: Translate, reason: RealReason): string =>
  t(`real.reason.${reason}`);

/** What a service can do that sends questions to a real provider. The demo has none of it. */
export interface RealService {
  readonly estimate: (input: EstimateInput) => Promise<Estimate>;
  readonly start: (input: StartRunInput) => Promise<Job>;
}

export interface RealComposerProps {
  readonly status: LiveStatus;
  /** What this question costs at most. Sends nothing to a provider. */
  readonly onQuote: (question: RealQuestion, locale: Locale) => Promise<MicroIdr>;
  readonly question: string;
  readonly onQuestion: (text: string) => void;
  /** The person has chosen something for a simulated task that is not sent here. */
  readonly hasOtherChoices: boolean;
  /** Something is being answered. It has a button of its own to stop it. */
  readonly running: boolean;
  /** Called only after the person has accepted this cost for this question. */
  readonly onSend: (question: RealQuestion) => void;
}

export interface RealQuestion {
  readonly prompt: string;
  readonly modelId: string;
  /** The highest cost that the person has confirmed. */
  readonly accepted: MicroIdr;
}

/** What the views show of real answers. The form comes from the page that has them. */
export interface RealView {
  readonly status: LiveStatus;
  readonly Composer: ComponentType<RealComposerProps>;
}

/** Null in the demo, on a server without real calls and for everybody whom an approval leaves out. */
export const RealContext = createContext<RealView | null>(null);
export const useReal = (): RealView | null => use(RealContext);

export const isRealConversation = (conversation: Pick<Conversation, 'mode'> | undefined): boolean =>
  conversation?.mode === 'live';

/** Only the question. Whatever else the person has chosen stays with the simulated tasks. */
export const buildRealRequest = (
  { prompt, modelId, accepted }: RealQuestion,
  uiLocale: Locale,
): TaskRequest => ({
  clientRequestId: crypto.randomUUID(),
  modelId,
  mode: 'live',
  taskType: 'ask',
  prompt,
  attachmentIds: [],
  memoryScope: 'none',
  maxCharge: { kind: 'real', currency: 'IDR', amountMicroIdr: accepted },
  maxOutputTokens: LIVE_BOUNDS.outputTokens,
  toolPolicy: { allowedCapabilities: ['text'], requireApproval: true },
  language: { uiLocale, responseLanguage: 'auto' },
});

/** Null for an estimate that is not in real money, which no real question may accept. */
export const highestCostOf = ({ mode, worstCaseCharge }: Estimate): MicroIdr | null =>
  mode === 'live' && worstCaseCharge.kind === 'real' ? worstCaseCharge.amountMicroIdr : null;

export type RealCost =
  | { readonly kind: 'known' | 'held'; readonly amount: MicroIdr }
  /** Nothing was sent. */
  | { readonly kind: 'none' }
  /** Nobody can say it here. Never the same as nothing. */
  | { readonly kind: 'unclear' };

/** How a real answer ended, without its cost. A reason of the service means that nothing was sent. */
export type RealEnding =
  | 'completed'
  | 'cut_off'
  | 'stopped'
  | 'deleted'
  | 'reset'
  | 'timed_out'
  | 'off'
  | 'failed'
  | 'not_stored'
  | { readonly reason: RealReason };

export interface RealOutcome {
  readonly ending: RealEnding;
  readonly cost: RealCost;
}

/**
 * What the events of a real answer say. A cost is known only if the service has reported it, and
 * nothing only if the service itself says so.
 */
export const realOutcomeOf = (
  events: readonly RunEvent[],
  {
    highest,
    wasStopped,
  }: {
    /** What was reserved for this question. */
    readonly highest: MicroIdr;
    readonly wasStopped: boolean;
  },
): RealOutcome => {
  const charge = events.find(({ kind }) => kind === 'usage.reported');
  const reported =
    charge?.kind === 'usage.reported' && charge.payload.usage.totalCharge.kind === 'real'
      ? charge.payload.usage.totalCharge.amountMicroIdr
      : null;
  const costOr = (cost: RealCost): RealCost =>
    reported === null ? cost : { kind: 'known', amount: reported };
  const last = events.at(-1);
  switch (last?.kind) {
    case 'run.completed':
      return {
        ending: last.payload.cutOff ? 'cut_off' : 'completed',
        cost: costOr({ kind: 'unclear' }),
      };
    case 'run.cancelled': {
      const { reason } = last.payload;
      // These two are written by this page, before the service has said how the call ended.
      if (reason === 'deleted' || reason === 'reset') {
        return { ending: reason, cost: costOr({ kind: 'unclear' }) };
      }
      const ending = { user: 'stopped', timeout: 'timed_out', budget: 'off' } as const;
      return { ending: ending[reason], cost: costOr({ kind: 'none' }) };
    }
    case 'run.failed': {
      const { error } = last.payload;
      const reason = reasonIn(error);
      const ending = wasStopped ? 'stopped' : 'failed';
      switch (error.code) {
        case 'UNKNOWN_USAGE':
          return { ending, cost: { kind: 'held', amount: highest } };
        // This page may have written it itself, because the service no longer answers.
        case 'SERVER_FAILED':
          return { ending, cost: costOr({ kind: 'unclear' }) };
        case 'PROVIDER_TIMEOUT':
          return { ending: 'timed_out', cost: costOr({ kind: 'none' }) };
        default:
          return { ending: reason ? { reason } : ending, cost: costOr({ kind: 'none' }) };
      }
    }
    default:
      return { ending: 'failed', cost: costOr({ kind: 'unclear' }) };
  }
};

const ENDING_TEXTS = {
  completed: 'real.ended.completed',
  cut_off: 'real.ended.cutOff',
  stopped: 'real.ended.stopped',
  deleted: 'real.ended.deleted',
  reset: 'error.stateReset',
  timed_out: 'real.ended.timedOut',
  off: 'real.ended.off',
  failed: 'real.ended.failed',
  not_stored: 'real.ended.notStored',
} as const satisfies Record<Exclude<RealEnding, object>, string>;

export const realEndingText = (t: Translate, ending: RealEnding): string =>
  typeof ending === 'object' ? realReasonText(t, ending.reason) : t(ENDING_TEXTS[ending]);

export const realCostText = (t: Translate, locale: Locale, cost: RealCost): string => {
  switch (cost.kind) {
    case 'known':
      return t('real.costKnown', { amount: formatMicroIdr(locale, cost.amount) });
    case 'held':
      return t('real.costUnknown', { amount: formatMicroIdr(locale, cost.amount) });
    case 'none':
      return t('real.costNone');
    case 'unclear':
      return t('real.costUnclear');
  }
};
