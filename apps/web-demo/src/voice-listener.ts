import { MAX_PROMPT_CHARS, type Locale } from '@ai-hub/contracts';
import { LANGUAGE_TAGS } from './voice-languages.ts';

/** The microphone closes after this time, also if nobody lets go. */
export const LISTEN_LIMIT_MS = 60_000;
/** How long the browser may take for the last words after the end. */
const LAST_WORDS_MS = 5_000;

/** The parts of the browser's interface that are used here. TypeScript does not know the new ones. */
export interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally: boolean;
  onresult: ((event: RecognitionResult) => void) | null;
  onerror: ((event: { readonly error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
interface RecognitionResult {
  readonly resultIndex: number;
  readonly results: ArrayLike<
    ArrayLike<{ readonly transcript: string }> & { readonly isFinal: boolean }
  >;
}
export interface RecognitionClass {
  new (): Recognition;
  readonly prototype: object;
  readonly available?: (options: {
    readonly langs: readonly string[];
    readonly processLocally: true;
  }) => Promise<unknown>;
  readonly install?: (options: {
    readonly langs: readonly string[];
    readonly processLocally: true;
  }) => Promise<unknown>;
}

/** Why the browser cannot recognize this language on the computer now. */
export type NoSpeechInput =
  /** The browser has no speech recognition, or cannot promise that it stays on the computer. */
  | 'unsupported'
  /** The browser could load a language package. Only `install` starts that. */
  | 'downloadable'
  | 'downloading'
  /** Not for this language. */
  | 'unavailable'
  /** The browser gave no usable answer. */
  | 'unknown';

export type SpeechInput =
  { readonly isAvailable: true } | { readonly isAvailable: false; readonly reason: NoSpeechInput };

export type ListenResult =
  /** `text` is empty if nothing was understood. */
  | { readonly status: 'done'; readonly text: string }
  /**
   * By `cancel`, because the page was hidden or left, or because the person let go before the
   * microphone was open. What was said is forgotten.
   */
  | { readonly status: 'cancelled' }
  | {
      readonly status: 'refused';
      readonly reason: NoSpeechInput | 'no_consent' | 'no_permission' | 'no_microphone' | 'failed';
    };

export interface Listener {
  /** Whether the browser can keep speech on the computer at all. Asks it nothing. */
  readonly isSupported: boolean;
  readonly check: (locale: Locale) => Promise<SpeechInput>;
  /**
   * Lets the browser download its language package. **Call it only from the click of a person who
   * was asked** (ADR-025). Tells whether the package is there. Never rejects, opens no microphone.
   */
  readonly install: (locale: Locale) => Promise<boolean>;
  /**
   * Opens the microphone until `release`, `cancel` or the time limit. Never rejects. The browser
   * asks for its own permission as well. `onOpen` tells when the microphone is about to open.
   */
  readonly listen: (input: {
    readonly locale: Locale;
    /** The person has read what happens with their voice and has agreed. */
    readonly hasConsent: boolean;
    readonly onOpen?: () => void;
  }) => Promise<ListenResult>;
  /** The person lets go. The microphone closes, and what was said becomes the result. */
  readonly release: () => void;
  readonly cancel: () => void;
}

const refused = (reason: Extract<ListenResult, { status: 'refused' }>['reason']): ListenResult => ({
  status: 'refused',
  reason,
});

const REASONS: Readonly<Record<string, Extract<ListenResult, { status: 'refused' }>['reason']>> = {
  'not-allowed': 'no_permission',
  'audio-capture': 'no_microphone',
  // The language package has gone since the check.
  'service-not-allowed': 'unavailable',
  'language-not-supported': 'unavailable',
};

/**
 * Speech becomes text **on this computer only**. The browser has to confirm that it can do this
 * for the language, right before every start, and `processLocally` is always set. There is no way
 * around it to the normal recognition, which can send the sound to a company.
 *
 * Nothing that was said is stored, logged or sent. The text is only the result of `listen`.
 */
export const createListener = (Recognizer: RecognitionClass | undefined): Listener => {
  interface Session {
    isReleased: boolean;
    readonly cancelled: PromiseWithResolvers<void>;
    isCancelled: boolean;
    recognition: Recognition | undefined;
    lastWords: ReturnType<typeof setTimeout> | undefined;
  }
  let current: Session | undefined;

  // Without the property, setting it would change nothing, and the sound could leave.
  const isSupported =
    Recognizer?.available !== undefined && 'processLocally' in Recognizer.prototype;

  const check = async (locale: Locale): Promise<SpeechInput> => {
    if (!isSupported) {
      return { isAvailable: false, reason: 'unsupported' };
    }
    const options = { langs: [LANGUAGE_TAGS[locale]], processLocally: true } as const;
    let answer: unknown;
    try {
      answer = await Recognizer.available(options);
    } catch {
      return { isAvailable: false, reason: 'unknown' };
    }
    if (answer === 'available') return { isAvailable: true };
    if (answer === 'downloadable' || answer === 'downloading' || answer === 'unavailable') {
      return { isAvailable: false, reason: answer };
    }
    return { isAvailable: false, reason: 'unknown' };
  };

  const cancel = (session = current): void => {
    if (!session || session.isCancelled) return;
    session.isCancelled = true;
    session.cancelled.resolve();
    session.recognition?.abort();
  };

  const release = (session = current): void => {
    if (!session || session.isReleased) return;
    session.isReleased = true;
    const { recognition } = session;
    if (!recognition) {
      // The microphone is not open yet, so it stays closed.
      cancel(session);
      return;
    }
    recognition.stop();
    session.lastWords = setTimeout(() => recognition.abort(), LAST_WORDS_MS);
  };

  const record = (Recognizer: RecognitionClass, session: Session, locale: Locale) =>
    new Promise<ListenResult>((resolve) => {
      if (session.isCancelled) {
        resolve({ status: 'cancelled' });
        return;
      }
      const recognition = new Recognizer();
      recognition.lang = LANGUAGE_TAGS[locale];
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.processLocally = true;
      if (!Reflect.get(recognition, 'processLocally')) {
        resolve(refused('unsupported'));
        return;
      }
      const texts = new Map<number, string>();
      let failure: ListenResult | undefined;
      const limit = setTimeout(() => release(session), LISTEN_LIMIT_MS);
      const finish = (result: ListenResult): void => {
        clearTimeout(limit);
        clearTimeout(session.lastWords);
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        resolve(result);
      };
      recognition.onresult = ({ resultIndex, results }) => {
        for (let index = resultIndex; index < results.length; index += 1) {
          const result = results[index];
          if (result?.isFinal) texts.set(index, result[0]?.transcript.trim() ?? '');
        }
      };
      recognition.onerror = ({ error }) => {
        // Silence is no failure, and `aborted` is what this code asked for.
        if (error === 'no-speech' || error === 'aborted') return;
        failure = refused(REASONS[error] ?? 'failed');
        // The browser ends by itself. This makes sure that the microphone closes.
        recognition.abort();
      };
      recognition.onend = () => {
        if (session.isCancelled) {
          finish({ status: 'cancelled' });
          return;
        }
        const text = [...texts.values()].filter((part) => part !== '').join(' ');
        finish(failure ?? { status: 'done', text });
      };
      void session.cancelled.promise.then(() => finish({ status: 'cancelled' }));
      session.recognition = recognition;
      try {
        recognition.start();
      } catch {
        finish(refused('failed'));
        recognition.abort();
      }
    });

  return {
    isSupported,
    check,

    install: async (locale) => {
      if (!isSupported || !Recognizer.install) return false;
      try {
        // Before anything is waited for, because the browser wants to see the click.
        await Recognizer.install({
          langs: [LANGUAGE_TAGS[locale]],
          processLocally: true,
        });
        // Only this answer counts, whatever `install` has said.
        return (await check(locale)).isAvailable;
      } catch {
        return false;
      }
    },

    listen: async ({ locale, hasConsent, onOpen }) => {
      cancel();
      if (!hasConsent) return refused('no_consent');
      const session: Session = {
        isReleased: false,
        isCancelled: false,
        cancelled: Promise.withResolvers(),
        recognition: undefined,
        lastWords: undefined,
      };
      current = session;
      try {
        const input = await Promise.race([check(locale), session.cancelled.promise]);
        if (!input) return { status: 'cancelled' };
        if (!input.isAvailable) return refused(input.reason);
        if (!Recognizer) return refused('unsupported');
        onOpen?.();
        return await record(Recognizer, session, locale);
      } finally {
        if (current === session) current = undefined;
      }
    },

    release: () => release(),
    cancel: () => cancel(),
  };
};

/** For the page. The microphone closes when the page is hidden or left. */
export const createBrowserListener = (page: Window & typeof globalThis): Listener => {
  const { SpeechRecognition: Recognizer } = page as { SpeechRecognition?: RecognitionClass };
  const listener = createListener(Recognizer);
  page.addEventListener('pagehide', listener.cancel);
  page.document.addEventListener('visibilitychange', () => {
    if (page.document.visibilityState === 'hidden') listener.cancel();
  });
  return listener;
};

/** The draft with the new words at its end, never longer than a question may be. */
export const withSpoken = (draft: string, spoken: string): string => {
  const words = spoken.trim();
  if (words === '') return draft;
  const text = draft === '' || /\s$/.test(draft) ? `${draft}${words}` : `${draft} ${words}`;
  const cut = text.slice(0, Math.max(MAX_PROMPT_CHARS, draft.length));
  return cut.isWellFormed() || !text.isWellFormed() ? cut : cut.slice(0, -1);
};
