import type { Locale } from '@ai-hub/contracts';
import { isLanguage, LANGUAGE_TAGS } from './voice-languages.ts';

/** Some browsers end a long utterance early or without an event, so a text is read in parts. */
const PART_CHARS = 200;
/** Browsers load their voices after the page, and some never report any. */
const VOICES_WAIT_MS = 2_000;

type Synthesis = Pick<
  SpeechSynthesis,
  | 'getVoices'
  | 'speak'
  | 'cancel'
  | 'resume'
  | 'paused'
  | 'addEventListener'
  | 'removeEventListener'
>;

export interface ReaderOptions {
  /** Undefined if the browser cannot read aloud. */
  readonly synthesis: Synthesis | undefined;
  readonly createUtterance: (text: string) => SpeechSynthesisUtterance;
}

export type ReadResult =
  /** Everything was read. */
  | 'done'
  /** By `stop`, or because another text was read. */
  | 'stopped'
  /** This computer has no voice of its own for the language. Nothing was read. */
  | 'no_voice'
  | 'failed';

export interface Reader {
  /** Whether there is a voice for this language. Waits a moment for voices that arrive late. */
  readonly canRead: (locale: Locale) => Promise<boolean>;
  /** Reads the text from the start and ends whatever is being read. Never rejects. */
  readonly read: (text: string, locale: Locale) => Promise<ReadResult>;
  readonly stop: () => void;
}

/**
 * The text in parts that are not longer than the limit, cut after a sentence if there is one, else
 * between words, and never inside a character.
 */
export const partsOf = (text: string, limit = PART_CHARS): readonly string[] => {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    const start = rest.slice(0, limit + 1);
    const sentence = Math.max(
      ...Array.from(start.matchAll(/[.!?\u2026:;]\s|\n/g), (m) => m.index + 1),
      0,
    );
    const word = start.search(/\s\S*$/);
    let end = sentence > 0 ? sentence : word > 0 ? word : limit;
    if (!rest.slice(0, end).isWellFormed() && rest.isWellFormed()) end -= 1;
    parts.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  return [...parts, rest].filter((part) => part !== '');
};

/**
 * Reads text with a voice of this computer. **Only voices that the browser marks as local are
 * used**, because any other one can send the text to a company. The voice is always named: without
 * one, the browser would choose for itself.
 */
export const createReader = ({ synthesis, createUtterance }: ReaderOptions): Reader => {
  /** Raised by every start and stop, so that an older text never goes on. */
  let turn = 0;
  let endPart: ((result: ReadResult) => void) | undefined;

  const findVoice = (locale: Locale): SpeechSynthesisVoice | undefined => {
    const voices = (synthesis?.getVoices() ?? []).filter(
      ({ localService, lang }) => localService && isLanguage(lang, locale),
    );
    const tag = LANGUAGE_TAGS[locale].toLowerCase();
    return (
      voices.find(({ lang }) => lang.toLowerCase().replace('_', '-') === tag) ??
      voices.find((voice) => voice.default) ??
      voices[0]
    );
  };

  const waitForVoice = async (locale: Locale): Promise<SpeechSynthesisVoice | undefined> => {
    const found = findVoice(locale);
    if (found || !synthesis) return found;
    return new Promise((resolve) => {
      const finish = (): void => {
        clearTimeout(timer);
        synthesis.removeEventListener('voiceschanged', look);
        resolve(findVoice(locale));
      };
      // They can arrive in several groups.
      const look = (): void => {
        if (findVoice(locale)) finish();
      };
      const timer = setTimeout(finish, VOICES_WAIT_MS);
      synthesis.addEventListener('voiceschanged', look);
    });
  };

  const readPart = (part: string, locale: Locale): Promise<ReadResult> =>
    new Promise((resolve) => {
      // Looked up again for each part, because voices can change while a long text is read.
      const voice = findVoice(locale);
      if (!synthesis || !voice) {
        resolve('no_voice');
        return;
      }
      const utterance = createUtterance(part);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      endPart = resolve;
      utterance.onend = () => resolve('done');
      utterance.onerror = () => resolve('failed');
      synthesis.speak(utterance);
      // Another page can have left the browser in a pause.
      if (synthesis.paused) synthesis.resume();
    });

  const stop = (): void => {
    turn += 1;
    // First the result, because some browsers report an error for a text that was cancelled.
    endPart?.('stopped');
    endPart = undefined;
    synthesis?.cancel();
  };

  return {
    canRead: async (locale) => (await waitForVoice(locale)) !== undefined,

    read: async (text, locale) => {
      stop();
      const own = turn;
      const isOver = (): boolean => own !== turn;
      const voice = await waitForVoice(locale);
      if (isOver()) return 'stopped';
      if (!voice) return 'no_voice';
      for (const part of partsOf(text)) {
        const result = await readPart(part, locale).catch((): ReadResult => 'failed');
        if (isOver()) return 'stopped';
        if (result !== 'done') {
          stop();
          return result;
        }
      }
      endPart = undefined;
      return 'done';
    },

    stop,
  };
};

/** For the page. Reading ends when the page is left. */
export const createBrowserReader = (page: Window & typeof globalThis): Reader => {
  const reader = createReader({
    synthesis: 'speechSynthesis' in page ? page.speechSynthesis : undefined,
    createUtterance: (text) => new page.SpeechSynthesisUtterance(text),
  });
  page.addEventListener('pagehide', reader.stop);
  return reader;
};
