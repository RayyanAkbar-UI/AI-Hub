import type { DocumentBlock } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import type { TextDocument } from './docx.ts';
import { RenderRefusedError } from './errors.ts';
import { type Glyph, glyphsOf, type Line, type Weight, widthOf, wrap } from './fonts.ts';
import { RENDER_LIMITS } from './limits.ts';
import { LANGUAGE } from './locale.ts';
import type { Pace } from './pace.ts';
import { area, PdfFile } from './pdf-file.ts';
import { MANY_COLUMNS, shareWidth } from './tables.ts';
import { COLOR } from './theme.ts';

/** A4 in points. `y` in this file counts from the top of the page. */
const PAGE = { width: 595, height: 842, margin: 56 } as const;
const TOP = 64;
const BOTTOM = PAGE.height - 60;
const WIDTH = PAGE.width - 2 * PAGE.margin;
const LINE_HEIGHT = 1.4;
/** Notes take at most this part of a page, and a longer one goes on on the next page. */
const NOTES_HEIGHT = (BOTTOM - TOP) * 0.4;
const NOTE = { size: 8, line: 8 * 1.35, gap: 10 } as const;
const HEADINGS = { 1: 16, 2: 13, 3: 11 } as const;
const TEXT_SIZE = 10.5;
const CELL = { x: 4, y: 3 } as const;

