import { OUTPUT_FORMATS, type Artifact } from '@ai-hub/contracts';
import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findSample, loadSampleBytes, sampleArtifacts, sampleFileFor } from '../src/index.ts';
import { readZip } from './zip.ts';

const MAX_STORED_BYTES = 3 * 1024 * 1024;
const LABEL = /CONTOH SIMULASI|SIMULATED SAMPLE|Contoh simulasi/;

const bytesOf = async ({ id }: Artifact): Promise<Buffer> => {
  const bytes = await loadSampleBytes(id);
  if (!bytes) throw new Error('No file');
  return Buffer.from(bytes);
};
const previewOf = ({ previewArtifactId }: Artifact): Artifact => {
  const preview = previewArtifactId && findSample(previewArtifactId);
  if (!preview) throw new Error('No preview');
  return preview;
};
const produced = sampleArtifacts.filter(({ previewArtifactId }) => previewArtifactId);
const all = [...sampleArtifacts, ...produced.map(previewOf)];
const withExtension = (extension: string) =>
  sampleArtifacts.filter((artifact) => artifact.extension === extension);

/** What each type of file starts with. */
const SIGNATURES: Readonly<Record<string, readonly [mime: string, start: string]>> = {
  md: ['text/markdown', '# '],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'PK\x03\x04'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'PK\x03\x04'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'PK\x03\x04'],
  pdf: ['application/pdf', '%PDF-1.'],
  png: ['image/png', '\x89PNG\r\n\x1a\n'],
  webm: ['video/webm', '\x1a\x45\xdf\xa3'],
  webp: ['image/webp', 'RIFF'],
  wav: ['audio/wav', 'RIFF'],
};

describe('sample files', () => {
  it('exist for every format in both languages, with a preview', () => {
    for (const format of [...OUTPUT_FORMATS.create, ...OUTPUT_FORMATS.studio]) {
      const [id, en] = [sampleFileFor(format, 'id'), sampleFileFor(format, 'en')];
      if (!id || !en) throw new Error(`No ${format} file`);
      expect(id.displayName).toMatch(/^contoh-/);
      expect(en.displayName).toMatch(/^sample-/);
      for (const artifact of [id, en]) {
        expect(sampleArtifacts).toContainEqual(artifact);
        // A sound has no picture. It plays itself.
        if (format === 'audio') expect(artifact.previewArtifactId).toBeUndefined();
        else expect(previewOf(artifact).mime).toBe('image/webp');
      }
    }
    expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
  });

  it('match their description, type, size and SHA-256, and are marked as simulated', async () => {
    for (const artifact of all) {
      const bytes = await bytesOf(artifact);
      expect(bytes.length).toBe(artifact.sizeBytes);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(artifact.sha256);
      expect(artifact.sourceMode).toBe('mock');
      expect(artifact.displayName.endsWith(`.${artifact.extension}`)).toBe(true);
      const [mime, start] = SIGNATURES[artifact.extension] ?? ['', 'unknown'];
      expect(artifact.mime).toBe(mime);
      expect(bytes.toString('latin1', 0, start.length)).toBe(start);
    }
  });

  it('stay below the size limit of the offline worker', () => {
    const files = new URL('../src/files/', import.meta.url);
    const sizes = readdirSync(files).map((name) => statSync(new URL(name, files)).size);
    expect(sizes).toHaveLength(all.length - 1);
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBeLessThan(MAX_STORED_BYTES);
  });

  it('gives nothing for an unknown ID', async () => {
    expect(await loadSampleBytes('00000000-0000-4000-8000-000000000000')).toBeUndefined();
    expect(await loadSampleBytes('toString')).toBeUndefined();
  });
});

describe('Office files', () => {
  it('are complete packages without macros or links to other places', async () => {
    const MAIN = {
      docx: 'word/document.xml',
      xlsx: 'xl/workbook.xml',
      pptx: 'ppt/presentation.xml',
    };
    for (const [extension, main] of Object.entries(MAIN)) {
      expect(withExtension(extension)).toHaveLength(2);
      for (const artifact of withExtension(extension)) {
        const entries = readZip(await bytesOf(artifact));
        const names = [...entries.keys()];
        expect(names).toEqual(expect.arrayContaining(['[Content_Types].xml', '_rels/.rels', main]));
        expect(names.filter((name) => /vba|macro|activeX|externalLink/i.test(name))).toEqual([]);
        const text = [...entries.values()].map((data) => data.toString('utf8')).join('\n');
        expect(text).toMatch(LABEL);
        expect(text).not.toContain('TargetMode="External"');
      }
    }
  });

  it('have a stored result for every formula, because Protected View does not calculate', async () => {
    for (const artifact of withExtension('xlsx')) {
      const entries = readZip(await bytesOf(artifact));
      const sheets = [1, 2, 3].map((n) => entries.get(`xl/worksheets/sheet${n}.xml`)?.toString());
      const xml = sheets.join('');
      const formulas = xml.match(/<f>/g) ?? [];
      expect(formulas.length).toBeGreaterThan(10);
      expect(xml.match(/<f>[^<]+<\/f><v>[\d.]+<\/v>/g)).toHaveLength(formulas.length);
      // The total of the products, of the weeks and of the summary.
      expect(xml.match(/<v>61740000<\/v>/g)).toHaveLength(3);
    }
  });
});

describe('PDF and media', () => {
  it('have a complete PDF with one page and no script', async () => {
    for (const artifact of withExtension('pdf')) {
      const text = (await bytesOf(artifact)).toString('latin1');
      expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
      expect(text.match(/\/Type \/Page\b/g)).toHaveLength(1);
      expect(text).not.toMatch(/\/(?:JavaScript|JS|Launch|URI)\b/);
    }
  });

  it('have a poster and a video of the expected kind', async () => {
    for (const artifact of withExtension('png')) {
      const bytes = await bytesOf(artifact);
      expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1080, 1350]);
    }
    for (const artifact of withExtension('webm')) {
      const text = (await bytesOf(artifact)).toString('latin1');
      expect(text).toContain('webm');
      expect(text).toContain('V_VP9');
      expect(text).not.toContain('A_OPUS');
    }
  });
});
