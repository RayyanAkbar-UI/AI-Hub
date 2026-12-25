import {
  type ArtifactPreview,
  ArtifactPreviewSchema,
  DOCUMENT_LIMITS,
  type DocumentPlan,
  type Locale,
} from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import { renderDocument } from '../src/index.ts';
import { largestPlans } from './largest.ts';
import { HOSTILE, requestFor } from './plans.ts';

const preview = async (plan: DocumentPlan, locale: Locale = 'id'): Promise<ArtifactPreview> => {
  const request = { ...requestFor(plan), locale };
  const file = await renderDocument(request, new AbortController().signal);
  return ArtifactPreviewSchema.parse(file.preview);
};
type Sheet = Extract<DocumentPlan, { format: 'xlsx' }>['sheets'][number];
const workbook = (...sheets: Sheet[]): DocumentPlan => ({ format: 'xlsx', title: 'Buku', sheets });
const number = (value: number) => ({ type: 'number' as const, value });
const wide = (columns: number, rows: number, value: string): Sheet => ({
  name: `S${columns}`,
  columns: Array.from({ length: columns }, (_, i) => ({ header: `K${i}`, format: 'general' })),
  rows: Array.from({ length: rows }, () =>
    Array.from({ length: columns }, () => ({ type: 'text' as const, value })),
  ),
});

describe('the preview of a file', () => {
  it('is the text of a document, unchanged', async () => {
    const blocks = [
      { type: 'heading' as const, level: 1 as const, text: HOSTILE[4] },
      { type: 'paragraph' as const, text: HOSTILE[0], footnote: 'Catatan' },
      { type: 'page_break' as const },
    ];
    for (const format of ['docx', 'pdf'] as const) {
      expect(await preview({ format, title: 'Laporan', blocks })).toEqual({
        sections: [{ title: 'Laporan', blocks }],
        isPartial: false,
      });
    }
  });

  it('has the calculated and formatted values of a sheet, and its chart as a table', async () => {
    const sum = { type: 'aggregate', function: 'SUM', column: 1, firstRow: 0, lastRow: 1 } as const;
    const divide = { type: 'arithmetic', operator: '/', left: 1, right: 0 } as const;
    const plan = workbook({
      name: 'History',
      columns: [
        { header: 'Tanggal', format: 'date' },
        { header: 'Penjualan', format: 'idr' },
      ],
      rows: [
        [{ type: 'date', value: '2026-11-01' }, number(1_250_000)],
        [{ type: 'date', value: '2026-11-02' }, number(750_000)],
        [
          { type: 'text', value: 'Total' },
          { type: 'formula', formula: sum },
        ],
        [{ type: 'empty' }, { type: 'formula', formula: divide }],
      ],
      chart: {
        type: 'bar',
        title: 'Per hari',
        labelColumn: 0,
        valueColumns: [1],
        firstRow: 0,
        lastRow: 1,
      },
    });
    const shown = (await preview(plan)).sections;
    const text = JSON.stringify(shown).replaceAll('\u00a0', ' ');
    expect(JSON.parse(text)).toEqual([
      {
        // Excel keeps the name "History" for itself, so the file has this one.
        title: 'History_',
        blocks: [
          {
            type: 'table',
            header: ['Tanggal', 'Penjualan'],
            rows: [
              ['1 Nov 2026', 'Rp 1.250.000'],
              ['2 Nov 2026', 'Rp 750.000'],
              ['Total', 'Rp 2.000.000'],
              ['', '#DIV/0!'],
            ],
          },
          { type: 'heading', level: 2, text: 'Per hari' },
          {
            type: 'table',
            header: ['Tanggal', 'Penjualan'],
            rows: [
              ['1 Nov 2026', 'Rp 1.250.000'],
              ['2 Nov 2026', 'Rp 750.000'],
            ],
          },
        ],
      },
    ]);
    expect(JSON.stringify(await preview(plan, 'en'))).toContain('Nov 1, 2026');
  });

  it('has one section for each slide, with its numbers and notes', async () => {
    const plan: DocumentPlan = {
      format: 'pptx',
      title: 'Rapat',
      slides: [
        { layout: 'title', title: 'Pembuka' },
        { layout: 'bullets', title: 'Isi', bullets: ['Satu', 'Dua'], notes: 'Pelan' },
        { layout: 'table', title: 'Tabel', header: ['A'], rows: [['1']] },
        {
          layout: 'chart',
          title: 'Grafik',
          chartType: 'line',
          labels: ['Jan', 'Feb'],
          series: [{ name: 'Kopi', values: [1.5, 2_000] }],
        },
      ],
    };
    const chart = (first: string, values: [string, string]) => ({
      type: 'table',
      header: [first, 'Kopi'],
      rows: [
        ['Jan', values[0]],
        ['Feb', values[1]],
      ],
    });
    for (const [locale, notes, table] of [
      ['id', 'Catatan pembicara', chart('Kategori', ['1,5', '2.000'])],
      ['en', 'Speaker notes', chart('Category', ['1.5', '2,000'])],
    ] as const) {
      expect(await preview(plan, locale)).toEqual({
        sections: [
          { title: 'Pembuka', blocks: [] },
          {
            title: 'Isi',
            blocks: [
              { type: 'list', isNumbered: false, items: ['Satu', 'Dua'] },
              { type: 'heading', level: 3, text: notes },
              { type: 'paragraph', text: 'Pelan' },
            ],
          },
          { title: 'Tabel', blocks: [{ type: 'table', header: ['A'], rows: [['1']] }] },
          { title: 'Grafik', blocks: [table] },
        ],
        isPartial: false,
      });
    }
  });

  it('is cut at the size of a table, and says so', async () => {
    const { tableColumns, tableRows } = DOCUMENT_LIMITS;
    const sizeOf = async (columns: number, rows: number) => {
      const { sections, isPartial } = await preview(workbook(wide(columns, rows, 'x')));
      const [table] = sections[0]?.blocks ?? [];
      if (table?.type !== 'table') throw new Error('No table');
      return [table.header.length, table.rows.length, isPartial];
    };
    expect(await sizeOf(tableColumns, tableRows)).toEqual([tableColumns, tableRows, false]);
    expect(await sizeOf(tableColumns + 1, 1)).toEqual([tableColumns, 1, true]);
    expect(await sizeOf(1, tableRows + 1)).toEqual([1, tableRows, true]);
  });

  it('is cut where all of its text gets too long, and stays valid', async () => {
    // Numbers cost a plan nothing, but the preview shows them as text.
    const sheets = Array.from({ length: 10 }, (_, index): Sheet => ({
      ...wide(10, 200, 'x'),
      name: `Lembar ${index}`,
      rows: Array.from({ length: 200 }, () =>
        Array.from({ length: 10 }, () => number(123_456_789_012.345)),
      ),
    }));
    const { sections, isPartial } = await preview(workbook(...sheets));
    expect(isPartial).toBe(true);
    expect(sections.length).toBeGreaterThan(3);
    expect(sections.length).toBeLessThan(10);
  });

  it.each(largestPlans())('of the largest plan is valid: %s', async (_name, plan) => {
    const { sections } = await preview(plan);
    expect(sections.length).toBeGreaterThan(0);
  });
});
