/**
 * Writes one file of every kind, for a check with other software.
 * Usage: node write-examples.ts OUTPUT_DIRECTORY, then python3 check-files.py OUTPUT_DIRECTORY
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAudio, IMAGE_SIZES, renderImage, type ImageShape } from '../src/index.ts';

const out = process.argv[2];
if (!out) throw new Error('Name the output directory');
mkdirSync(out, { recursive: true });

const { signal } = new AbortController();
const createdAt = '2026-12-26T00:00:00.000Z';
for (const locale of ['id', 'en'] as const) {
  for (const shape of Object.keys(IMAGE_SIZES) as ImageShape[]) {
    for (const number of [1, 2, 3, 4]) {
      const request = { shape, number, count: 4, locale, createdAt };
      const { bytes } = await renderImage(request, signal);
      writeFileSync(join(out, `${locale}-${shape}-${number}.png`), bytes);
    }
  }
  for (const seconds of [1, 2, 10, 11, 30]) {
    const audio = createAudio({ seconds, locale, createdAt });
    for (let part = 0; part < audio.parts; part += 1) await audio.addPart(signal);
    writeFileSync(join(out, `${locale}-${seconds}.wav`), audio.finish().bytes);
  }
}
