import { z } from 'zod';
import { LocaleSchema } from './locale.ts';
import { RunModeSchema, TimestampSchema } from './primitives.ts';

/**
 * What a model may ask for when it creates a file (ADR-015). A plan is data: it has no code, no
 * link, no path and no formula text, so nothing in it can run or be fetched. The renderer writes
 * the file. A model never does.
 */
export const DOCUMENT_LIMITS = {
  /** All text of a plan together. */
  totalChars: 200_000,
  blocks: 500,
  tableColumns: 12,
  tableRows: 200,
  sheets: 10,
  sheetColumns: 30,
  sheetRows: 2_000,
  /** All cells of a workbook together. */
  totalCells: 20_000,
  slides: 60,
  bullets: 8,
  chartPoints: 24,
  chartSeries: 6,
} as const;

export const MAX_PREVIEW_SECTIONS = 60;

/** Office files and PDF cannot hold control characters or half of a character. */
const isPrintable = (text: string): boolean =>
  text.isWellFormed() && !/[\p{Cc}\uFFFE\uFFFF]/u.test(text);
const isPrintableText = (text: string): boolean => isPrintable(text.replace(/[\n\t]/g, ''));

const line = (maxChars: number) =>
  z.string().trim().min(1).max(maxChars).refine(isPrintable, { error: 'One printable line' });
/** Line breaks and tabs are allowed. */
const text = (maxChars: number) =>
  z.string().trim().min(1).max(maxChars).refine(isPrintableText, { error: 'Printable text' });
/** A cell of a table can be empty. */
const cellText = z.string().max(1_000).refine(isPrintableText, { error: 'Printable text' });

const isRectangular = ({
  header,
  rows,
}: {
  readonly header: readonly unknown[];
  readonly rows: readonly (readonly unknown[])[];
}): boolean => rows.every((row) => row.length === header.length);

const table = (maxColumns: number, maxRows: number) => ({
  header: z.array(line(200)).min(1).max(maxColumns),
  rows: z.array(z.array(cellText).max(maxColumns)).min(1).max(maxRows),
});
const NOT_RECTANGULAR = { error: 'Every row needs one cell for each column', path: ['rows'] };

export const DocumentBlockSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('heading'),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    text: line(300),
  }),
  z.strictObject({
    type: z.literal('paragraph'),
    text: text(10_000),
    footnote: text(1_000).optional(),
  }),
  z.strictObject({
    type: z.literal('list'),
    isNumbered: z.boolean(),
    items: z.array(text(1_000)).min(1).max(100),
  }),
  z
    .strictObject({
      type: z.literal('table'),
      ...table(DOCUMENT_LIMITS.tableColumns, DOCUMENT_LIMITS.tableRows),
    })
    .refine(isRectangular, NOT_RECTANGULAR),
  z.strictObject({ type: z.literal('page_break') }),
]);
export type DocumentBlock = z.infer<typeof DocumentBlockSchema>;

const blocks = z.array(DocumentBlockSchema).min(1).max(DOCUMENT_LIMITS.blocks);

/** Counted from 0, without the header. */
const ColumnIndexSchema = z
  .int()
  .nonnegative()
  .max(DOCUMENT_LIMITS.sheetColumns - 1);
const RowIndexSchema = z
  .int()
  .nonnegative()
  .max(DOCUMENT_LIMITS.sheetRows - 1);
const CellReferenceSchema = z.strictObject({ column: ColumnIndexSchema, row: RowIndexSchema });

/** The only formulas there are. The renderer writes them and stores the calculated value too. */
export const FormulaSchema = z.discriminatedUnion('type', [
  z
    .strictObject({
      type: z.literal('aggregate'),
      function: z.enum(['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT']),
      column: ColumnIndexSchema,
      firstRow: RowIndexSchema,
      lastRow: RowIndexSchema,
    })
    .refine(({ firstRow, lastRow }) => firstRow <= lastRow, {
      error: 'The first row comes before the last one',
      path: ['lastRow'],
    }),
  z.strictObject({
    type: z.literal('arithmetic'),
    operator: z.enum(['+', '-', '*', '/']),
    left: z.union([CellReferenceSchema, z.number()]),
    right: z.union([CellReferenceSchema, z.number()]),
  }),
]);
export type Formula = z.infer<typeof FormulaSchema>;

