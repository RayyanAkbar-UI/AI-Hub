import { MEDIA_LIMITS, type Locale } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import { describeMedia, type MediaFile } from './file.ts';
import { pause } from './pause.ts';
import { writeWav } from './wav.ts';

export const SAMPLE_RATE = 16_000;
/** One part of the work. Every part begins with the signal, so that also a piece of it is marked. */
export const AUDIO_PART_SECONDS = 10;

const SAMPLES_PER_PAUSE = 8_000;
const LOUDEST = 32_767;

/** Three short beeps say that the sound is simulated. */
const BEEP = { seconds: 0.08, every: 0.16, count: 3, frequency: 1_760, volume: 0.4 };
const SIGNAL_SECONDS = BEEP.count * BEEP.every;

const NOTE_SECONDS = 0.5;
const NOTES = [261.63, 329.63, 392, 440, 392, 329.63, 293.66, 392];

/** From 0 to 1 and back, so that no tone begins or ends with a click. */
const fade = (at: number, length: number, edge: number): number =>
  Math.max(0, Math.min(1, at / edge, (length - at) / edge));

const signalAt = (at: number): number => {
  const inBeep = at % BEEP.every;
  if (inBeep >= BEEP.seconds) return 0;
  const tone = Math.sin(2 * Math.PI * BEEP.frequency * inBeep);
  return BEEP.volume * tone * fade(inBeep, BEEP.seconds, 0.008);
};

const melodyAt = (at: number): number => {
  const inNote = at % NOTE_SECONDS;
  const frequency = NOTES[Math.floor(at / NOTE_SECONDS) % NOTES.length] ?? 0;
  const angle = 2 * Math.PI * frequency * inNote;
  return (0.2 * Math.sin(angle) + 0.05 * Math.sin(2 * angle)) * fade(inNote, NOTE_SECONDS, 0.05);
};

/** From -1 to 1, at a time in seconds. */
const soundAt = (at: number, seconds: number): number => {
  const inPart = at % AUDIO_PART_SECONDS;
  if (inPart < SIGNAL_SECONDS) return signalAt(inPart);
  // A very short sound has only the signal at its start.
  const fromLast = at - (seconds - SIGNAL_SECONDS);
  if (seconds > 1 && fromLast >= 0) return signalAt(fromLast);
  return melodyAt(at);
};

export interface AudioWork {
  /** How many times `addPart` has to be called. */
  readonly parts: number;
  readonly addPart: (signal: AbortSignal) => Promise<void>;
  /** Throws if a part is missing. */
  readonly finish: () => MediaFile;
}

/**
 * Makes one simple sound with code, part by part (ADR-025). It reads nothing that the person wrote.
 * The same request gives the same bytes.
 */
export const createAudio = ({
  seconds,
  locale,
  createdAt,
}: {
  readonly seconds: number;
  readonly locale: Locale;
  readonly createdAt: string;
}): AudioWork => {
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > MEDIA_LIMITS.seconds) {
    throw new RangeError('A sound cannot have this length');
  }
  const samples = new Int16Array(seconds * SAMPLE_RATE);
  let done = 0;

  return {
    parts: Math.ceil(seconds / AUDIO_PART_SECONDS),
    addPart: async (signal) => {
      signal.throwIfAborted();
      const end = Math.min(samples.length, done + AUDIO_PART_SECONDS * SAMPLE_RATE);
      for (let index = done; index < end; index += 1) {
        if (index % SAMPLES_PER_PAUSE === 0) await pause(signal);
        samples[index] = Math.round(LOUDEST * soundAt(index / SAMPLE_RATE, seconds));
      }
      done = end;
    },
    finish: () => {
      if (done < samples.length) throw new TypeError('The sound is not complete');
      const t = createTranslator(locale);
      const title = t('media.audioTitle');
      const label = t('document.simulated');
      const bytes = writeWav(samples, SAMPLE_RATE, {
        INAM: title,
        ICMT: label,
        ISFT: 'AI Hub',
        ICRD: createdAt.slice(0, 10),
      });
      const preview = describeMedia(title, t('media.audioFacts', { seconds }), locale);
      return { bytes, mime: 'audio/wav', extension: 'wav', title, preview };
    },
  };
};
