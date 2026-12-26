import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createReader, partsOf } from '../src/voice-reader.ts';

const voice = (lang: string, change: Partial<SpeechSynthesisVoice> = {}): SpeechSynthesisVoice => ({
  lang,
  name: lang,
  voiceURI: lang,
  localService: true,
  default: false,
  ...change,
});

/** Speaks nothing. The test ends each part itself. */
const createSynthesis = (initial: SpeechSynthesisVoice[]) => {
  const target = new EventTarget();
  const spoken: SpeechSynthesisUtterance[] = [];
  const synthesis = {
    voices: initial,
    paused: false,
    getVoices: () => synthesis.voices,
    speak: (utterance: SpeechSynthesisUtterance) => void spoken.push(utterance),
    cancel: vi.fn(() => {
      // As in browsers, cancelling ends the utterance with an error.
      const event = { error: 'canceled' } as SpeechSynthesisErrorEvent;
      const last = spoken.at(-1);
      last?.onerror?.(event);
    }),
    resume: vi.fn(),
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  };
  const arrive = (voices: SpeechSynthesisVoice[]): void => {
    synthesis.voices = voices;
    target.dispatchEvent(new Event('voiceschanged'));
  };
  const finish = async (): Promise<void> => {
    spoken.at(-1)?.onend?.({} as SpeechSynthesisEvent);
    await vi.advanceTimersByTimeAsync(0);
  };
  const reader = createReader({
    synthesis,
    createUtterance: (text) => ({ text, voice: null, lang: '' }) as SpeechSynthesisUtterance,
  });
  return { synthesis, spoken, arrive, finish, reader };
};
const start = async <T>(work: Promise<T>): Promise<{ readonly result: Promise<T> }> => {
  await vi.advanceTimersByTimeAsync(0);
  return { result: work };
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('reading aloud', () => {
  it('uses only a voice of this computer, and always names it', async () => {
    const remote = voice('id-ID', { localService: false, default: true });
    const local = voice('id-ID', { name: 'local' });
    const { reader, spoken, finish } = createSynthesis([remote, voice('en-US'), local]);
    const { result } = await start(reader.read('Halo', 'id'));
    expect(spoken).toMatchObject([{ text: 'Halo', voice: local, lang: 'id-ID' }]);
    await finish();
    await expect(result).resolves.toBe('done');
  });

  it('reads nothing if the only voices are remote or speak another language', async () => {
    const { reader, spoken } = createSynthesis([
      voice('id-ID', { localService: false }),
      voice('en-US'),
      voice('idx'),
    ]);
    const { result } = await start(reader.read('Halo', 'id'));
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(result).resolves.toBe('no_voice');
    expect(spoken).toEqual([]);
  });

  it('prefers the usual country and accepts other ways to write the language', async () => {
    const { reader, spoken, arrive } = createSynthesis([voice('en-GB'), voice('en_US')]);
    await start(reader.read('Hello', 'en'));
    expect(spoken.at(-1)?.lang).toBe('en_US');
    arrive([voice('in_ID')]);
    await start(reader.read('Halo', 'id'));
    expect(spoken.at(-1)?.lang).toBe('in_ID');
  });

  it('waits a moment for voices that arrive late', async () => {
    const { reader, spoken, arrive } = createSynthesis([]);
    const { result: canRead } = await start(reader.canRead('id'));
    const { result: read } = await start(reader.read('Halo', 'id'));
    arrive([voice('en-US')]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(spoken).toEqual([]);
    arrive([voice('en-US'), voice('id-ID')]);
    await expect(canRead).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(spoken).toHaveLength(1);
    reader.stop();
    await expect(read).resolves.toBe('stopped');
  });

  it('says so if there is no voice or no speech at all', async () => {
    const { reader } = createSynthesis([]);
    const { result } = await start(reader.canRead('id'));
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(result).resolves.toBe(false);
    const none = createReader({
      synthesis: undefined,
      createUtterance: () => {
        throw new Error('Not reached');
      },
    });
    await expect(none.canRead('en')).resolves.toBe(false);
    await expect(none.read('Hello', 'en')).resolves.toBe('no_voice');
    none.stop();
  });

  it('stops at once, also between two parts and while it waits for a voice', async () => {
    const { reader, spoken, synthesis, finish } = createSynthesis([voice('id-ID')]);
    const { result } = await start(reader.read('Satu. '.repeat(100), 'id'));
    await finish();
    expect(spoken).toHaveLength(2);
    reader.stop();
    expect(synthesis.cancel).toHaveBeenCalled();
    await expect(result).resolves.toBe('stopped');
    expect(spoken).toHaveLength(2);

    const late = createSynthesis([]);
    const { result: waiting } = await start(late.reader.read('Halo', 'id'));
    late.reader.stop();
    late.arrive([voice('id-ID')]);
    await expect(waiting).resolves.toBe('stopped');
    expect(late.spoken).toEqual([]);
  });

  it('ends the older text when another one is read', async () => {
    const { reader, spoken, finish } = createSynthesis([voice('id-ID')]);
    const { result: first } = await start(reader.read('Pertama', 'id'));
    const { result: second } = await start(reader.read('Kedua', 'id'));
    await expect(first).resolves.toBe('stopped');
    await finish();
    await expect(second).resolves.toBe('done');
    expect(spoken.map(({ text }) => text)).toEqual(['Pertama', 'Kedua']);
  });

  it('does not go on with another voice if the local one disappears', async () => {
    const { reader, spoken, synthesis, finish } = createSynthesis([voice('id-ID')]);
    const { result } = await start(reader.read('Satu. '.repeat(100), 'id'));
    synthesis.voices = [voice('id-ID', { localService: false })];
    await finish();
    await expect(result).resolves.toBe('no_voice');
    expect(spoken).toHaveLength(1);
  });

  it('reports a failure and reads no further part', async () => {
    const { reader, spoken } = createSynthesis([voice('id-ID')]);
    const { result } = await start(reader.read('Satu. '.repeat(100), 'id'));
    spoken[0]?.onerror?.({ error: 'synthesis-failed' } as SpeechSynthesisErrorEvent);
    await expect(result).resolves.toBe('failed');
    expect(spoken).toHaveLength(1);
  });
});

describe('the parts of a long text', () => {
  const words = (text: string): string => text.replaceAll(/\s+/g, '');

  it('are short, whole and in order', () => {
    const texts = [
      'Kalimat pertama. Kalimat kedua! Ketiga? '.repeat(40),
      'kata '.repeat(500),
      'x'.repeat(1_000),
      `a${'\u{1F600}'.repeat(400)}`,
      `Judul\n\n- satu\n- dua\n${'panjang '.repeat(60)}`,
    ];
    for (const text of texts) {
      const parts = partsOf(text);
      expect(words(parts.join(''))).toBe(words(text));
      for (const part of parts) {
        expect(part.length).toBeLessThanOrEqual(200);
        expect(part.isWellFormed()).toBe(true);
        expect(part).not.toBe('');
      }
    }
  });

  it('end after a sentence, else between words', () => {
    expect(partsOf('Satu dua. Tiga empat', 12)).toEqual(['Satu dua.', 'Tiga empat']);
    expect(partsOf('satu dua tiga', 9)).toEqual(['satu dua', 'tiga']);
    expect(partsOf('Harga 1.500 naik', 12)).toEqual(['Harga 1.500', 'naik']);
    expect(partsOf('   ')).toEqual([]);
  });
});
