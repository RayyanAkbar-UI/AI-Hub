import {
  ArtifactSchema,
  type Artifact,
  type Locale,
  type OutputFormat,
  type Uuid,
} from '@ai-hub/contracts';
import { FILE_MODULES, PREVIEW_FILES, SAMPLE_FILES } from './catalog.ts';

const NOTE_TEXT = `# AI Hub: berkas contoh / sample file

> Contoh simulasi, bukan hasil AI. / Simulated sample, not an AI result.

## Bahasa Indonesia

Berkas ini membuktikan bahwa unduhan berfungsi tanpa koneksi internet.

- Tujuan: tuliskan hasil yang Anda inginkan.
- Konteks: sertakan fakta yang perlu diketahui.
- Keluaran: jelaskan format dan panjangnya.

## English

This file shows that downloads work without an internet connection.

- Goal: write down the result you want.
- Context: include the facts that matter.
- Output: describe the format and length.
`;

const NOTE = {
  id: '5b0c1f7e-3f0a-4d57-9f0e-2a6c8f1d4b10',
  displayName: 'ai-hub-contoh-sample.md',
  mime: 'text/markdown',
  extension: 'md',
  sha256: 'cc25be1b4bf424ecd45de2092eac3e3cf7349dedae7b3e3123c6264270bbe21a',
  sizeBytes: 549,
};

const describe = (file: {
  readonly id: Uuid;
  readonly displayName: string;
  readonly mime: string;
  readonly extension: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly previewArtifactId?: Uuid;
}): Artifact => {
  const { id, displayName, mime, extension, sha256, sizeBytes, previewArtifactId } = file;
  return ArtifactSchema.parse({
    id,
    displayName,
    mime,
    extension,
    sha256,
    sizeBytes,
    ...(previewArtifactId && { previewArtifactId }),
    ownerId: null,
    jobId: null,
    storageKey: `fixtures/${displayName}`,
    sourceMode: 'mock',
    createdAt: '2026-12-23T00:00:00.000Z',
  });
};

/** Without the previews, which belong to another file and are found by their ID. */
export const sampleArtifacts: readonly Artifact[] = [describe(NOTE), ...SAMPLE_FILES.map(describe)];
const previews: readonly Artifact[] = PREVIEW_FILES.map(describe);

export const findSample = (id: Uuid): Artifact | undefined =>
  [...sampleArtifacts, ...previews].find((artifact) => artifact.id === id);

/** The prepared result of a task that produces a file, in the language of its answer. */
export const sampleFileFor = (format: OutputFormat, locale: Locale): Artifact | null => {
  const file = SAMPLE_FILES.find((item) => item.outputFormat === format && item.locale === locale);
  return file ? describe(file) : null;
};

/** Undefined for an unknown ID. */
export const loadSampleBytes = async (id: Uuid): Promise<Uint8Array<ArrayBuffer> | undefined> => {
  if (id === NOTE.id) return new TextEncoder().encode(NOTE_TEXT);
  if (!Object.hasOwn(FILE_MODULES, id)) return undefined;
  const module = await FILE_MODULES[id]?.();
  return module && Uint8Array.from(atob(module.default), (character) => character.charCodeAt(0));
};
