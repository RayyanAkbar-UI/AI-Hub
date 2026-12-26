import type { Page } from '@playwright/test';

/** What the stand-in was asked for. */
export interface VoiceCalls {
  readonly available: number;
  readonly install: number;
  readonly opened: number;
  readonly spoken: readonly string[];
  readonly cancelled: number;
}

interface VoiceControls {
  /** The browser's answer about the language package. */
  answer: string;
  /** Its answer after `install`. */
  afterInstall: string;
  readonly calls: VoiceCalls;
  readonly say: (text: string) => void;
  readonly finishReading: () => void;
}

/**
 * Stands in for the speech of the browser, before the page loads. Nothing is heard, spoken or
 * downloaded, and the real `available` would end this browser.
 */
export const fakeVoice = async (
  page: Page,
  options: { readonly voices?: readonly string[]; readonly answer?: string } = {},
): Promise<void> => {
  await page.addInitScript(
    ({ voices, answer }) => {
      const calls = { available: 0, install: 0, opened: 0, spoken: [] as string[], cancelled: 0 };
      let current: Recognizer | undefined;
      let utterance: { onend?: (() => void) | null } | undefined;
      const controls = {
        answer,
        afterInstall: 'available',
        calls,
        say: (text: string) => {
          const result = Object.assign([{ transcript: text }], { isFinal: true });
          current?.onresult?.({ resultIndex: 0, results: [result] });
        },
        finishReading: () => utterance?.onend?.(),
      };
      class Recognizer {
        lang = '';
        continuous = false;
        interimResults = false;
        // Not private: the helper that Playwright makes of that is not in the page.
        isLocal = false;
        onresult: ((event: unknown) => void) | null = null;
        onerror: ((event: unknown) => void) | null = null;
        onend: (() => void) | null = null;
        get processLocally() {
          return this.isLocal;
        }
        set processLocally(value: boolean) {
          this.isLocal = value;
        }
        start() {
          if (!this.isLocal) throw new Error('The sound would leave the computer');
          calls.opened += 1;
          // eslint-disable-next-line @typescript-eslint/no-this-alias -- The test speaks to it.
          current = this;
        }
        stop() {
          this.onend?.();
        }
        abort() {
          this.onend?.();
        }
        static async available() {
          calls.available += 1;
          return controls.answer;
        }
        static async install() {
          calls.install += 1;
          controls.answer = controls.afterInstall;
          return true;
        }
      }
      const synthesis = Object.assign(new EventTarget(), {
        paused: false,
        getVoices: () => voices.map((lang) => ({ lang, localService: true, default: false })),
        speak: (next: { text: string }) => {
          calls.spoken.push(next.text);
          utterance = next as typeof utterance;
        },
        cancel: () => {
          calls.cancelled += 1;
        },
        resume: () => undefined,
      });
      class Utterance {
        voice = null;
        lang = '';
        onend = null;
        onerror = null;
        readonly text: string;
        constructor(text: string) {
          this.text = text;
        }
      }
      Object.defineProperties(globalThis, {
        SpeechRecognition: { value: Recognizer, configurable: true },
        SpeechSynthesisUtterance: { value: Utterance, configurable: true },
        speechSynthesis: { value: synthesis, configurable: true },
        voiceControls: { value: controls },
      });
    },
    { voices: options.voices ?? ['id-ID', 'en-US'], answer: options.answer ?? 'available' },
  );
};

type WithControls = typeof globalThis & { readonly voiceControls: VoiceControls };

export const voiceCalls = (page: Page): Promise<VoiceCalls> =>
  page.evaluate(() => (globalThis as WithControls).voiceControls.calls);
export const say = (page: Page, text: string): Promise<void> =>
  page.evaluate((words) => (globalThis as WithControls).voiceControls.say(words), text);
export const finishReading = (page: Page): Promise<void> =>
  page.evaluate(() => (globalThis as WithControls).voiceControls.finishReading());
export const answerAfterInstall = (page: Page, answer: string): Promise<void> =>
  page.evaluate((next) => {
    (globalThis as WithControls).voiceControls.afterInstall = next;
  }, answer);
