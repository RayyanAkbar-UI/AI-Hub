/**
 * Writes the prepared sounds with the code of `workers/media`.
 * Usage: node audio.ts OUTPUT_DIRECTORY. See ../README.md.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAudio } from '../../../workers/media/src/index.ts';
import { SAMPLE_SECONDS } from '../src/media.ts';

const out = process.argv[2];
if (!out) throw new Error('Name the output directory');

const { signal } = new AbortController();
for (const [locale, name] of [
  ['id', 'contoh-audio-nada'],
  ['en', 'sample-audio-tones'],
] as const) {
  // The date of all samples.
  const createdAt = '2026-12-23T00:00:00.000Z';
  const audio = createAudio({ seconds: SAMPLE_SECONDS.audio, locale, createdAt });
  for (let part = 0; part < audio.parts; part += 1) await audio.addPart(signal);
  writeFileSync(join(out, `${name}.wav`), audio.finish().bytes);
}
