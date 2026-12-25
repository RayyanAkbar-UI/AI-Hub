import { describe, expect, it } from 'vitest';
import {
  AccountExportSchema,
  DOCUMENT_LIMITS,
  DocumentPlanSchema,
  FileNameSchema,
  LocalStateSchema,
  MAX_CONTEXT_ITEMS,
  MAX_UPLOAD_BYTES,
  RunEventSchema,
  UploadFileRequestSchema,
} from '../src/index.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = '2026-12-25T04:00:00.000Z';
const accepts = (
  schema: { safeParse(value: unknown): { success: boolean } },
  value: unknown,
): boolean => schema.safeParse(value).success;
const isPlan = (value: unknown): boolean => accepts(DocumentPlanSchema, value);

const withBlocks = (...blocks: unknown[]) => ({ format: 'docx', title: 'Laporan', blocks });
const paragraph = (text: string) => ({ type: 'paragraph', text });
const number = (value: number) => ({ type: 'number', value });
const formula = (value: object) => ({ type: 'formula', formula: value });
const columns = [
  { header: 'Bulan', format: 'general' },
  { header: 'Penjualan', format: 'idr' },
];
const withSheet = (changes: object = {}) => ({
  format: 'xlsx',
  title: 'Penjualan',
  sheets: [
    {
      name: 'Ringkasan',
      columns,
      rows: [
        [{ type: 'text', value: '=1+1' }, number(10)],
        [{ type: 'empty' }, number(20)],
      ],
      ...changes,
    },
  ],
});
const withSlide = (slide: object) => ({ format: 'pptx', title: 'Rapat', slides: [slide] });

describe('plan of a document', () => {
  it('accepts text documents, and only the listed kinds of blocks', () => {
    const plan = withBlocks(
      { type: 'heading', level: 1, text: 'Pendahuluan' },
      { ...paragraph('Baris satu\nbaris dua\tdan “kutipan” 🙂'), footnote: 'Catatan' },
      { type: 'list', isNumbered: true, items: ['Satu', 'Dua'] },
      { type: 'table', header: ['A', 'B'], rows: [['1', '']] },
      { type: 'page_break' },
    );
    expect(isPlan(plan)).toBe(true);
    expect(isPlan({ ...plan, format: 'pdf' })).toBe(true);
    expect(isPlan(withBlocks())).toBe(false);
    for (const block of [
      { type: 'html', text: '<b>x</b>' },
      { type: 'image', url: 'https://example.com/a.png' },
      { ...paragraph('x'), link: 'https://example.com' },
      { type: 'heading', level: 4, text: 'x' },
      { type: 'table', header: ['A', 'B'], rows: [['1']] },
    ]) {
      expect(isPlan(withBlocks(block)), JSON.stringify(block)).toBe(false);
    }
  });

  it('refuses text that would break a file', () => {
    for (const text of ['a\u0000b', 'a\u000Bb', 'a\u001Bb', 'a\uD800b', 'a\uFFFFb', '   ']) {
      expect(isPlan(withBlocks(paragraph(text))), JSON.stringify(text)).toBe(false);
    }
    expect(isPlan(withBlocks({ type: 'heading', level: 1, text: 'a\nb' }))).toBe(false);
    expect(isPlan({ ...withBlocks(paragraph('x')), title: 'a\nb' })).toBe(false);
  });

  it('limits all text together', () => {
    const count = DOCUMENT_LIMITS.totalChars / 10_000;
    const long = Array.from({ length: count }, () => paragraph('a'.repeat(10_000)));
    expect(isPlan(withBlocks(...long))).toBe(false);
    expect(isPlan(withBlocks(...long.slice(1)))).toBe(true);
  });

  it('knows formulas only as data, within the sheet', () => {
    const rowsWith = (cell: object) => withSheet({ rows: [[cell, number(1)]] });
    const sum = { type: 'aggregate', function: 'SUM', column: 1, firstRow: 0, lastRow: 0 };
    const divide = { type: 'arithmetic', operator: '/', left: { column: 1, row: 0 }, right: 2 };
    expect(isPlan(withSheet())).toBe(true);
    expect(isPlan(rowsWith(formula(sum)))).toBe(true);
    expect(isPlan(rowsWith(formula(divide)))).toBe(true);
    for (const refused of [
      '=SUM(B1:B2)',
      { ...sum, function: 'WEBSERVICE' },
      { ...sum, column: 2 },
      { ...sum, lastRow: 1 },
      { ...sum, firstRow: 1 },
      { ...divide, left: { column: 0, row: 5 } },
      { ...divide, left: 'A1' },
      { ...divide, operator: '&' },
    ]) {
      expect(isPlan(rowsWith({ type: 'formula', formula: refused })), JSON.stringify(refused)).toBe(
        false,
      );
    }
  });

  it('refuses sheets that Excel could not open', () => {
    for (const changes of [
      { name: 'a/b' },
      { name: "'a" },
      { name: 'a'.repeat(32) },
      { rows: [[number(1)]] },
      { rows: [[number(1), number(Infinity)]] },
    ]) {
      expect(isPlan(withSheet(changes)), JSON.stringify(changes)).toBe(false);
    }
    const [sheet] = withSheet().sheets;
    const both = (name: string) => ({ ...withSheet(), sheets: [sheet, { ...sheet, name }] });
    expect(isPlan(both('Rincian'))).toBe(true);
    expect(isPlan(both('RINGKASAN'))).toBe(false);
  });

  it('limits all cells of a workbook together', () => {
    const rows = Array.from({ length: 2_000 }, () => [number(1), number(2)]);
    const sheets = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ name: `S${index}`, columns, rows }));
    expect(isPlan({ ...withSheet(), sheets: sheets(5) })).toBe(true);
    expect(isPlan({ ...withSheet(), sheets: sheets(6) })).toBe(false);
  });

  it('accepts a chart only of cells that exist', () => {
    const chart = {
      type: 'bar',
      title: 'Penjualan',
      labelColumn: 0,
      valueColumns: [1],
      firstRow: 0,
      lastRow: 1,
    };
    expect(isPlan(withSheet({ chart }))).toBe(true);
    for (const changes of [
      { lastRow: 2 },
      { valueColumns: [2] },
      { firstRow: 1, lastRow: 0 },
      { type: 'pie', valueColumns: [0, 1] },
    ]) {
      expect(isPlan(withSheet({ chart: { ...chart, ...changes } }))).toBe(false);
    }
  });

  it('accepts slides whose parts fit together', () => {
    const chart = {
      layout: 'chart',
      title: 'Penjualan',
      chartType: 'line',
      labels: ['Jan', 'Feb'],
      series: [{ name: 'Kopi', values: [1, 2] }],
    };
    expect(isPlan(withSlide({ layout: 'title', title: 'Rapat', notes: 'Baca pelan' }))).toBe(true);
    expect(isPlan(withSlide(chart))).toBe(true);
    expect(isPlan(withSlide({ ...chart, labels: ['Jan'] }))).toBe(false);
    const two = [...chart.series, { name: 'Teh', values: [3, 4] }];
    expect(isPlan(withSlide({ ...chart, series: two }))).toBe(true);
    expect(isPlan(withSlide({ ...chart, chartType: 'pie', series: two }))).toBe(false);
    const bullets = Array.from({ length: DOCUMENT_LIMITS.bullets + 1 }, () => 'x');
    expect(isPlan(withSlide({ layout: 'bullets', title: 'x', bullets }))).toBe(false);
  });
});

