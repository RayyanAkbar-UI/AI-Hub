import type { Artifact, ArtifactPreview, LocalState } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ArtifactReference } from '../src/ArtifactTile.tsx';
import { CreatedFiles, CreationRules } from '../src/CreatedFile.tsx';
import { FilesContext, type Files } from '../src/files.ts';
import { checkRoom, formatSize } from '../src/memory.ts';
import { noticeText } from '../src/notice-text.ts';
import { PreferencesProvider, type PreferenceStores } from '../src/preferences.tsx';
import { PreviewContent, withLevels } from '../src/Preview.tsx';
import { SERVER_TEXTS } from '../src/server-texts.ts';
import { UsedContext } from '../src/UsedContext.tsx';

const uuid = (n: number): string => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const fileOf = (n: number, change: Partial<Artifact> = {}): Artifact => ({
  id: uuid(n),
  ownerId: uuid(1),
  jobId: uuid(2),
  displayName: `laporan-${n}.docx`,
  mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  extension: 'docx',
  sha256: 'a'.repeat(64),
  sizeBytes: 2_048,
  storageKey: 'x',
  sourceMode: 'mock',
  createdAt: `2026-12-25T04:00:${n}.000Z`,
  ...change,
});
const sample = fileOf(50, { ownerId: null, displayName: 'contoh.docx' });

const fixed = <T>(value: T) => ({
  get: () => value,
  set: () => undefined,
  migrate: () => undefined,
  adopt: () => undefined,
  subscribe: () => () => undefined,
});
const unused = () => Promise.reject(new Error('unused'));
const createdWith = (...items: Artifact[]): Files['created'] => ({
  items,
  download: unused,
  remove: unused,
  preview: unused,
  read: unused,
});