export const SheetCellSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('empty') }),
  /** Always written as text, also if it begins with =, +, - or @. */
  z.strictObject({ type: z.literal('text'), value: cellText }),
  z.strictObject({ type: z.literal('number'), value: z.number() }),
  z.strictObject({ type: z.literal('date'), value: z.iso.date() }),
  z.strictObject({ type: z.literal('formula'), formula: FormulaSchema }),
]);
export type SheetCell = z.infer<typeof SheetCellSchema>;

export const ChartTypeSchema = z.enum(['bar', 'line', 'pie']);

export const SheetSchema = z
  .strictObject({
    /** Excel allows 31 characters and refuses some signs. */
    name: line(31).refine((name) => !/[[\]:*?/\\]|^'|'$/.test(name), {
      error: 'Not a name for a sheet',
    }),
    columns: z
      .array(
        z.strictObject({
          header: line(200),
          format: z.enum(['general', 'integer', 'decimal', 'percent', 'idr', 'date']),
        }),
      )
      .min(1)
      .max(DOCUMENT_LIMITS.sheetColumns),
    rows: z
      .array(z.array(SheetCellSchema).max(DOCUMENT_LIMITS.sheetColumns))
      .min(1)
      .max(DOCUMENT_LIMITS.sheetRows),
    /** An editable chart of columns in this sheet. */
    chart: z
      .strictObject({
        type: ChartTypeSchema,
        title: line(200),
        labelColumn: ColumnIndexSchema,
        valueColumns: z.array(ColumnIndexSchema).min(1).max(DOCUMENT_LIMITS.chartSeries),
        firstRow: RowIndexSchema,
        lastRow: RowIndexSchema,
      })
      .optional(),
  })
  .superRefine(({ columns, rows, chart }, context) => {
    const isInside = ({ column, row }: { readonly column: number; readonly row: number }) =>
      column < columns.length && row < rows.length;
    const refuse = (message: string, path: (string | number)[]) =>
      context.addIssue({ code: 'custom', message, path });
    for (const [row, cells] of rows.entries()) {
      if (cells.length !== columns.length) refuse(NOT_RECTANGULAR.error, ['rows', row]);
      for (const [column, cell] of cells.entries()) {
        if (cell.type !== 'formula') continue;
        const { formula } = cell;
        const cellsUsed =
          formula.type === 'aggregate'
            ? [{ column: formula.column, row: formula.lastRow }]
            : [formula.left, formula.right].filter((part) => typeof part === 'object');
        if (!cellsUsed.every(isInside)) {
          refuse('A formula uses a cell that does not exist', ['rows', row, column]);
        }
      }
    }
    if (!chart) return;
    const { labelColumn, valueColumns, firstRow, lastRow, type } = chart;
    if (
      firstRow > lastRow ||
      lastRow - firstRow >= DOCUMENT_LIMITS.chartPoints ||
      ![labelColumn, ...valueColumns].every((column) => isInside({ column, row: lastRow }))
    ) {
      refuse('The chart uses cells that do not exist, or too many', ['chart']);
    }
    if (type === 'pie' && valueColumns.length > 1) {
      refuse('A pie chart shows one column', ['chart', 'valueColumns']);
    }
  });
export type Sheet = z.infer<typeof SheetSchema>;

/** What the speaker reads. Never on the slide itself. */
const notes = text(4_000).optional();

