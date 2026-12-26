import type { Locale, Uuid } from '@ai-hub/contracts';
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  /** With an ID, only if that answer is the one that is being read. */
  readonly stopReading: (id?: Uuid) => void;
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
  /** The same, but at once. The screen of an older answer only learns later that it was replaced. */
  const readingNow = useRef<Uuid | null>(null);
  const [failure, setFailure] = useState<Voice['failure']>(null);
  const [agreedEpoch, setAgreedEpoch] = useState<Uuid | null>(null);
  const hasConsent = epoch !== undefined && agreedEpoch === epoch;

  const read = useCallback(
    (id: Uuid, text: string, locale: Locale): void => {
      // The microphone never hears what is read.
      listener.cancel();
      setFailure(null);
      readingNow.current = id;
      setReadingId(id);
      void reader.read(text, locale).then((result) => {
        // Another text has taken over.
        if (result === 'stopped') return;
        readingNow.current = null;
        setReadingId(null);
        if (result !== 'done') setFailure({ id, reason: result });
      });
    },
    [reader, listener],
  );
  const stopReading = useCallback(
    (id?: Uuid): void => {
      if (id !== undefined && id !== readingNow.current) return;
      reader.stop();
      readingNow.current = null;
      setReadingId(null);
    },
    [reader],
  );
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
