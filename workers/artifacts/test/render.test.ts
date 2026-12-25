import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import type { DocumentPlan, Locale, RenderRequest } from '@ai-hub/contracts';
import { DOCUMENT_LIMITS, DocumentPlanSchema } from '@ai-hub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  parseRequest,
  RENDER_LIMITS,
  type RenderDocument,
  renderDocument,
  RenderRefusedError,
} from '../src/index.ts';
import { crowdedPlan, examplePlan, HOSTILE, requestFor } from './plans.ts';
import { type Element, findAll, partsOf, readPdf, readXml, textOf } from './read.ts';

const never = new AbortController().signal;
const FORMATS = ['docx', 'xlsx', 'pptx', 'pdf'] as const;
const LABEL = {
  id: 'Hasil simulasi. Tidak dibuat oleh model AI.',
  en: 'Simulated result. Not made by an AI model.',
} as const;
const render = async (plan: DocumentPlan, change: Partial<RenderRequest> = {}) =>
  (await renderDocument({ ...requestFor(plan), ...change }, never)).bytes;
const refusal = async (request: unknown): Promise<unknown> => {
  try {
    await (renderDocument as (...args: unknown[]) => ReturnType<RenderDocument>)(request, never);
  } catch (error) {
    return error instanceof RenderRefusedError ? error.reason : error;
  }
  return 'accepted';
};
const xmlOf = (parts: ReadonlyMap<string, string>, name: string): Element => {
  const part = parts.get(name);
  if (part === undefined) throw new Error(`No part ${name}`);
  return readXml(part);
};
const textsOf = (parts: ReadonlyMap<string, string>, name: string, element: string): string[] =>
  findAll(xmlOf(parts, name), element).map(textOf);

type Cells = Extract<DocumentPlan, { format: 'xlsx' }>['sheets'][number]['rows'];
type Cell = Cells[number][number];
const text = (value: string): Cell => ({ type: 'text', value });
const number = (value: number): Cell => ({ type: 'number', value });
type Formula = Extract<Cell, { type: 'formula' }>['formula'];
type Side = Extract<Formula, { type: 'arithmetic' }>['left'];
const calculate = (left: Side, operator: '+' | '-' | '*' | '/', right: Side): Cell => ({
  type: 'formula',
  formula: { type: 'arithmetic', operator, left, right },
});
const aggregate = (name: 'SUM' | 'AVERAGE' | 'MIN' | 'MAX' | 'COUNT', lastRow: number): Cell => ({
  type: 'formula',
  formula: { type: 'aggregate', function: name, column: 0, firstRow: 0, lastRow },
});
/** How a formula names a cell, so that text in it is a fault also after a later change. */
const guarded = (name: string): string => `IF(ISTEXT(${name}),#VALUE!,${name})`;
const workbook = (rows: Cells): DocumentPlan => ({
  format: 'xlsx',
  title: 'Buku',
  sheets: [
    {
      name: 'Satu',
      columns: (rows[0] ?? []).map((_, i) => ({ header: `K${i}`, format: 'general' })),
      rows,
    },
  ],
});
interface ReadCell {
  readonly type: string | undefined;
  readonly formula: string | undefined;
  readonly value: string | undefined;
}
/** Formula and stored value of each cell below the label and the header. */
const cellsOf = async (rows: Cells): Promise<Record<string, ReadCell>> => {
  const sheet = xmlOf(partsOf(await render(workbook(rows))), 'xl/worksheets/sheet1.xml');
  return Object.fromEntries(
    findAll(sheet, 'c').map((cell) => [
      cell.attributes.r ?? '',
      {
        type: cell.attributes.t,
        formula: findAll(cell, 'f')[0]?.text,
        value: findAll(cell, 'v')[0]?.text ?? findAll(cell, 't')[0]?.text,
      },
    ]),
  );
};

afterEach(() => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
  vi.useRealTimers();
});

