import type { Locale, Sheet, SheetCell } from '@ai-hub/contracts';
import { CHART_TYPE, chartFrame, chartXml } from './charts.ts';
import { glyphsOf, widthOf } from './fonts.ts';
import {
  calculateSheet,
  type CellValue,
  columnName,
  formulaText,
  fromSerialDate,
} from './formulas.ts';
import {
  type ColumnFormat,
  createFormatter,
  EXCEL_FORMATS,
  type Formatter,
  formatFor,
} from './locale.ts';
import type { Pace } from './pace.ts';
import { COLOR, OFFICE_FONT, THEME } from './theme.ts';
import {
  contentTypes,
  CORE_TYPE,
  coreProperties,
  DRAWING,
  escapeCell,
  escapeXml,
  OFFICE_RELATIONS,
  type Relation,
  relations,
  rootRelations,
  XML,
} from './xml.ts';
import { type Part, writeZip } from './zip.ts';

export interface Workbook {
  readonly title: string;
  readonly sheets: readonly Sheet[];
  readonly locale: Locale;
  readonly language: string;
  readonly createdAt: string;
  /** Stands in the first row of every sheet, which is repeated on every printed page. */
  readonly label: string | undefined;
  /** The calculated cells of each sheet, if the caller already has them. */
  readonly values?: readonly CellValue[][][];
}

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const FORMATS: readonly ColumnFormat[] = [
  'general',
  'integer',
  'decimal',
  'percent',
  'idr',
  'date',
];
/** Numbers of the styles in `styles`. */
const STYLE = {
  label: 1,
  header: 2,
  quotedHeader: 3,
  text: 4,
  quotedText: 5,
  firstNumber: 6,
} as const;
const styleOf = (format: ColumnFormat): number => STYLE.firstNumber + FORMATS.indexOf(format);
/** Excel would read these as a formula after a person edits the cell, so the style forbids it. */
const LOOKS_LIKE_FORMULA = /^\s*[=+\-@]/;

