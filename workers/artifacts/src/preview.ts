import {
  type ArtifactPreview,
  charsOf,
  DOCUMENT_LIMITS,
  type DocumentBlock,
  type DocumentPlan,
  type Locale,
  type Sheet,
  type Slide,
} from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import type { CellValue } from './formulas.ts';
import { createFormatter } from './locale.ts';
import type { Pace } from './pace.ts';
import { shownCell } from './xlsx.ts';

type Section = ArtifactPreview['sections'][number];

/**
 * The content of a file as text, from the same checked plan. It is cut where a table or all of the
 * text gets too long, and says so. `values` holds the calculated cells of each sheet.
 */
export const renderPreview = async (
  plan: DocumentPlan,
  locale: Locale,
  values: readonly CellValue[][][],
  pace: Pace,
): Promise<ArtifactPreview> => {
  const translate = createTranslator(locale);
  const formatter = createFormatter(locale);
  let left: number = DOCUMENT_LIMITS.totalChars;
  let isPartial = false;
  let isFull = false;

  /** Counts like the contract. After the first part that does not fit, nothing more is added. */
  const fits = (part: unknown): boolean => {
    const chars = charsOf(part);
    if (isFull || chars > left) {
      isFull = true;
      isPartial = true;
      return false;
    }
    left -= chars;
    return true;
  };
  const tableOf = async (
    header: readonly string[],
    rowCount: number,
    rowAt: (index: number) => string[],
  ): Promise<DocumentBlock[]> => {
    const shownHeader = header.slice(0, DOCUMENT_LIMITS.tableColumns);
    const shownRows = Math.min(rowCount, DOCUMENT_LIMITS.tableRows);
    if (shownHeader.length < header.length || shownRows < rowCount) isPartial = true;
    if (!fits(['table', shownHeader])) return [];
    const rows: string[][] = [];
    for (let index = 0; index < shownRows; index += 1) {
      const row = rowAt(index).slice(0, shownHeader.length);
      if (!fits(row)) break;
      rows.push(row);
      await pace.step(row.length * 40);
    }
    return rows.length === 0 ? [] : [{ type: 'table', header: shownHeader, rows }];
  };

  const sheetBlocks = async (sheet: Sheet, cells: CellValue[][] = []): Promise<DocumentBlock[]> => {
    const { columns, rows, chart } = sheet;
    const shown = (row: number, column: number): string =>
      shownCell(sheet, cells, row, column, formatter);
    const headers = columns.map(({ header }) => header);
    const table = await tableOf(headers, rows.length, (row) =>
      headers.slice(0, DOCUMENT_LIMITS.tableColumns).map((_, column) => shown(row, column)),
    );
    if (!chart) return table;
    const { labelColumn, valueColumns, firstRow, lastRow, title } = chart;
    const used = [labelColumn, ...valueColumns];
    const heading: DocumentBlock = { type: 'heading', level: 2, text: title };
    if (!fits(heading)) return table;
    const numbers = await tableOf(
      used.map((column) => headers[column] ?? ''),
      lastRow - firstRow + 1,
      (row) => used.map((column) => shown(firstRow + row, column)),
    );
    return [...table, heading, ...numbers];
  };

  const slideBlocks = async (slide: Slide): Promise<DocumentBlock[]> => {
    const blocks: DocumentBlock[] = [];
    const add = (...parts: DocumentBlock[]): void => {
      if (fits(parts)) blocks.push(...parts);
    };
    if (slide.layout === 'title') {
      if (slide.subtitle !== undefined) add({ type: 'paragraph', text: slide.subtitle });
    } else if (slide.layout === 'bullets') {
      add({ type: 'list', isNumbered: false, items: slide.bullets });
    } else if (slide.layout === 'table') {
      const { header, rows } = slide;
      blocks.push(...(await tableOf(header, rows.length, (row) => rows[row] ?? [])));
    } else {
      const { labels, series } = slide;
      const header = [translate('document.chartLabel'), ...series.map(({ name }) => name)];
      const numbers = await tableOf(header, labels.length, (row) => [
        labels[row] ?? '',
        ...series.map(({ values: all }) => formatter.number(all[row] ?? 0, 'general')),
      ]);
      blocks.push(...numbers);
    }
    if (slide.notes !== undefined) {
      add(
        { type: 'heading', level: 3, text: translate('document.speakerNotes') },
        { type: 'paragraph', text: slide.notes },
      );
    }
    return blocks;
  };

  // The text of a document is never more than that of its plan, so it always fits.
  if (plan.format === 'docx' || plan.format === 'pdf') {
    return { sections: [{ title: plan.title, blocks: plan.blocks }], isPartial };
  }
  const sections: Section[] = [];
  const parts =
    plan.format === 'xlsx'
      ? plan.sheets.map((sheet, index) => ({
          title: sheet.name,
          read: () => sheetBlocks(sheet, values[index]),
        }))
      : plan.slides.map((slide) => ({ title: slide.title, read: () => slideBlocks(slide) }));
  for (const { title, read } of parts) {
    if (!fits(title)) break;
    sections.push({ title, blocks: await read() });
    await pace.step(100);
  }
  return { sections, isPartial };
};