export const renderPdf = async (document: TextDocument, pace: Pace): Promise<Buffer> => {
  const { title, blocks, locale, createdAt, label } = document;
  const file = new PdfFile();
  const pages: string[][] = [];
  /** Lines of notes that wait for the end of this page or for the next one. */
  let waiting: Line[] = [];
  let notes: Line[] = [];
  let y = TOP;
  /** Whether a character was shown as a box, because no font has it. */
  const seen = { box: false };

  const draw = (command: string): void => {
    if (command) pages.at(-1)?.push(command);
  };
  const drawText = (
    glyphs: readonly Glyph[],
    size: number,
    x: number,
    at: number,
    color: string,
  ) => {
    seen.box ||= glyphs.some(({ glyph }) => glyph === 0);
    draw(file.text(glyphs, size, x, PAGE.height - at, color));
  };
  const drawArea = (x: number, at: number, width: number, height: number, color: string) =>
    draw(area(x, PAGE.height - at - height, width, height, color));

  const notesHeight = (lines: number): number => (lines === 0 ? 0 : lines * NOTE.line + NOTE.gap);
  const addNotes = (): void => {
    const room = Math.min(NOTES_HEIGHT, BOTTOM - y);
    const most = Math.max(0, Math.floor((room - NOTE.gap) / NOTE.line) - notes.length);
    notes = [...notes, ...waiting.slice(0, most)];
    waiting = waiting.slice(most);
  };
  const finishPage = (): void => {
    if (notes.length === 0) return;
    let at = BOTTOM - notesHeight(notes.length);
    drawArea(PAGE.margin, at + 4, 120, 0.5, COLOR.muted);
    at += NOTE.gap;
    for (const { glyphs } of notes) {
      drawText(glyphs, NOTE.size, PAGE.margin, at + NOTE.size, COLOR.muted);
      at += NOTE.line;
    }
    notes = [];
  };
  const newPage = (): void => {
    finishPage();
    if (pages.length >= RENDER_LIMITS.pdfPages) {
      throw new RenderRefusedError('too_large', 'The document has too many pages');
    }
    pages.push([]);
    y = TOP;
    addNotes();
  };
  const room = (): number => BOTTOM - notesHeight(notes.length) - y;
  const need = (height: number): void => {
    if (height > room()) newPage();
  };

  const writeText = async (
    text: string,
    options: {
      readonly size: number;
      readonly weight?: Weight;
      readonly color?: string;
      readonly indent?: number;
      /** Stands before the first line, for example the number of an item. */
      readonly mark?: string;
      readonly noteNumber?: number;
      readonly note?: string | undefined;
    },
  ): Promise<void> => {
    const { size, weight = 'regular', color = COLOR.text, indent = 0, mark, note } = options;
    const height = size * LINE_HEIGHT;
    const lines = wrap(text, weight, (WIDTH - indent) / size);
    const raised = note === undefined ? [] : glyphsOf(String(options.noteNumber), 'regular');
    if (note !== undefined) {
      const last = lines.at(-1);
      // The number of the note needs a little room behind the last word.
      if (last && widthOf(last.glyphs) * size + 14 > WIDTH - indent) {
        lines.push({ glyphs: [], join: '\n' });
      }
    }
    for (const [index, { glyphs }] of lines.entries()) {
      const isLast = index === lines.length - 1;
      need(isLast && note !== undefined ? height + notesHeight(2) : height);
      const base = y + size * 1.05;
      if (index === 0 && mark !== undefined) {
        const glyphs = glyphsOf(mark, weight);
        const x = PAGE.margin + indent - widthOf(glyphs) * size - 6;
        drawText(glyphs, size, x, base, color);
      }
      drawText(glyphs, size, PAGE.margin + indent, base, color);
      y += height;
      if (isLast && note !== undefined) {
        const end = PAGE.margin + indent + widthOf(glyphs) * size + 1;
        drawText(raised, size * 0.65, end, base - size * 0.35, color);
        waiting.push(...wrap(`${options.noteNumber} ${note}`, 'regular', WIDTH / NOTE.size));
        addNotes();
      }
      if (pace.spend(glyphs.length + 10)) await pace.pause();
    }
  };

  const writeTable = async ({
    header,
    rows,
  }: Extract<DocumentBlock, { type: 'table' }>): Promise<void> => {
    const size = header.length > MANY_COLUMNS ? 7 : 9;
    const line = size * 1.3;
    const widths = shareWidth(header, rows, WIDTH / size).map((share) => share * WIDTH);
    const measure = (cells: readonly string[], weight: Weight): Line[][] =>
      cells.map((text, column) => wrap(text, weight, ((widths[column] ?? 0) - 2 * CELL.x) / size));
    const tallest = (cells: readonly Line[][]) => Math.max(...cells.map(({ length }) => length));
    const drawRow = (cells: readonly Line[][], isHeader: boolean): void => {
      const height = tallest(cells) * line + 2 * CELL.y;
      if (isHeader) drawArea(PAGE.margin, y, WIDTH, height, COLOR.accent);
      let x: number = PAGE.margin;
      for (const [column, lines] of cells.entries()) {
        for (const [index, { glyphs }] of lines.entries()) {
          drawText(
            glyphs,
            size,
            x + CELL.x,
            y + CELL.y + index * line + size,
            isHeader ? COLOR.white : COLOR.text,
          );
        }
        x += widths[column] ?? 0;
      }
      y += height;
      drawArea(PAGE.margin, y - 0.5, WIDTH, 0.5, COLOR.line);
    };
    const top = measure(header, 'bold');
    const topHeight = tallest(top) * line + 2 * CELL.y;
    const wholePage = BOTTOM - TOP - topHeight;
    let isFirst = true;
    for (const cells of rows) {
      let left = measure(cells, 'regular');
      do {
        const height = tallest(left) * line + 2 * CELL.y;
        const needed = Math.min(height, 3 * line + 2 * CELL.y);
        const isTall = height > wholePage;
        if (isFirst) {
          need(topHeight + (isTall ? needed : height));
          drawRow(top, true);
          isFirst = false;
        } else if ((isTall ? needed : height) > room()) {
          newPage();
          drawRow(top, true);
        }
        // Only a row that is taller than a page is cut, between two lines of its text.
        const most = Math.max(1, Math.floor((room() - 2 * CELL.y) / line));
        drawRow(
          left.map((lines) => lines.slice(0, most)),
          false,
        );
        left = left.map((lines) => lines.slice(most));
        await pace.step(cells.length * 100);
      } while (tallest(left) > 0);
    }
    y += 10;
  };

  newPage();
  await writeText(title, { size: 22, weight: 'bold', color: COLOR.accent });
  y += 10;
  let noteNumber = 0;
  for (const block of blocks) {
    switch (block.type) {
      case 'heading': {
        const size = HEADINGS[block.level];
        const height = wrap(block.text, 'bold', WIDTH / size).length * size * LINE_HEIGHT;
        if (y > TOP) y += 8;
        // A heading never stands alone at the end of a page.
        need(height + 3 * TEXT_SIZE * LINE_HEIGHT);
        await writeText(block.text, { size, weight: 'bold', color: COLOR.accent });
        y += 3;
        break;
      }
      case 'paragraph':
        if (block.footnote !== undefined) noteNumber += 1;
        await writeText(block.text, { size: TEXT_SIZE, note: block.footnote, noteNumber });
        y += 7;
        break;
      case 'list':
        for (const [index, item] of block.items.entries()) {
          const mark = block.isNumbered ? `${index + 1}.` : '•';
          await writeText(item, { size: TEXT_SIZE, indent: block.isNumbered ? 30 : 18, mark });
          y += 3;
        }
        y += 4;
        break;
      case 'table':
        await writeTable(block);
        break;
      case 'page_break':
        newPage();
    }
    await pace.step(100);
  }
  if (seen.box || [...notes, ...waiting].some(({ glyphs }) => glyphs.some((g) => g.glyph === 0))) {
    y += 6;
    await writeText(createTranslator(locale)('document.missingCharacters'), {
      size: 8.5,
      color: COLOR.muted,
    });
  }
  while (waiting.length > 0) newPage();
  finishPage();

  const top = label === undefined ? undefined : glyphsOf(label, 'bold');
  const contents: string[] = [];
  for (const [index, commands] of pages.entries()) {
    const base = PAGE.height - 36;
    if (top) commands.push(file.text(top, 9, PAGE.margin, base, COLOR.accent));
    const number = glyphsOf(`${index + 1} / ${pages.length}`, 'regular');
    const x = PAGE.width - PAGE.margin - widthOf(number) * 8.5;
    commands.push(file.text(number, 8.5, x, 30, COLOR.muted));
    contents.push(commands.join('\n'));
  }
  return file.finish(
    contents,
    { title, language: LANGUAGE[locale], createdAt, width: PAGE.width, height: PAGE.height },
    pace,
  );
};
