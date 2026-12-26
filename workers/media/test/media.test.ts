import { ArtifactPreviewSchema, MEDIA_LIMITS } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import { describe, expect, it } from 'vitest';
import { createAudio, renderImage, SAMPLE_RATE } from '../src/index.ts';
import { hasDot, LETTER_ROWS, widthOf } from '../src/letters.ts';
import { readPng, readWav } from './read.ts';

const { signal } = new AbortController();
const createdAt = '2026-12-26T10:00:00.000Z';
const LABELS = {
  id: 'Hasil simulasi. Tidak dibuat oleh model AI.',
  en: 'Simulated result. Not made by an AI model.',
} as const;

const makeSound = async (seconds: number, locale: 'id' | 'en' = 'id') => {
  const audio = createAudio({ seconds, locale, createdAt });
  for (let part = 0; part < audio.parts; part += 1) await audio.addPart(signal);
  return audio.finish();
};

describe('an image', () => {
  it.each([
    ['square', 1024, 1024, 'id'],
    ['portrait', 1024, 1536, 'en'],
    ['landscape', 1536, 1024, 'id'],
  ] as const)(
    'is a valid %s PNG of %i × %i with its label',
    async (shape, width, height, locale) => {
      const request = { shape, number: 2, count: 3, locale, createdAt };
      const file = await renderImage(request, signal);
      expect(file).toMatchObject({ mime: 'image/png', extension: 'png' });
      const picture = readPng(file.bytes);
      expect(picture).toMatchObject({ width, height });
      expect(picture.texts).toEqual({
        Title: locale === 'id' ? 'Gambar simulasi 2' : 'Simulated image 2',
        Description: LABELS[locale],
        Software: 'AI Hub',
        'Creation Time': createdAt,
      });
      expect(ArtifactPreviewSchema.parse(file.preview).sections[0]?.blocks).toMatchObject([
        { text: LABELS[locale] },
        { text: expect.stringMatching(/2 (?:dari|of) 3/) as string },
      ]);
    },
  );

  it.each(['id', 'en'] as const)('shows the words of the label in "%s"', async (locale) => {
    const request = { shape: 'square', number: 1, count: 1, locale, createdAt } as const;
    const { width, height, colorAt } = readPng((await renderImage(request, signal)).bytes);
    const isLight = (x: number, y: number): boolean => (colorAt(x, y)[0] ?? 0) > 200;
    // Reads the dots back from the picture: finds the first light row of the band, and its scale.
    const words = LABELS[locale].toUpperCase().split(/(?<=\.) /);
    let y = Math.floor(height * 0.75);
    while (Array.from({ length: width }, (_, x) => isLight(x, y)).some(Boolean)) y += 1;
    for (const line of words) {
      while (!Array.from({ length: width }, (_, x) => isLight(x, y)).some(Boolean)) y += 1;
      const top = y;
      while (Array.from({ length: width }, (_, x) => isLight(x, y)).some(Boolean)) y += 1;
      const scale = (y - top) / LETTER_ROWS;
      expect(Number.isInteger(scale)).toBe(true);
      expect(scale).toBeGreaterThanOrEqual(5);
      const left = Math.floor((width - widthOf(line) * scale) / 2);
      for (let row = 0; row < LETTER_ROWS; row += 1) {
        for (let column = 0; column < widthOf(line); column += 1) {
          expect(isLight(left + column * scale, top + row * scale)).toBe(hasDot(line, column, row));
        }
      }
    }
  });

  it('is another one for each number, and the same one for the same request', async () => {
    const request = { shape: 'square', count: 4, locale: 'id', createdAt } as const;
    const files = await Promise.all(
      [1, 2, 3, 4, 1].map(async (number) =>
        Buffer.from((await renderImage({ ...request, number }, signal)).bytes).toString('base64'),
      ),
    );
    expect(new Set(files).size).toBe(MEDIA_LIMITS.images);
    expect(files[4]).toBe(files[0]);
    await expect(renderImage({ ...request, number: 5 }, signal)).rejects.toThrow(RangeError);
  });

  it('ends with the reason of a stop, before and during the work', async () => {
    const request = { shape: 'square', number: 1, count: 1, locale: 'id', createdAt } as const;
    const reason = new Error('Stopped');
    await expect(renderImage(request, AbortSignal.abort(reason))).rejects.toBe(reason);
    const stop = new AbortController();
    const work = renderImage(request, stop.signal);
    setImmediate(() => stop.abort(reason));
    await expect(work).rejects.toBe(reason);
  });
});