describe.each(FORMATS)('%s', (format) => {
  it('is the same file for the same request, at any time', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2001, 1, 1) });
    const first = await render(examplePlan(format, 'id'));
    vi.setSystemTime(Date.UTC(2040, 6, 6));
    vi.spyOn(Math, 'random').mockReturnValue(0.123);
    expect(Buffer.from(await render(examplePlan(format, 'id'))).equals(first)).toBe(true);
  });

  it('reads no file and opens no connection while it works', async () => {
    const calls = [
      ...(['readFileSync', 'openSync', 'readFile', 'open', 'createReadStream'] as const).map(
        (name) => vi.spyOn(fs, name),
      ),
      vi.spyOn(fs.promises, 'readFile'),
      vi.spyOn(fs.promises, 'open'),
      vi.spyOn(net.Socket.prototype, 'connect'),
    ];
    syncBuiltinESMExports();
    await render(crowdedPlan(format));
    for (const call of calls) expect(call).not.toHaveBeenCalled();
  });

  it('stops when the caller stops it', async () => {
    const reason = new Error('The person stopped the task');
    await expect(
      renderDocument(requestFor(examplePlan(format, 'id')), AbortSignal.abort(reason)),
    ).rejects.toBe(reason);
    const controller = new AbortController();
    const running = renderDocument(requestFor(crowdedPlan(format)), controller.signal);
    setImmediate(() => controller.abort(reason));
    await expect(running).rejects.toBe(reason);
  });

  it('refuses a request that is not valid or too large', async () => {
    const request = requestFor(examplePlan(format, 'id'));
    expect(await refusal({ ...request, plan: { ...request.plan, macro: 'x' } })).toBe('invalid');
    expect(await refusal({ ...request, locale: 'fr' })).toBe('invalid');
    expect(await refusal(undefined)).toBe('invalid');
    expect(await refusal({ ...request, plan: { ...request.plan, title: 'a\u0000b' } })).toBe(
      'invalid',
    );
    const endless: Record<string, unknown> = {};
    endless.self = endless;
    expect(await refusal(endless)).toBe('too_large');
    expect(await refusal({ ...request, more: 'x'.repeat(RENDER_LIMITS.requestUnits) })).toBe(
      'too_large',
    );
    expect(await refusal(Array.from({ length: RENDER_LIMITS.requestUnits / 8 }, () => 0))).toBe(
      'too_large',
    );
  });
});

describe('a request as text', () => {
  const bytes = (value: string) => new TextEncoder().encode(value);
  const reasonOf = (value: Uint8Array): unknown => {
    try {
      parseRequest(value);
    } catch (error) {
      return error instanceof RenderRefusedError ? error.reason : error;
    }
    return 'accepted';
  };

  it('is limited before it is parsed', () => {
    const request = requestFor(examplePlan('pptx', 'en'), 'en');
    expect(parseRequest(bytes(JSON.stringify(request)))).toEqual(request);
    const parse = vi.spyOn(JSON, 'parse');
    expect(reasonOf(bytes(`"${'x'.repeat(RENDER_LIMITS.requestBytes)}"`))).toBe('too_large');
    expect(parse).not.toHaveBeenCalled();
    expect(reasonOf(bytes('{'))).toBe('invalid');
    expect(reasonOf(Uint8Array.of(34, 0xff, 34))).toBe('invalid');
  });
});

describe.each(['docx', 'xlsx', 'pptx'] as const)('parts of %s', (format) => {
  it.each(['id', 'en'] as const)(
    'are well formed and stay inside the file (%s)',
    async (locale) => {
      const parts = partsOf(await render(examplePlan(format, locale), { locale }));
      const outer = [...parts.keys()].filter((name) => !name.includes('!'));
      for (const [name, content] of parts) {
        expect(() => readXml(content), name).not.toThrow();
        expect(name).not.toMatch(
          /vba|macro|activex|ole|externalLinks|connections|customXml|\.bin/i,
        );
        expect(content).not.toMatch(
          /TargetMode|External"|macroEnabled|<w:(?:hyperlink|instrText)|hlinkClick|<f [^>]*t="dataTable/,
        );
      }
      const linked = new Set(['[Content_Types].xml']);
      for (const name of outer.filter((one) => one.endsWith('.rels'))) {
        const folder = name.replace(/_rels\/[^/]*$/, '');
        linked.add(name);
        for (const { attributes } of findAll(xmlOf(parts, name), 'Relationship')) {
          const target = new URL(attributes.Target ?? '', `file:///${folder}`).pathname.slice(1);
          linked.add(target);
          expect(outer.includes(target) || parts.has(`${target}![Content_Types].xml`), target).toBe(
            true,
          );
        }
      }
      // Every part is known to the file, and every type names a part.
      for (const name of outer) expect(linked).toContain(name);
      for (const { attributes } of findAll(xmlOf(parts, '[Content_Types].xml'), 'Override')) {
        expect(outer).toContain(attributes.PartName?.slice(1));
      }
    },
  );
});