describe.each(['id', 'en'] as const)('created files in %s', (locale) => {
  const t = createTranslator(locale);
  const stores: PreferenceStores = {
    locale: fixed(locale),
    theme: fixed('dark'),
    intro: fixed('done'),
  };
  const render = (children: ReactNode, files: Partial<Files> = {}): string =>
    renderToStaticMarkup(
      createElement(
        PreferencesProvider,
        { stores, replacements: SERVER_TEXTS, children: null },
        createElement(
          FilesContext,
          {
            value: {
              samples: [sample],
              download: unused,
              read: unused,
              isGone: () => true,
              ...files,
            },
          },
          children,
        ),
      ),
    );
  const reference = (props: Parameters<typeof ArtifactReference>[0], files: Partial<Files>) =>
    render(createElement(ArtifactReference, props), files);

  it('are told apart from samples, deleted files and files that are not in the library yet', () => {
    const file = fileOf(11);
    const files = { created: createdWith(file) };
    const known = reference({ id: file.id }, files);
    expect(known).toContain(t('created.origin'));
    expect(known).toContain(t('history.simulatedBadge'));
    expect(known).toContain(t('format.docx'));
    expect(known.match(/<button/g)).toHaveLength(3);

    expect(reference({ id: sample.id }, files)).toContain(t('artifact.origin'));
    expect(reference({ id: uuid(12) }, files)).toContain(t('created.deleted'));
    const unsure = { ...files, isGone: () => false };
    expect(reference({ id: uuid(12) }, unsure)).toContain(t('created.unconfirmed'));
    expect(reference({ id: uuid(12) }, unsure)).not.toContain(t('created.deleted'));
    // Before the samples are here, nobody knows.
    expect(reference({ id: uuid(12) }, { ...files, samples: [] })).toBe('');
    // The demo creates none.
    expect(reference({ id: uuid(12) }, {})).toContain(t('artifact.missing'));

    const arrived = fileOf(12);
    const early = reference({ id: arrived.id, arrived }, files);
    expect(early).toContain(arrived.displayName);
    expect(early).not.toContain('<button');
  });

  it('and their sources are called deleted only if that is certain', () => {
    const used = [
      { source: 'note', sourceId: uuid(21), usedChars: 5, isPartial: false },
      { source: 'file', sourceId: uuid(22), usedChars: 5, isPartial: false },
    ] as const;
    const list = createElement(UsedContext, {
      items: used,
      state: { notes: [], files: [], instructions: [] },
    });
    const certain = render(list);
    expect(certain).toContain(t('context.noteGone'));
    expect(certain).toContain(t('context.fileGone'));
    expect(certain).not.toContain(t('context.unconfirmed'));
    const unsure = render(list, { isGone: () => false });
    expect(unsure.split(t('context.unconfirmed'))).toHaveLength(3);
    expect(unsure).not.toContain(t('context.noteGone'));
    expect(unsure).not.toContain(t('context.fileGone'));
  });

  it('leave their name, size and fingerprint behind, and the question before a deletion says so', () => {
    const kept = {
      id: /Nama, ukuran, dan sidik digital berkas tetap tersimpan .* sampai akun dihapus\./,
      en: /name, size and digital fingerprint of the file stay .* until the account is deleted\./,
    };
    expect(t('created.deleteBody')).toMatch(kept[locale]);
  });

  it('have the same word for their size as the samples', () => {
    const words = { id: ['1 byte', '47 byte'], en: ['1 byte', '47 bytes'] };
    const sizes = [1, 47];
    expect(sizes.map((bytes) => formatSize(locale, bytes))).toEqual(words[locale]);
    expect(sizes.map((bytes) => t('artifact.meta', { extension: 'CSV', bytes }))).toEqual(
      words[locale].map((size) => `CSV · ${size}`),
    );
  });

  it('are listed with the newest first, and never in the demo', () => {
    const list = createElement(CreatedFiles, { space: { usedBytes: 0, limitBytes: 1_024 } });
    const html = render(list, { created: createdWith(fileOf(11), fileOf(13), fileOf(12)) });
    expect(html.match(/laporan-\d+\.docx(?=<\/p>)/g)).toEqual([
      'laporan-13.docx',
      'laporan-12.docx',
      'laporan-11.docx',
    ]);
    expect(render(list, { created: createdWith() })).toContain(t('created.empty'));
    expect(render(list)).toBe('');
  });

  it('say before a task what it costs and that there is no room', () => {
    const rules = (usedBytes: number, files: Partial<Files>): string =>
      render(createElement(CreationRules, { space: { usedBytes, limitBytes: 100 } }), files);
    const files = { created: createdWith() };
    expect(rules(99, files)).toContain(t('created.charge'));
    expect(rules(99, files)).not.toContain(t('created.spaceFull'));
    expect(rules(100, files)).toContain(t('created.spaceFull'));
    expect(rules(100, {})).toBe('');
  });

  it('say after a task that room was missing, and not credits', () => {
    const notice = {
      kind: 'ended',
      ending: { kind: 'error', code: 'store_full' },
      credits: { used: 0, released: 10, held: 0 },
      hasMissedAction: false,
    } as const;
    expect(noticeText(t, notice)).toBe(
      `${t('created.storeFull')} ${t('server.runCredits', { used: 0, released: 10 })}`,
    );
  });

  it('show their content as text, whatever it is', () => {
    const attack = '<img src=x onerror=alert(1)>';
    const preview: ArtifactPreview = {
      sections: [
        {
          title: attack,
          blocks: [
            { type: 'heading', level: 3, text: attack },
            { type: 'paragraph', text: attack, footnote: attack },
            { type: 'list', isNumbered: true, items: [attack] },
            { type: 'table', header: [attack], rows: [[attack]] },
            { type: 'page_break' },
          ],
        },
        // A title slide without a subtitle.
        { title: 'Akhir', blocks: [] },
      ],
      isPartial: true,
    };
    const html = render(
      createElement(PreviewContent, { artifact: fileOf(11, { extension: 'pptx' }), preview }),
    );
    expect(html).not.toContain('<img');
    expect(html.match(/&lt;img src=x onerror=alert\(1\)&gt;/g)).toHaveLength(7);
    expect(html).toContain('<th scope="col">');
    expect(html).toContain(t('created.pageBreak'));
    expect(html).toContain(t('created.previewPartial'));
    expect(html).toContain(t('created.slides'));
    expect(html).toMatch(/tabindex="0" role="region" aria-label="[^"]*laporan-11\.docx"/);

    const whole = render(
      createElement(PreviewContent, {
        artifact: fileOf(11),
        preview: { ...preview, isPartial: false },
      }),
    );
    expect(whole).not.toContain(t('created.previewPartial'));
    expect(whole).not.toContain(t('created.slides'));
  });
});

it('headings of a file never skip a level', () => {
  const levels = (...given: (1 | 2 | 3)[]) =>
    withLevels(given.map((level) => ({ type: 'heading', level, text: 'x' }))).map((block) =>
      block.type === 'heading' ? block.level : null,
    );
  expect(levels(3, 3, 1, 3, 2)).toEqual([4, 5, 4, 5, 5]);
  expect(levels(1, 2, 3)).toEqual([4, 5, 6]);
});

it('the space that the service counts decides about an upload', () => {
  const state = { files: [] } as unknown as LocalState;
  expect(checkRoom(state, uuid(1), 10, { usedBytes: 90, limitBytes: 100 })).toBeNull();
  expect(checkRoom(state, uuid(1), 11, { usedBytes: 90, limitBytes: 100 })).toBe('room');
  expect(checkRoom(state, uuid(1), 11, null)).toBeNull();
});