describe('files and context', () => {
  it('refuses names that could be a path or hide their ending', () => {
    for (const name of ['catatan.txt', 'Rapat 25 Desember.md', 'データ.csv']) {
      expect(accepts(FileNameSchema, name), name).toBe(true);
    }
    for (const name of [
      '',
      '../a.txt',
      'a/b.txt',
      'a\\b.txt',
      'C:a.txt',
      '.env',
      'a.txt.',
      'a.txt ',
      'a\u0000.txt',
      'a\n.txt',
      'a\u202Etxt.exe',
    ]) {
      expect(accepts(FileNameSchema, name), JSON.stringify(name)).toBe(false);
    }
  });

  it('limits an upload before it is decoded', () => {
    const upload = (contentBase64: string) => ({
      id: uuid(1),
      name: 'a.txt',
      contentBase64,
      epoch: uuid(2),
    });
    const base64 = (bytes: number) => Buffer.alloc(bytes, 'a').toString('base64');
    expect(accepts(UploadFileRequestSchema, upload(base64(MAX_UPLOAD_BYTES)))).toBe(true);
    expect(accepts(UploadFileRequestSchema, upload(base64(MAX_UPLOAD_BYTES + 3)))).toBe(false);
    expect(accepts(UploadFileRequestSchema, upload(''))).toBe(false);
    expect(accepts(UploadFileRequestSchema, upload('not base64!'))).toBe(false);
  });

  it('names the sources of a task, and never their text', () => {
    const item = {
      source: 'file',
      sourceId: uuid(3),
      label: 'catatan.txt',
      usedChars: 120,
      isPartial: true,
    };
    const event = (items: unknown[]) => ({
      runId: uuid(1),
      seq: 2,
      timestamp: at,
      kind: 'context.used',
      payload: { items },
    });
    expect(accepts(RunEventSchema, event([]))).toBe(true);
    expect(accepts(RunEventSchema, event([item]))).toBe(true);
    expect(accepts(RunEventSchema, event([{ ...item, text: 'isi' }]))).toBe(false);
    const many = Array.from({ length: MAX_CONTEXT_ITEMS + 1 }, () => item);
    expect(accepts(RunEventSchema, event(many))).toBe(false);
  });

  it('reads a state and an export that were made before 2.5.0', () => {
    const state = LocalStateSchema.parse({
      schemaVersion: 2,
      epoch: uuid(1),
      origin: 'new',
      projects: [],
      conversations: [],
      messages: [],
      draft: { text: '', taskType: 'ask', modelId: null, editId: uuid(2) },
      simulatedCreditBalance: 100,
    });
    expect(state).toMatchObject({ files: [], artifacts: [] });
    const account = {
      id: uuid(1),
      displayName: 'Penguji',
      role: 'tester',
      mode: 'mock',
      epoch: uuid(2),
      consent: null,
      credits: { granted: 0, reserved: 0, settled: 0, available: 0 },
    };
    const old = { account, email: 'a@contoh.test', consents: [], runs: [], ledger: [] };
    expect(AccountExportSchema.parse(old)).toMatchObject({ projects: [], notes: [], files: [] });
  });
});