it('every letter of the labels can be drawn', () => {
  for (const locale of ['id', 'en'] as const) {
    const label = createTranslator(locale)('document.simulated').toUpperCase();
    expect(label).toBe(LABELS[locale].toUpperCase());
    expect(() => hasDot(label, widthOf(label) - 1, 0)).not.toThrow();
    for (let column = 0; column < widthOf(label); column += 6) hasDot(label, column, 0);
  }
  expect(() => hasDot('É', 0, 0)).toThrow(RangeError);
});

const listenTo = (samples: Int16Array) => {
  const loudest = (from: number, to: number): number =>
    samples
      .subarray(Math.round(from * SAMPLE_RATE), Math.round(to * SAMPLE_RATE))
      .reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
  /** A tone crosses zero twice in each of its waves. */
  const pitch = (from: number, to: number): number => {
    const part = samples.subarray(Math.round(from * SAMPLE_RATE), Math.round(to * SAMPLE_RATE));
    let crossings = 0;
    part.forEach((sample, index) => {
      if (index > 0 && sample < 0 !== (part[index - 1] ?? 0) < 0) crossings += 1;
    });
    return crossings / 2 / (to - from);
  };
  return { loudest, pitch };
};

describe('a sound', () => {
  it.each([1, 2, 10, 11, MEDIA_LIMITS.seconds])(
    'of %i seconds is a valid WAV file of exactly this length',
    async (seconds) => {
      const file = await makeSound(seconds, 'en');
      expect(file).toMatchObject({ mime: 'audio/wav', extension: 'wav', title: 'Simulated audio' });
      const { format, samples, texts } = readWav(file.bytes);
      // PCM, one channel, 2 bytes and 16 bits for each sample.
      expect(format).toEqual([1, 1, 2, 16, SAMPLE_RATE, SAMPLE_RATE * 2]);
      expect(samples.length).toBe(seconds * SAMPLE_RATE);
      expect(texts).toEqual({
        INAM: 'Simulated audio',
        ICMT: LABELS.en,
        ISFT: 'AI Hub',
        ICRD: '2026-12-26',
      });
      const said = seconds === 1 ? 'Length: 1 second.' : `Length: ${seconds} seconds.`;
      expect(JSON.stringify(ArtifactPreviewSchema.parse(file.preview))).toContain(said);
    },
  );

  it.each([
    [1, [0, 0.52]],
    [2, [0, 1.52]],
    [25, [0, 10, 20, 24.52]],
  ])('of %i seconds has three beeps at the seconds %j', async (seconds, starts) => {
    const { samples } = readWav((await makeSound(seconds)).bytes);
    const { loudest, pitch } = listenTo(samples);
    for (const start of starts) {
      for (const beep of [0, 0.16, 0.32]) {
        const at = start + beep;
        expect(loudest(at, at + 0.08)).toBeGreaterThan(12_000);
        expect(Math.abs(pitch(at + 0.01, at + 0.07) - 1_760)).toBeLessThan(40);
        expect(loudest(at + 0.081, at + 0.159)).toBe(0);
      }
    }
    expect(loudest(0, seconds)).toBeLessThan(32_767);
  });

  it('has quieter and lower tones between the signals', async () => {
    const { samples } = readWav((await makeSound(25)).bytes);
    const { loudest, pitch } = listenTo(samples);
    expect(pitch(3.1, 3.4)).toBeLessThan(500);
    expect(loudest(3, 4)).toBeGreaterThan(5_000);
  });

  it('is only finished with all its parts, and not after a stop', async () => {
    const audio = createAudio({ seconds: 30, locale: 'id', createdAt });
    expect(audio.parts).toBe(3);
    await audio.addPart(signal);
    await audio.addPart(signal);
    expect(() => audio.finish()).toThrow(TypeError);
    const reason = new Error('Stopped');
    const stop = new AbortController();
    const work = audio.addPart(stop.signal);
    setImmediate(() => stop.abort(reason));
    await expect(work).rejects.toBe(reason);
    expect(() => audio.finish()).toThrow(TypeError);
  });

  it.each([0, 1.5, MEDIA_LIMITS.seconds + 1])('cannot have %d seconds', (seconds) => {
    expect(() => createAudio({ seconds, locale: 'id', createdAt })).toThrow(RangeError);
  });
});