describe('text that looks like something else', () => {
  it('stays text in Word', async () => {
    const parts = partsOf(
      await render({
        format: 'docx',
        title: HOSTILE[4],
        blocks: [
          { type: 'list', isNumbered: false, items: [...HOSTILE] },
          { type: 'table', header: ['A'], rows: HOSTILE.map((one) => [one]) },
          { type: 'paragraph', text: 'x', footnote: HOSTILE[5] },
        ],
      }),
    );
    const texts = textsOf(parts, 'word/document.xml', 'w:p');
    expect(texts.filter((one) => (HOSTILE as readonly string[]).includes(one))).toEqual([
      HOSTILE[4],
      ...HOSTILE,
      ...HOSTILE,
    ]);
    expect(textsOf(parts, 'word/footnotes.xml', 'w:p').at(-1)).toBe(` ${HOSTILE[5]}`);
    const fields = [...parts.values()].flatMap((part) => [...part.matchAll(/w:instr="([^"]*)"/g)]);
    expect(fields.map(([, field]) => field)).toEqual([' PAGE ', ' NUMPAGES ']);
  });

  it('stays text in Excel, also after a person edits the cell', async () => {
    const parts = partsOf(await render(workbook(HOSTILE.map((one) => [text(one)]))));
    const sheet = xmlOf(parts, 'xl/worksheets/sheet1.xml');
    expect(findAll(sheet, 'f')).toEqual([]);
    const cells = findAll(sheet, 'c').slice(2);
    expect(cells.every(({ attributes }) => attributes.t === 'inlineStr')).toBe(true);
    // Excel reads _x005F_ as an underscore.
    expect(cells.map((cell) => textOf(cell).replaceAll('_x005F_', '_'))).toEqual(HOSTILE);
    expect(textOf(cells[7] as Element)).toBe('_x005F_x0041_ stays');
    const formats = findAll(xmlOf(parts, 'xl/styles.xml'), 'cellXfs')[0]?.children;
    const isQuoted = cells.map(
      (cell) => formats?.[Number(cell.attributes.s)]?.attributes.quotePrefix,
    );
    expect(isQuoted.slice(0, 4)).toEqual(['1', '1', '1', '1']);
  });

  it('stays text in the headers of Excel and of the data of a chart in PowerPoint', async () => {
    const headers = ['=1+1', '+1', '-1', '@SUM(A1)', 'Plain'];
    const quoted = ['1', '1', '1', '1', undefined];
    const looksOf = (parts: ReadonlyMap<string, string>, folder: string, row: string) => {
      const formats = findAll(xmlOf(parts, `${folder}xl/styles.xml`), 'cellXfs')[0]?.children;
      return findAll(xmlOf(parts, `${folder}xl/worksheets/sheet1.xml`), 'c')
        .filter(({ attributes }) => attributes.r?.replace(/^[A-Z]+/, '') === row)
        .map((cell) => {
          const look = formats?.[Number(cell.attributes.s)]?.attributes;
          return [textOf(cell), look?.quotePrefix, look?.fontId, look?.fillId];
        });
    };
    const book = await render({
      format: 'xlsx',
      title: 'x',
      sheets: [
        {
          name: 'x',
          columns: headers.map((header) => ({ header, format: 'general' })),
          rows: [[...headers.slice(0, 3), ' =1', 'Plain'].map(text)],
        },
      ],
    });
    // The bold white font on the dark fill of a header stays.
    expect(looksOf(partsOf(book), '', '2')).toEqual(
      headers.map((header, index) => [header, quoted[index], '1', '2']),
    );
    expect(looksOf(partsOf(book), '', '3').map((look) => look.slice(1))).toEqual(
      quoted.map((quote) => [quote, '0', '0']),
    );

    const deck = await render({
      format: 'pptx',
      title: 'x',
      slides: [
        {
          layout: 'chart',
          title: 'x',
          chartType: 'bar',
          labels: ['=2+2', 'Plain'],
          series: headers.map((name) => ({ name, values: [1, 2] })),
        },
      ],
    });
    const data = 'ppt/embeddings/data1.xlsx!';
    expect(looksOf(partsOf(deck), data, '2').slice(1)).toEqual(
      headers.map((header, index) => [header, quoted[index], '1', '2']),
    );
    expect(looksOf(partsOf(deck), data, '3')[0]).toEqual(['=2+2', '1', '0', '0']);
  });

  it('stays text in the names of sheets and in charts', async () => {
    const name = "It's & <b> !$A$1";
    const parts = partsOf(
      await render({
        format: 'xlsx',
        title: 'x',
        sheets: [
          {
            name,
            columns: [
              { header: '<c:f>', format: 'general' },
              { header: '=1', format: 'general' },
            ],
            rows: [[text('_x0041_'), number(1)]],
            chart: {
              type: 'bar',
              title: '</a:t>',
              labelColumn: 0,
              valueColumns: [1],
              firstRow: 0,
              lastRow: 0,
            },
          },
        ],
      }),
    );
    const chart = xmlOf(parts, 'xl/charts/chart1.xml');
    expect(findAll(chart, 'c:f').map(({ text: one }) => one)).toEqual([
      "'It''s & <b> !$A$1'!$B$2",
      "'It''s & <b> !$A$1'!$A$3:$A$3",
      "'It''s & <b> !$A$1'!$B$3:$B$3",
    ]);
    expect(findAll(xmlOf(parts, 'xl/workbook.xml'), 'sheet')[0]?.attributes.name).toBe(name);
    expect(textsOf(parts, 'xl/charts/chart1.xml', 'a:t')).toEqual(['</a:t>']);
  });

  it('does not use the sheet name that Excel keeps for itself', async () => {
    const sheet = (name: string) => ({
      name,
      columns: [
        { header: 'A', format: 'general' as const },
        { header: 'B', format: 'general' as const },
      ],
      rows: [[text('x'), number(1)]],
      chart: {
        type: 'bar' as const,
        title: 'x',
        labelColumn: 0,
        valueColumns: [1],
        firstRow: 0,
        lastRow: 0,
      },
    });
    const parts = partsOf(
      await render({
        format: 'xlsx',
        title: 'x',
        sheets: ['hiSTory', 'History_', 'History 2'].map(sheet),
      }),
    );
    const book = xmlOf(parts, 'xl/workbook.xml');
    expect(findAll(book, 'sheet').map(({ attributes }) => attributes.name)).toEqual([
      'hiSTory__',
      'History_',
      'History 2',
    ]);
    expect(findAll(book, 'definedName')[0]?.text).toBe("'hiSTory__'!$1:$2");
    const references = findAll(xmlOf(parts, 'xl/charts/chart1.xml'), 'c:f');
    expect(references).toHaveLength(3);
    for (const reference of references) expect(reference.text).toMatch(/^'hiSTory__'!/);
  });

  it('stays text in PowerPoint', async () => {
    const parts = partsOf(
      await render({
        format: 'pptx',
        title: 'x',
        slides: [
          { layout: 'bullets', title: HOSTILE[4], bullets: HOSTILE.slice(0, 8), notes: HOSTILE[5] },
          { layout: 'table', title: 'x', header: ['A'], rows: HOSTILE.map((one) => [one]) },
        ],
      }),
    );
    const slide = textsOf(parts, 'ppt/slides/slide1.xml', 'a:p');
    expect(slide.slice(0, 9)).toEqual([HOSTILE[4], ...HOSTILE.slice(0, 8)]);
    expect(textsOf(parts, 'ppt/slides/slide2.xml', 'a:tc').slice(1)).toEqual(HOSTILE);
    expect(textsOf(parts, 'ppt/notesSlides/notesSlide1.xml', 'a:p')).toContain(HOSTILE[5]);
  });

  it('stays text in a PDF, which has no action of any kind', async () => {
    const { structure, pages, streams } = readPdf(
      await render({
        format: 'pdf',
        title: HOSTILE[8],
        blocks: [{ type: 'table', header: ['A'], rows: HOSTILE.map((one) => [one]) }],
      }),
    );
    for (const one of HOSTILE) expect(pages[0]).toContain(one);
    const active =
      /\/(?:JavaScript|JS|A|AA|OpenAction|URI|Launch|GoToR|SubmitForm|EmbeddedFiles?|Annots|AcroForm|XFA|RichMedia|F)\b/;
    expect(structure).not.toMatch(active);
    // A page only sets a color, fills an area, and shows letters by their numbers.
    const commands = streams
      .filter((stream) => stream.includes(' Tj ET'))
      .join('\n')
      .split('\n');
    for (const command of commands) {
      expect(command).toMatch(
        /^(?:BT [\d. ]+ rg [\d.]+ [\d.]+ Td (?:\/F[A-Z]A [\d.]+ Tf |<[0-9A-F]+> Tj )+ET|[\d. ]+ rg [\d.]+ [\d.]+ [\d.]+ [\d.]+ re f)$/,
      );
    }
  });
});

describe('the sign of a simulated file', () => {
  const places: Record<(typeof FORMATS)[number], (bytes: Uint8Array) => string[][]> = {
    docx: (bytes) => {
      const parts = partsOf(bytes);
      // One section with one header, which Word repeats on every page.
      expect(findAll(xmlOf(parts, 'word/document.xml'), 'w:headerReference')).toHaveLength(1);
      expect(parts.get('word/document.xml')).not.toContain('titlePg');
      return [textsOf(parts, 'word/header1.xml', 'w:p')];
    },
    xlsx: (bytes) => sheetsOf(partsOf(bytes)),
    pptx: (bytes) => {
      const parts = partsOf(bytes);
      return [
        ...[...parts.keys()]
          .filter((name) => /^ppt\/(?:slides|notesSlides)\/\w+\.xml$/.test(name))
          .map((name) => textsOf(parts, name, 'a:p')),
        ...sheetsOf(parts),
      ];
    },
    pdf: (bytes) => readPdf(bytes).pages.map((page) => [...page]),
  };
  const sheetsOf = (parts: ReadonlyMap<string, string>) =>
    [...parts.keys()]
      .filter((name) => /xl\/worksheets\/sheet\d+\.xml$/.test(name))
      .map((name) => textsOf(parts, name, 'c').slice(0, 1));

  describe.each(FORMATS)('%s', (format) => {
    it.each(['id', 'en'] as const)(
      'is on every page, slide and sheet (%s)',
      async (locale: Locale) => {
        for (const plan of [examplePlan(format, locale), crowdedPlan(format)]) {
          const found = places[format](await render(plan, { locale }));
          expect(found.length).toBeGreaterThan(0);
          for (const place of found) expect(place).toContain(LABEL[locale]);
        }
      },
    );

    it.each(['local', 'live'] as const)('is not in a file of a %s model', async (sourceMode) => {
      const bytes = await render(examplePlan(format, 'id'), { sourceMode });
      for (const place of places[format](bytes)) expect(place).not.toContain(LABEL.id);
    });
  });
});

describe('formulas', () => {
  it('are written from their structure, with the calculated value', async () => {
    const at = (column: number, row: number) => ({ column, row });
    const cells = await cellsOf([
      [number(6), aggregate('SUM', 3), calculate(at(0, 0), '/', at(0, 1))],
      [number(4), aggregate('AVERAGE', 3), calculate(at(0, 0), '-', -2)],
      [text('x'), aggregate('COUNT', 3), calculate(at(1, 0), '*', 2.5)],
      [{ type: 'empty' }, aggregate('MIN', 3), calculate(at(0, 3), '+', at(0, 0))],
      [{ type: 'date', value: '2026-12-25' }, aggregate('MAX', 4), calculate(at(0, 4), '+', 1)],
    ]);
    const pair = (name: string) => [cells[name]?.formula, cells[name]?.value];
    expect(pair('B3')).toEqual(['SUM(A3:A6)', '10']);
    expect(pair('B4')).toEqual(['AVERAGE(A3:A6)', '5']);
    expect(pair('B5')).toEqual(['COUNT(A3:A6)', '2']);
    expect(pair('B6')).toEqual(['MIN(A3:A6)', '4']);
    expect(pair('B7')).toEqual(['MAX(A3:A7)', '46381']);
    expect(pair('C3')).toEqual([`${guarded('A3')}/${guarded('A4')}`, '1.5']);
    expect(pair('C4')).toEqual([`${guarded('A3')}-(-2)`, '8']);
    expect(pair('C5')).toEqual([`${guarded('B3')}*2.5`, '25']);
    expect(pair('C6')).toEqual([`${guarded('A6')}+${guarded('A3')}`, '6']);
    expect(pair('C7')).toEqual([`${guarded('A7')}+1`, '46382']);
  });

  it('have a defined result for faults, which goes on to other cells', async () => {
    const at = (column: number, row: number) => ({ column, row });
    const cells = await cellsOf([
      [number(1), calculate(at(0, 0), '/', 0), calculate(at(1, 0), '+', 1)],
      [text('5'), calculate(at(0, 1), '+', 1), aggregate('AVERAGE', 0)],
      [number(1e300), calculate(at(0, 2), '*', at(0, 2)), calculate(at(0, 2), '-', at(0, 2))],
      [{ type: 'empty' }, calculate(at(0, 0), '/', at(0, 3)), calculate(at(1, 1), '*', 0)],
    ]);
    expect(cells.B3).toEqual({ type: 'e', formula: `${guarded('A3')}/0`, value: '#DIV/0!' });
    expect(cells.C3).toEqual({ type: 'e', formula: `${guarded('B3')}+1`, value: '#DIV/0!' });
    expect(cells.B4).toEqual({ type: 'e', formula: `${guarded('A4')}+1`, value: '#VALUE!' });
    expect(cells.B5).toEqual({
      type: 'e',
      formula: `${guarded('A5')}*${guarded('A5')}`,
      value: '#NUM!',
    });
    expect(cells.C5?.value).toBe('0');
    expect(cells.B6?.value).toBe('#DIV/0!');
    expect(cells.C6?.value).toBe('#VALUE!');
  });

  it('are the same whatever the cell holds, so a later change follows the same rules', async () => {
    const results: [Cell, string][] = [
      [number(5), '6'],
      [text('5'), '#VALUE!'],
      [{ type: 'empty' }, '1'],
      [text(''), '1'],
      [{ type: 'date', value: '2026-12-25' }, '46382'],
      [calculate(1, '/', 0), '#DIV/0!'],
    ];
    for (const [cell, result] of results) {
      const { B3 } = await cellsOf([[cell, calculate({ column: 0, row: 0 }, '+', 1)]]);
      expect([B3?.formula, B3?.value]).toEqual([`${guarded('A3')}+1`, result]);
    }
  });

  it('give an average of no numbers a fault, and the others zero', async () => {
    const names = ['AVERAGE', 'SUM', 'MIN', 'MAX', 'COUNT'] as const;
    const cells = await cellsOf([[text('x'), ...names.map((name) => aggregate(name, 0))]]);
    expect(['B3', 'C3', 'D3', 'E3', 'F3'].map((name) => cells[name]?.value)).toEqual([
      '#DIV/0!',
      '0',
      '0',
      '0',
      '0',
    ]);
  });

  it('are refused when they depend on themselves', async () => {
    const at = (column: number, row: number) => ({ column, row });
    const plans = [
      workbook([[calculate(at(0, 0), '+', 1)]]),
      workbook([[calculate(at(1, 0), '+', 1), calculate(at(0, 0), '+', 1)]]),
      workbook([[number(1)], [aggregate('SUM', 1)]]),
      workbook([
        [calculate(at(0, 2), '+', 1)],
        [calculate(at(0, 0), '+', 1)],
        [aggregate('SUM', 1)],
      ]),
    ];
    for (const plan of plans) expect(await refusal(requestFor(plan))).toBe('circular_formula');
  });

  it('work in a chain as long as a sheet, without a deep stack', async () => {
    const rows = Array.from({ length: DOCUMENT_LIMITS.sheetRows }, (_, row): Cells[number] => [
      row === DOCUMENT_LIMITS.sheetRows - 1
        ? number(1)
        : calculate({ column: 0, row: row + 1 }, '+', 1),
    ]);
    expect((await cellsOf(rows)).A3?.value).toBe(String(DOCUMENT_LIMITS.sheetRows));
  });

  it('are refused with a number that a spreadsheet cannot hold', async () => {
    expect(await refusal(requestFor(workbook([[number(1.7e308)]])))).toBe('invalid');
    expect(await refusal(requestFor(workbook([[calculate(1.7e308, '+', 1)]])))).toBe('invalid');
  });
});

describe('language', () => {
  it('decides the sign of the currency, the months and the labels of a chart', async () => {
    const formats = async (locale: Locale) => {
      const parts = partsOf(await render(examplePlan('xlsx', locale), { locale }));
      return {
        formats: findAll(xmlOf(parts, 'xl/styles.xml'), 'numFmt').map(
          (one) => one.attributes.formatCode,
        ),
        labels: findAll(xmlOf(parts, 'xl/charts/chart2.xml'), 'c:lang')[0]?.attributes.val,
        core: xmlOf(parts, 'docProps/core.xml'),
      };
    };
    const id = await formats('id');
    expect(id.formats).toContain('[$Rp-421]#,##0;-[$Rp-421]#,##0');
    expect(id.formats).toContain('[$-421]d mmm yyyy');
    expect(id.labels).toBe('id-ID');
    const en = await formats('en');
    expect(en.formats).toContain('[$IDR-409] #,##0;-[$IDR-409] #,##0');
    expect(en.formats).toContain('[$-409]mmm d, yyyy');
    expect(findAll(en.core, 'dc:language')[0]?.text).toBe('en-US');
  });
});

describe('everything in a plan', () => {
  it('is in the Word file as the element of Word', async () => {
    const parts = partsOf(await render(examplePlan('docx', 'id')));
    const document = xmlOf(parts, 'word/document.xml');
    const styles = findAll(document, 'w:pStyle').map(({ attributes }) => attributes['w:val']);
    expect(styles).toEqual(expect.arrayContaining(['Title', 'Heading1', 'Heading2', 'Heading3']));
    expect(
      new Set(findAll(document, 'w:numId').map(({ attributes }) => attributes['w:val'])),
    ).toEqual(new Set(['1', '2']));
    expect(findAll(document, 'w:tr')).toHaveLength(6);
    expect(findAll(document, 'w:footnoteReference')).toHaveLength(1);
    expect(
      findAll(document, 'w:br').filter(({ attributes }) => attributes['w:type'] === 'page'),
    ).toHaveLength(1);
  });

  it('is in the PowerPoint file, with charts that can be edited', async () => {
    const plan = examplePlan('pptx', 'en');
    const parts = partsOf(await render(plan, { locale: 'en' }));
    const kinds = ['c:barChart', 'c:lineChart', 'c:pieChart'];
    for (const [index, kind] of kinds.entries()) {
      const name = `chart${index + 4}`;
      const chart = xmlOf(parts, `ppt/charts/${name}.xml`);
      expect(findAll(chart, kind)).toHaveLength(1);
      // The values of the chart are the cells of the workbook that comes with it.
      const sheet = xmlOf(parts, `ppt/embeddings/data${index + 4}.xlsx!xl/worksheets/sheet1.xml`);
      const cells = new Map(findAll(sheet, 'c').map((cell) => [cell.attributes.r, textOf(cell)]));
      for (const reference of [...findAll(chart, 'c:numRef'), ...findAll(chart, 'c:strRef')]) {
        const range = findAll(reference, 'c:f')[0]?.text ?? '';
        const [, column = '', first = '0'] = /^Data!\$([A-Z])\$(\d+)/.exec(range) ?? [];
        const values = findAll(reference, 'c:v').map(({ text: one }) => one);
        expect(values.map((_, at) => cells.get(`${column}${Number(first) + at}`))).toEqual(values);
      }
    }
    expect(textsOf(parts, 'ppt/notesSlides/notesSlide1.xml', 'a:p')).toContain(
      'Then explain the breakfast set.',
    );
  });

  it('keeps every word of a table that needs more than one slide', async () => {
    const long = Array.from({ length: 120 }, (_, index) => `kata${index}`).join(' ');
    const parts = partsOf(
      await render({
        format: 'pptx',
        title: 'x',
        slides: [
          {
            layout: 'table',
            title: 'T',
            header: ['A', 'B', 'C', 'D', 'E', 'F'],
            rows: [
              [long, long, long, long, long, long],
              ['x', '', 'z', '', '', ''],
            ],
          },
        ],
      }),
    );
    const slides = [...parts.keys()].filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
    expect(slides.length).toBeGreaterThan(1);
    const column = slides.flatMap((name) =>
      findAll(xmlOf(parts, name), 'a:tr')
        .slice(1)
        .map((row) => textOf(findAll(row, 'a:tc')[1] as Element)),
    );
    expect(
      column
        .map((part) => part.trim())
        .filter(Boolean)
        .join(' '),
    ).toBe(long);
  });

  it('is in the PDF, with its footnote on the same page', async () => {
    const { pages } = readPdf(await render(examplePlan('pdf', 'en'), { locale: 'en' }));
    expect(pages).toHaveLength(2);
    const [first = []] = pages;
    expect(first).toEqual(
      expect.arrayContaining(['Coffee Shop Sales Report', '1.', '•', 'Milk Coffee', '22,320,000']),
    );
    expect(first.join(' ')).toContain('1 All numbers in this example are made up');
    expect(first).toContain('Special signs: ≤ ≥ → ✓ √ € ½ é ế Ω Ж');
    expect(first).not.toContain('Some characters cannot be shown in this PDF.');
  });

  it('shows a box and a notice for a character that no font of the PDF has', async () => {
    const plan = (one: string): DocumentPlan => ({
      format: 'pdf',
      title: 'x',
      blocks: [{ type: 'paragraph', text: `a ${one} b` }],
    });
    for (const one of ['中', '😀', 'ש']) {
      const { pages, structure } = readPdf(await render(plan(one)));
      // Copied text keeps the character, although only a box is shown.
      expect(pages[0]).toContain(`a ${one} b`);
      expect(pages[0]).toContain('Sebagian karakter tidak dapat ditampilkan dalam PDF ini.');
      expect(structure).toMatch(/\/W \[1 \[561 260 600 /);
    }
  });

  it('is refused when it needs too many pages or slides', async () => {
    const lines = 'a\n'.repeat(4_999).concat('b');
    const blocks = Array.from({ length: 19 }, () => ({ type: 'paragraph' as const, text: lines }));
    const breaks = Array.from({ length: 480 }, () => ({ type: 'page_break' as const }));
    const pdf: DocumentPlan = { format: 'pdf', title: 'x', blocks: [...blocks, ...breaks] };
    expect(DocumentPlanSchema.safeParse(pdf).success).toBe(true);
    expect(await refusal(requestFor(pdf))).toBe('too_large');
    const cell = 'a\n'.repeat(499).concat('b');
    const row = [cell, '', ''];
    const slide = {
      layout: 'table' as const,
      title: 'x',
      header: ['A', 'B', 'C'],
      rows: Array.from({ length: 10 }, () => row),
    };
    const pptx: DocumentPlan = {
      format: 'pptx',
      title: 'x',
      slides: Array.from({ length: 19 }, () => slide),
    };
    expect(await refusal(requestFor(pptx))).toBe('too_large');
  });
});
