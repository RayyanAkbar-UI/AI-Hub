import type { Locale, Uuid } from '@ai-hub/contracts';
import { createContext, use, useCallback, useEffect, useMemo, useState } from 'react';
import { createBrowserListener, type Listener } from './voice-listener.ts';
import { createBrowserReader, type Reader } from './voice-reader.ts';

/** Reading aloud and speech input, for every place that offers one of them. */
export interface Voice {
  readonly listener: Listener;
  /** The answer that is being read, or for which a voice is being looked for. */
  readonly readingId: Uuid | null;
  /** Why the last answer was not read to its end. */
  readonly failure: { readonly id: Uuid; readonly reason: 'no_voice' | 'failed' } | null;
  readonly read: (id: Uuid, text: string, locale: Locale) => void;
  readonly stopReading: () => void;
  /** Holds until the page is closed, a sign-out or a reset. Never stored. */
  readonly hasConsent: boolean;
  readonly agree: () => void;
}

export const VoiceContext = createContext<Voice | null>(null);

/** Null where nothing can be read or spoken. */
export const useVoice = (): Voice | null => use(VoiceContext);

let browser: { readonly reader: Reader; readonly listener: Listener } | undefined;
/** One for the page. It asks the browser nothing before a person uses it. */
const browserVoice = () =>
  (browser ??= {
    reader: createBrowserReader(globalThis.window),
    listener: createBrowserListener(globalThis.window),
  });

/** `epoch` changes with a reset. The agreement belongs to the person who was here before it. */
export const useBrowserVoice = (epoch: Uuid | undefined): Voice => {
  const { reader, listener } = browserVoice();
  const [readingId, setReadingId] = useState<Uuid | null>(null);
  const [failure, setFailure] = useState<Voice['failure']>(null);
  const [agreedEpoch, setAgreedEpoch] = useState<Uuid | null>(null);
  const hasConsent = epoch !== undefined && agreedEpoch === epoch;

  const read = useCallback(
    (id: Uuid, text: string, locale: Locale): void => {
      // The microphone never hears what is read.
      listener.cancel();
      setFailure(null);
      setReadingId(id);
      void reader.read(text, locale).then((result) => {
        // Another text has taken over.
        if (result === 'stopped') return;
        setReadingId(null);
        if (result !== 'done') setFailure({ id, reason: result });
      });
    },
    [reader, listener],
  );
  const stopReading = useCallback((): void => {
    reader.stop();
    setReadingId(null);
  }, [reader]);
  const agree = useCallback(() => setAgreedEpoch(epoch ?? null), [epoch]);

  // After a sign-out or a reset nothing is read any longer, and the microphone is closed.
  useEffect(
    () => () => {
      reader.stop();
      listener.cancel();
    },
    [reader, listener, epoch],
  );

  return useMemo(
    () => ({ listener, readingId, failure, read, stopReading, hasConsent, agree }),
    [listener, readingId, failure, read, stopReading, hasConsent, agree],
  );
};