const styles = (locale: Locale): string => {
  const font = (color: string, isBold: boolean) =>
    `<font>${isBold ? '<b/>' : ''}<sz val="10"/><color rgb="FF${color}"/><name val="${OFFICE_FONT}"/><family val="2"/></font>`;
  const wrapped = '<alignment vertical="top" wrapText="1"/>';
  const border = `<border><left/><right/><top/><bottom style="thin"><color rgb="FF${COLOR.line}"/></bottom><diagonal/></border>`;
  const line = 'borderId="1" applyBorder="1" xfId="0" applyAlignment="1"';
  /** One style for plain text and the same one for text that looks like a formula. */
  const textStyles = (look: string) =>
    ['', ' quotePrefix="1"']
      .map((quote) => `<xf numFmtId="0" ${look}${quote} ${line}>${wrapped}</xf>`)
      .join('');
  return `${XML}<styleSheet xmlns="${MAIN}"><numFmts count="${FORMATS.length}">${FORMATS.map(
    (format, index) =>
      `<numFmt numFmtId="${164 + index}" formatCode="${escapeXml(EXCEL_FORMATS[locale][format])}"/>`,
  ).join(
    '',
  )}</numFmts><fonts count="3">${font(COLOR.text, false)}${font(COLOR.white, true)}${font(COLOR.accent, true)}</fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF${COLOR.accent}"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>${border}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${STYLE.firstNumber + FORMATS.length}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>${textStyles('fontId="1" fillId="2" applyFont="1" applyFill="1"')}${textStyles('fontId="0" fillId="0"')}${FORMATS.map(
    (_, index) =>
      `<xf numFmtId="${index === 0 ? 0 : 164 + index}" fontId="0" fillId="0" applyNumberFormat="1" ${line}><alignment vertical="top"/></xf>`,
  ).join(
    '',
  )}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
};

const textStyle = (value: string, isHeader: boolean): number => {
  const isQuoted = LOOKS_LIKE_FORMULA.test(value);
  if (isHeader) return isQuoted ? STYLE.quotedHeader : STYLE.header;
  return isQuoted ? STYLE.quotedText : STYLE.text;
};

const textCell = (name: string, value: string, style: number): string =>
  `<c r="${name}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeCell(value)}</t></is></c>`;

const isDateCell = (cell: SheetCell | undefined): boolean => cell?.type === 'date';

/** What a person sees in a cell, for the labels of a chart and the width of a column. */
const shownText = (
  value: CellValue,
  format: ColumnFormat,
  isDate: boolean,
  formatter: Formatter,
): string => {
  if (value.type === 'empty') return '';
  if (value.type !== 'number') return value.value;
  const used = formatFor(format, isDate, value.value);
  return used === 'date'
    ? formatter.date(fromSerialDate(value.value))
    : formatter.number(value.value, used);
};

/** The text of one cell, as a person sees it in Excel. */
export const shownCell = (
  { rows, columns }: Sheet,
  values: readonly (readonly CellValue[])[],
  row: number,
  column: number,
  formatter: Formatter,
): string =>
  shownText(
    values[row]?.[column] ?? { type: 'empty' },
    columns[column]?.format ?? 'general',
    isDateCell(rows[row]?.[column]),
    formatter,
  );

/** In letters of Excel. Text is wrapped at the largest width, a number always has room. */
const MIN_WIDTH = 9;
const MAX_TEXT_WIDTH = 48;
const LETTER = 0.556;
const lettersOf = (text: string): number =>
  text
    .split('\n')
    .reduce((most, line) => Math.max(most, widthOf(glyphsOf(line, 'bold')) / LETTER), 0) + 2;

const sheetParts = async (
  sheet: Sheet,
  number: number,
  book: Workbook,
  formatter: Formatter,
  pace: Pace,
): Promise<{ xml: string; chart: string | undefined; range: string }> => {
  const { columns, rows, name, chart } = sheet;
  const { label, locale } = book;
  const values = book.values?.[number - 1] ?? (await calculateSheet(sheet, pace));
  const headerRow = label === undefined ? 1 : 2;
  const widths = columns.map(({ header }) => Math.min(lettersOf(header), MAX_TEXT_WIDTH / 2));
  const lines: string[] = [];
  if (label !== undefined) lines.push(`<row r="1">${textCell('A1', label, STYLE.label)}</row>`);
  lines.push(
    `<row r="${headerRow}">${columns
      .map(({ header }, column) =>
        textCell(`${columnName(column)}${headerRow}`, header, textStyle(header, true)),
      )
      .join('')}</row>`,
  );
  for (const [row, cells] of rows.entries()) {
    const written = cells.map((cell, column) => {
      const value = values[row]?.[column] ?? { type: 'empty' };
      const at = `${columnName(column)}${row + 1 + headerRow}`;
      const format = columns[column]?.format ?? 'general';
      const shown = shownText(value, format, isDateCell(cell), formatter);
      const width = lettersOf(shown.slice(0, 200));
      widths[column] = Math.max(
        widths[column] ?? 0,
        value.type === 'text' ? Math.min(width, MAX_TEXT_WIDTH) : width,
      );
      if (cell.type === 'formula') {
        const formula = `<f>${escapeXml(formulaText(cell.formula, headerRow))}</f>`;
        const style = styleOf(
          formatFor(format, false, value.type === 'number' ? value.value : undefined),
        );
        const isFault = value.type === 'error';
        return `<c r="${at}" s="${style}"${isFault ? ' t="e"' : ''}>${formula}<v>${value.type === 'empty' ? 0 : value.value}</v></c>`;
      }
      if (value.type === 'text') return textCell(at, value.value, textStyle(value.value, false));
      if (value.type !== 'number') return `<c r="${at}" s="${STYLE.text}"/>`;
      const style = styleOf(formatFor(format, isDateCell(cell), value.value));
      return `<c r="${at}" s="${style}"><v>${value.value}</v></c>`;
    });
    lines.push(`<row r="${row + 1 + headerRow}">${written.join('')}</row>`);
    await pace.step(cells.length * 40);
  }

  const sheetName = `'${name.replaceAll("'", "''")}'`;
  const lastColumn = columnName(columns.length - 1);
  const quotedRange = (column: number, first: number, last: number) =>
    `${sheetName}!$${columnName(column)}$${first + 1 + headerRow}:$${columnName(column)}$${last + 1 + headerRow}`;
  let chartPart: string | undefined;
  if (chart) {
    const { firstRow, lastRow } = chart;
    const labelFormat = columns[chart.labelColumn]?.format ?? 'general';
    const rowNumbers = Array.from({ length: lastRow - firstRow + 1 }, (_, i) => firstRow + i);
    const labels = rowNumbers.map(
      (row): CellValue => values[row]?.[chart.labelColumn] ?? { type: 'empty' },
    );
    chartPart = chartXml(
      {
        type: chart.type,
        title: chart.title,
        labels: {
          cells: quotedRange(chart.labelColumn, firstRow, lastRow),
          values: rowNumbers.map((row, index) =>
            shownText(
              labels[index] ?? { type: 'empty' },
              labelFormat,
              isDateCell(rows[row]?.[chart.labelColumn]),
              formatter,
            ),
          ),
        },
        labelNumbers: labels.every((value) => value.type === 'number')
          ? {
              format:
                EXCEL_FORMATS[locale][
                  formatFor(
                    labelFormat,
                    rowNumbers.every((row) => isDateCell(rows[row]?.[chart.labelColumn])),
                    undefined,
                  )
                ],
              values: labels.map(({ value }) => value),
            }
          : undefined,
        series: chart.valueColumns.map((column) => ({
          name: {
            cells: `${sheetName}!$${columnName(column)}$${headerRow}`,
            values: [columns[column]?.header ?? ''],
          },
          values: {
            cells: quotedRange(column, firstRow, lastRow),
            values: rowNumbers.map((row) => {
              const value = values[row]?.[column];
              return value?.type === 'number' ? value.value : undefined;
            }),
          },
          format: EXCEL_FORMATS[locale][columns[column]?.format ?? 'general'],
        })),
      },
      locale,
    );
  }

  const lastRow = rows.length + headerRow;
  const xml = `${XML}<worksheet xmlns="${MAIN}" xmlns:r="${OFFICE_RELATIONS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${lastColumn}${lastRow}"/><sheetViews><sheetView${number === 1 ? ' tabSelected="1"' : ''} workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${headerRow + 1}" sqref="A${headerRow + 1}"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="13.5"/><cols>${widths
    .map(
      (width, column) =>
        `<col min="${column + 1}" max="${column + 1}" width="${Math.min(255, Math.max(MIN_WIDTH, width)).toFixed(2)}" customWidth="1"/>`,
    )
    .join(
      '',
    )}</cols><sheetData>${lines.join('')}</sheetData><pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${columns.length > 6 || chart ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;R&amp;P / &amp;N</oddFooter></headerFooter>${chart ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
  return { xml, chart: chartPart, range: `${sheetName}!$1:$${headerRow}` };
};

const drawing = (columns: number, row: number): string =>
  `${XML}<xdr:wsDr xmlns:xdr="${DRAWING}/spreadsheetDrawing" xmlns:a="${DRAWING}/main"><xdr:oneCellAnchor><xdr:from><xdr:col>${columns + 1}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="6480000" cy="3780000"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Chart 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>${chartFrame('rId1')}</xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`;

/** Excel keeps the name "History" for itself, whatever the case. Such a sheet gets underscores. */
export const withFreeNames = (sheets: readonly Sheet[]): Sheet[] => {
  const taken = new Set(sheets.map(({ name }) => name.toLowerCase()));
  return sheets.map((sheet) => {
    if (sheet.name.toLowerCase() !== 'history') return sheet;
    let name = `${sheet.name}_`;
    while (taken.has(name.toLowerCase())) name += '_';
    return { ...sheet, name };
  });
};

export const renderWorkbook = async (book: Workbook, pace: Pace): Promise<Buffer> => {
  const { locale, title, createdAt, language } = book;
  const sheets = withFreeNames(book.sheets);
  const formatter = createFormatter(locale);
  const parts: Part[] = [];
  const types: [string, string][] = [
    ['xl/workbook.xml', 'officedocument.spreadsheetml.sheet.main'],
    ['xl/styles.xml', 'officedocument.spreadsheetml.styles'],
    ['xl/theme/theme1.xml', 'officedocument.theme'],
    [...CORE_TYPE],
  ];
  const links: Relation[] = [
    ['rIdStyles', 'styles', 'styles.xml'],
    ['rIdTheme', 'theme', 'theme/theme1.xml'],
  ];
  const names: string[] = [];
  for (const [index, sheet] of sheets.entries()) {
    const number = index + 1;
    const { xml, chart, range } = await sheetParts(sheet, number, book, formatter, pace);
    const path = `xl/worksheets/sheet${number}.xml`;
    parts.push([path, xml]);
    types.push([path, 'officedocument.spreadsheetml.worksheet']);
    links.push([`rId${number}`, 'worksheet', `worksheets/sheet${number}.xml`]);
    names.push(
      `<definedName name="_xlnm.Print_Titles" localSheetId="${index}">${escapeCell(range)}</definedName>`,
    );
    if (chart === undefined) continue;
    const drawingPath = `xl/drawings/drawing${number}.xml`;
    const chartPath = `xl/charts/chart${number}.xml`;
    parts.push(
      [
        `xl/worksheets/_rels/sheet${number}.xml.rels`,
        relations([['rId1', 'drawing', `../drawings/drawing${number}.xml`]]),
      ],
      [drawingPath, drawing(sheet.columns.length, book.label === undefined ? 0 : 1)],
      [
        `xl/drawings/_rels/drawing${number}.xml.rels`,
        relations([['rId1', 'chart', `../charts/chart${number}.xml`]]),
      ],
      [chartPath, chart],
    );
    types.push([drawingPath, 'officedocument.drawing'], [chartPath, CHART_TYPE]);
  }
  const workbook = `${XML}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE_RELATIONS}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets
    .map(
      ({ name }, index) =>
        `<sheet name="${escapeCell(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
    )
    .join('')}</sheets><definedNames>${names.join('')}</definedNames></workbook>`;
  return writeZip(
    [
      ['[Content_Types].xml', contentTypes(types)],
      ['_rels/.rels', rootRelations('xl/workbook.xml')],
      ['docProps/core.xml', coreProperties(title, createdAt, language)],
      ['xl/workbook.xml', workbook],
      ['xl/_rels/workbook.xml.rels', relations(links)],
      ['xl/styles.xml', styles(locale)],
      ['xl/theme/theme1.xml', THEME],
      ...parts,
    ],
    pace,
  );
};