export const SlideSchema = z.discriminatedUnion('layout', [
  z.strictObject({
    layout: z.literal('title'),
    title: line(120),
    subtitle: line(200).optional(),
    notes,
  }),
  z.strictObject({
    layout: z.literal('bullets'),
    title: line(120),
    bullets: z.array(line(200)).min(1).max(DOCUMENT_LIMITS.bullets),
    notes,
  }),
  z
    .strictObject({ layout: z.literal('table'), title: line(120), ...table(6, 10), notes })
    .refine(isRectangular, NOT_RECTANGULAR),
  z
    .strictObject({
      layout: z.literal('chart'),
      title: line(120),
      chartType: ChartTypeSchema,
      labels: z.array(line(60)).min(1).max(DOCUMENT_LIMITS.chartPoints),
      series: z
        .array(
          z.strictObject({
            name: line(60),
            values: z.array(z.number()).max(DOCUMENT_LIMITS.chartPoints),
          }),
        )
        .min(1)
        .max(DOCUMENT_LIMITS.chartSeries),
      notes,
    })
    .refine(({ labels, series }) => series.every(({ values }) => values.length === labels.length), {
      error: 'Every series needs one value for each label',
      path: ['series'],
    })
    .refine(({ chartType, series }) => chartType !== 'pie' || series.length === 1, {
      error: 'A pie chart shows one series',
      path: ['series'],
    }),
]);
export type Slide = z.infer<typeof SlideSchema>;

/** How `DOCUMENT_LIMITS.totalChars` counts: every text of a plan, also the names of its kinds. */
export const charsOf = (value: unknown): number => {
  if (typeof value === 'string') return value.length;
  if (value === null || typeof value !== 'object') return 0;
  return Object.values(value).reduce<number>((sum, part) => sum + charsOf(part), 0);
};

const title = line(200);

export const DocumentPlanSchema = z
  .discriminatedUnion('format', [
    z.strictObject({ format: z.literal('docx'), title, blocks }),
    z.strictObject({ format: z.literal('pdf'), title, blocks }),
    z.strictObject({
      format: z.literal('xlsx'),
      title,
      sheets: z
        .array(SheetSchema)
        .min(1)
        .max(DOCUMENT_LIMITS.sheets)
        .refine(
          (sheets) => new Set(sheets.map(({ name }) => name.toLowerCase())).size === sheets.length,
          { error: 'Every sheet needs a name of its own' },
        ),
    }),
    z.strictObject({
      format: z.literal('pptx'),
      title,
      slides: z.array(SlideSchema).min(1).max(DOCUMENT_LIMITS.slides),
    }),
  ])
  .refine((plan) => charsOf(plan) <= DOCUMENT_LIMITS.totalChars, {
    error: 'The plan has too much text',
  })
  .refine(
    (plan) =>
      plan.format !== 'xlsx' ||
      plan.sheets.reduce((sum, { rows, columns }) => sum + rows.length * columns.length, 0) <=
        DOCUMENT_LIMITS.totalCells,
    { error: 'The workbook has too many cells', path: ['sheets'] },
  );
export type DocumentPlan = z.infer<typeof DocumentPlanSchema>;

/**
 * One order for the renderer. `sourceMode` comes from the run and never from a model. A file of
 * mock mode says on every page, slide or sheet that it is simulated, in `locale`.
 */
export const RenderRequestSchema = z.strictObject({
  plan: DocumentPlanSchema,
  locale: LocaleSchema,
  sourceMode: RunModeSchema,
  createdAt: TimestampSchema,
});
export type RenderRequest = z.infer<typeof RenderRequestSchema>;

/**
 * What a created file holds, as text to look at (contract 2.6.0). The renderer makes it from the
 * same plan as the file: a sheet is a section with a table of the calculated and formatted values,
 * a slide is a section, and a chart is a table of its numbers. It is never read from the file.
 */
export const ArtifactPreviewSchema = z
  .strictObject({
    sections: z
      .array(
        z.strictObject({
          title: line(200).nullable(),
          /** Empty for a slide that has only a title. */
          blocks: z.array(DocumentBlockSchema).max(DOCUMENT_LIMITS.blocks),
        }),
      )
      .max(MAX_PREVIEW_SECTIONS),
    /** The file holds more than this. */
    isPartial: z.boolean(),
  })
  .refine((preview) => charsOf(preview) <= DOCUMENT_LIMITS.totalChars, {
    error: 'The preview has too much text',
  });
export type ArtifactPreview = z.infer<typeof ArtifactPreviewSchema>;
