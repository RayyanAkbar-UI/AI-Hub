import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  AccountExportSchema,
  ArtifactPreviewSchema,
  DOCUMENT_LIMITS,
  DocumentPlanSchema,
  FileNameSchema,
  LocalStateSchema,
  MAX_CONTEXT_CHARS,
  MAX_CONTEXT_ITEMS,
  MAX_PREVIEW_SECTIONS,
  MAX_UPLOAD_BYTES,
  MessageSchema,
  RunEventSchema,
  SaveNoteRequestSchema,
  SetMemoryConsentRequestSchema,
  TaskRequestSchema,
  UploadFileRequestSchema,
  type LocalState,
  type SaveNoteInput,
  type SetConsentInput,
  type UploadFileInput,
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

describe('preview of a created file', () => {
  const section = (...blocks: unknown[]) => ({ title: null, blocks });
  const isPreview = (...sections: unknown[]) =>
    accepts(ArtifactPreviewSchema, { sections, isPartial: false });

  it('has only the kinds of blocks that a plan has', () => {
    expect(isPreview()).toBe(true);
    expect(isPreview({ title: 'Lembar', blocks: [] }, section(paragraph('a')))).toBe(true);
    for (const block of [
      { type: 'html', text: '<b>' },
      { ...paragraph('a'), link: 'x' },
    ]) {
      expect(isPreview(section(block)), JSON.stringify(block)).toBe(false);
    }
    expect(accepts(ArtifactPreviewSchema, { sections: [] })).toBe(false);
  });

  it('has a limit for its sections and for all of its text', () => {
    const many = (count: number) => Array.from({ length: count }, () => section(paragraph('a')));
    expect(isPreview(...many(MAX_PREVIEW_SECTIONS))).toBe(true);
    expect(isPreview(...many(MAX_PREVIEW_SECTIONS + 1))).toBe(false);
    const long = Array.from({ length: DOCUMENT_LIMITS.totalChars / 10_000 }, () =>
      paragraph('a'.repeat(10_000)),
    );
    expect(isPreview(section(...long))).toBe(false);
    expect(isPreview(section(...long.slice(1)))).toBe(true);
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

  it('limits an upload to the exact byte before it is decoded', () => {
    const upload = (contentBase64: string) => ({
      id: uuid(1),
      name: 'a.txt',
      contentBase64,
      memoryRevision: 1,
      epoch: uuid(2),
    });
    const base64 = (bytes: number) => Buffer.alloc(bytes, 'a').toString('base64');
    for (const bytes of [1, 2, 3, MAX_UPLOAD_BYTES - 1, MAX_UPLOAD_BYTES]) {
      expect(accepts(UploadFileRequestSchema, upload(base64(bytes))), `${bytes}`).toBe(true);
    }
    for (const over of [1, 2, 3, 4]) {
      const content = base64(MAX_UPLOAD_BYTES + over);
      expect(accepts(UploadFileRequestSchema, upload(content)), `+${over}`).toBe(false);
    }
    for (const content of ['', 'not base64!', 'YQ', 'YQ=', '====']) {
      expect(accepts(UploadFileRequestSchema, upload(content)), content).toBe(false);
    }
  });

  it('needs the revision of the consent for everything that adds or allows', () => {
    const consent = { granted: true, consentVersion: '1', displayedLocale: 'id', epoch: uuid(2) };
    for (const [schema, body] of [
      [SaveNoteRequestSchema, { text: 'Catatan', epoch: uuid(2) }],
      [SetMemoryConsentRequestSchema, consent],
      [
        UploadFileRequestSchema,
        { id: uuid(1), name: 'a.txt', contentBase64: 'YQ==', epoch: uuid(2) },
      ],
    ] as const) {
      expect(accepts(schema, body)).toBe(false);
      expect(accepts(schema, { ...body, memoryRevision: 0 })).toBe(true);
    }
  });

  it('carries the revision from the state on the screen to the request', () => {
    expectTypeOf<LocalState['memoryRevision']>().toEqualTypeOf<number>();
    expectTypeOf<UploadFileInput['memoryRevision']>().toEqualTypeOf<number>();
    expectTypeOf<SaveNoteInput['memoryRevision']>().toEqualTypeOf<number | undefined>();
    expectTypeOf<SetConsentInput['memoryRevision']>().toEqualTypeOf<number | undefined>();
    const { shape } = TaskRequestSchema;
    expect(accepts(shape.memoryRevision, undefined)).toBe(true);
    expect(accepts(shape.memoryRevision, 3)).toBe(true);
    expect(accepts(shape.memoryRevision, -1)).toBe(false);
  });

  const item = (n: number, usedChars = 1) => ({
    source: 'note',
    sourceId: uuid(n),
    usedChars,
    isPartial: false,
  });
  const contextEvent = (items: unknown[]) => ({
    runId: uuid(1),
    seq: 2,
    timestamp: at,
    kind: 'context.used',
    payload: { items },
  });
  const answer = (usedContext: unknown[]) => ({
    id: uuid(1),
    conversationId: uuid(2),
    parentId: null,
    role: 'assistant',
    contentParts: [{ type: 'text', text: 'Jawaban' }],
    modelId: 'mock-a',
    mode: 'mock',
    createdAt: at,
    usedContext,
  });

  it.each([
    ['event', RunEventSchema, contextEvent],
    ['stored answer', MessageSchema, answer],
  ] as const)('limits what a task was given, in the %s', (_name, schema, wrap) => {
    const fits = (items: unknown[]) => accepts(schema, wrap(items));
    const full = Array.from({ length: MAX_CONTEXT_ITEMS }, (_, n) => item(n + 10));
    expect(fits([])).toBe(true);
    expect(fits(full)).toBe(true);
    expect(fits([...full, item(99)])).toBe(false);
    expect(fits([item(1, MAX_CONTEXT_CHARS)])).toBe(true);
    expect(fits([item(1, MAX_CONTEXT_CHARS - 1), item(2)])).toBe(true);
    expect(fits([item(1, MAX_CONTEXT_CHARS), item(2)])).toBe(false);
    expect(fits([item(1), item(1)])).toBe(false);
  });

  it('keeps no name or text of a source', () => {
    for (const extra of [{ text: 'isi' }, { label: 'Kata pertama' }, { name: 'a.txt' }]) {
      expect(accepts(RunEventSchema, contextEvent([{ ...item(1), ...extra }]))).toBe(false);
    }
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
    expect(state).toMatchObject({ files: [], artifacts: [], memoryRevision: 0 });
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
