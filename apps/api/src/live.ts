import type { LiveSettings } from '@ai-hub/config';
import {
  createOpenAiProvider,
  LIVE_LIMITS,
  onlyQuestions,
  withInputs,
  type LiveModelProvider,
  type PriceInputs,
} from '@ai-hub/providers/live';
import { readKeyFile } from './key-file.ts';
import {
  createLiveTransport,
  type PretendedProvider,
  type SendingProvider,
} from './live-transport.ts';

/** What the server needs for real calls. Having it allows none: an approval decides (ADR-027). */
export interface LiveConnection {
  readonly provider: SendingProvider;
  /** The longest that a call can take, from its mark to its last event. */
  readonly callMs: number;
  /** Reads the file each time, so that deleting it stops new calls at once. */
  readonly hasUsableKey: () => boolean;
  /**
   * One for each call, and only for a single question. `null` if nobody has entered tax, fee and
   * exchange rate.
   */
  readonly createProvider: (
    inputs: PriceInputs | null,
    onStatus?: (status: number) => void,
  ) => Pick<LiveModelProvider, 'highestCostOf' | 'stream'>;
}

/** Only for tests. No setting leads here. */
export interface Rehearsal {
  readonly pretended: PretendedProvider;
  readonly now?: () => Date;
}

/** `null` without live mode. */
export const createLiveConnection = (
  settings: LiveSettings | null,
  rehearsal?: Rehearsal,
): LiveConnection | null => {
  if (!settings) return null;
  const provider = 'openai';
  const readKey = () => readKeyFile(settings.keyFile);
  return {
    provider,
    callMs: LIVE_LIMITS.answerMs,
    hasUsableKey: () => {
      try {
        readKey();
        return true;
      } catch {
        return false;
      }
    },
    createProvider: (inputs, onStatus) =>
      onlyQuestions(
        createOpenAiProvider({
          ...withInputs(inputs),
          transport: createLiveTransport({
            provider,
            readKey,
            pretended: rehearsal?.pretended,
            onStatus,
          }),
          ...(rehearsal?.now && { now: rehearsal.now }),
        }),
      ),
  };
};
