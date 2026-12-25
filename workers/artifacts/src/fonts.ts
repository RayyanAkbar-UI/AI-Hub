import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { inflateSync } from 'node:zlib';

/**
 * Noto Sans for the PDF and for measuring text. The files come from the installed packages, are
 * read once when this module loads, and are never read while a file is made.
 */
interface Font {
  readonly name: string;
  readonly tables: ReadonlyMap<string, Buffer>;
  /** From a character to its shape. */
  readonly glyphs: ReadonlyMap<number, number>;
  readonly widths: readonly number[];
  readonly offsets: readonly number[];
  readonly ascent: number;
  readonly descent: number;
  readonly box: readonly number[];
}

/** A WOFF file is the font with each table compressed. */
const readTables = (file: Buffer): Map<string, Buffer> => {
  const tables = new Map<string, Buffer>();
  for (let index = 0; index < file.readUInt16BE(12); index += 1) {
    const at = 44 + index * 20;
    const offset = file.readUInt32BE(at + 4);
    const packed = file.readUInt32BE(at + 8);
    const data = file.subarray(offset, offset + packed);
    const size = file.readUInt32BE(at + 12);
    tables.set(file.toString('latin1', at, at + 4), packed < size ? inflateSync(data) : data);
  }
  return tables;
};

const readGlyphs = (cmap: Buffer): Map<number, number> => {
  const glyphs = new Map<number, number>();
  for (let index = 0; index < cmap.readUInt16BE(2); index += 1) {
    const at = cmap.readUInt32BE(8 + index * 8);
    const format = cmap.readUInt16BE(at);
    if (format === 12) {
      for (let group = 0; group < cmap.readUInt32BE(at + 12); group += 1) {
        const from = cmap.readUInt32BE(at + 16 + group * 12);
        const to = cmap.readUInt32BE(at + 20 + group * 12);
        const glyph = cmap.readUInt32BE(at + 24 + group * 12);
        for (let code = from; code <= to; code += 1) glyphs.set(code, glyph + code - from);
      }
    } else if (format === 4) {
      const size = cmap.readUInt16BE(at + 6);
      for (let segment = 0; segment < size; segment += 2) {
        const to = cmap.readUInt16BE(at + 14 + segment);
        const from = cmap.readUInt16BE(at + 16 + size + segment);
        const delta = cmap.readUInt16BE(at + 16 + size * 2 + segment);
        const rangeAt = at + 16 + size * 3 + segment;
        const range = cmap.readUInt16BE(rangeAt);
        for (let code = from; code <= to && code < 0xffff; code += 1) {
          const raw = range === 0 ? code : cmap.readUInt16BE(rangeAt + range + (code - from) * 2);
          if (range === 0 || raw !== 0) glyphs.set(code, (raw + delta) & 0xffff);
        }
      }
    }
  }
  return glyphs;
};

const tableOf = (tables: ReadonlyMap<string, Buffer>, name: string): Buffer => {
  const table = tables.get(name);
  if (!table) throw new Error(`The font has no table ${name}`);
  return table;
};

const { resolve } = createRequire(import.meta.url);

const load = (family: string, subset: string, weight: 400 | 700): Font => {
  const folder = dirname(resolve(`@fontsource/${family}/package.json`));
  const file = readFileSync(join(folder, 'files', `${family}-${subset}-${weight}-normal.woff`));
  const tables = readTables(file);
  const [head, hhea, hmtx, maxp, loca] = ['head', 'hhea', 'hmtx', 'maxp', 'loca'].map((name) =>
    tableOf(tables, name),
  ) as [Buffer, Buffer, Buffer, Buffer, Buffer];
  // Every font here has 1,000 units, which is also the unit of a PDF.
  if (head.readUInt16BE(18) !== 1000) throw new Error('The font has another unit');
  const count = maxp.readUInt16BE(4);
  const measured = hhea.readUInt16BE(34);
  const isLong = head.readInt16BE(50) === 1;
  return {
    name: `${family}-${subset}-${weight}`.replace(/[^a-z0-9]/g, ''),
    tables,
    glyphs: readGlyphs(tableOf(tables, 'cmap')),
    widths: Array.from({ length: count }, (_, glyph) =>
      hmtx.readUInt16BE(Math.min(glyph, measured - 1) * 4),
    ),
    offsets: Array.from({ length: count + 1 }, (_, glyph) =>
      isLong ? loca.readUInt32BE(glyph * 4) : loca.readUInt16BE(glyph * 2) * 2,
    ),
    ascent: hhea.readInt16BE(4),
    descent: hhea.readInt16BE(6),
    box: [36, 38, 40, 42].map((at) => head.readInt16BE(at)),
  };
};

const SUBSETS = [
  'latin',
  'latin-ext',
  'vietnamese',
  'greek',
  'greek-ext',
  'cyrillic',
  'cyrillic-ext',
];
const MATH = load('noto-sans-math', 'latin', 400);
const FONTS = {
  regular: [...SUBSETS.map((subset) => load('noto-sans', subset, 400)), MATH],
  bold: [...SUBSETS.map((subset) => load('noto-sans', subset, 700)), MATH],
} as const;
export type Weight = keyof typeof FONTS;

/** The math font also has single Arabic letters, which would be shown in a wrong order and form. */
const isSign = (code: number): boolean =>
  (code >= 0x2000 && code < 0x2c00) || (code >= 0x1d400 && code < 0x1d800);

export interface Glyph {
  readonly text: string;
  readonly font: Font;
  /** 0 is the box that stands for a character no font has, and -1 has nothing to show. */
  readonly glyph: number;
  readonly width: number;
}
export type { Font };

const cache = { regular: new Map<string, Glyph>(), bold: new Map<string, Glyph>() };

const findGlyph = (text: string, weight: Weight): Glyph => {
  const known = cache[weight].get(text);
  if (known) return known;
  const code = text.codePointAt(0) ?? 0;
  const fonts = FONTS[weight];
  if (INVISIBLE.test(text)) return { text, font: fonts[0], glyph: -1, width: 0 };
  const font = fonts.find((one) => one.glyphs.has(code) && (one !== MATH || isSign(code)));
  const [base] = fonts;
  const glyph = font?.glyphs.get(code) ?? 0;
  const used = font ?? base;
  const found = { text, font: used, glyph, width: used.widths[glyph] ?? 0 };
  // Fonts cover a few thousand characters. Others are not kept, so a text cannot fill the memory.
  if (font) cache[weight].set(text, found);
  return found;
};

/** Joiners, direction marks and variants have no shape of their own. */
const INVISIBLE = /^[\p{Cf}\p{Variation_Selector}]$/u;

export const glyphsOf = (text: string, weight: Weight): Glyph[] =>
  Array.from(text.normalize('NFC'), (one) => findGlyph(one, weight));

export const widthOf = (glyphs: readonly Glyph[]): number =>
  glyphs.reduce((sum, { width }) => sum + width, 0) / 1000;

const isSpace = (glyph: Glyph | undefined): boolean => glyph?.text === ' ';

export interface Line {
  readonly glyphs: readonly Glyph[];
  /** What stood between this line and the next one. */
  readonly join: string;
}

/**
 * Breaks one text into lines that fit `width`, both for a letter size of 1. A word longer than a
 * line is broken, so nothing runs over the edge. A mark stays with its letter.
 */
export const wrap = (text: string, weight: Weight, width: number): Line[] => {
  const lines: Line[] = [];
  const limit = width * 1000;
  for (const paragraph of text.replaceAll('\t', '    ').split(/[\n\u2028\u2029]/)) {
    const glyphs = glyphsOf(paragraph, weight);
    let start = 0;
    let used = 0;
    // Where the line can end, and where the next one then begins.
    let end = 0;
    let next = 0;
    for (let index = 0; index < glyphs.length; index += 1) {
      const glyph = glyphs[index] as Glyph;
      if (isSpace(glyph)) [end, next] = [index, index + 1];
      used += glyph.width;
      if (used > limit && !isSpace(glyph) && glyph.width > 0 && index > start) {
        if (next <= start) [end, next] = [index, index];
        lines.push({ glyphs: glyphs.slice(start, end), join: end < next ? ' ' : '' });
        start = next;
        used = 0;
        for (let at = start; at <= index; at += 1) used += glyphs[at]?.width ?? 0;
      }
      if (glyph.text === '-') [end, next] = [index + 1, index + 1];
    }
    lines.push({ glyphs: glyphs.slice(start), join: '\n' });
  }
  return lines;
};

const align = (size: number): number => (size + 3) & ~3;

/** A shape can be made of others, for example é of e and its mark. */
const withParts = (font: Font, wanted: Iterable<number>): Set<number> => {
  const glyf = tableOf(font.tables, 'glyf');
  const all = new Set<number>([0, ...wanted]);
  for (const glyph of all) {
    const start = font.offsets[glyph] ?? 0;
    if (font.offsets[glyph + 1] === start || glyf.readInt16BE(start) >= 0) continue;
    for (let at = start + 10, more = true; more;) {
      const flags = glyf.readUInt16BE(at);
      all.add(glyf.readUInt16BE(at + 2));
      at += 4 + (flags & 1 ? 4 : 2);
      if (flags & 8) at += 2;
      else if (flags & 0x40) at += 4;
      else if (flags & 0x80) at += 8;
      more = (flags & 0x20) !== 0;
    }
  }
  return all;
};

/** A font file with only the shapes a document uses. The same shapes give the same bytes. */
export const subsetOf = (font: Font, wanted: Iterable<number>): Buffer => {
  const used = withParts(font, wanted);
  const source = tableOf(font.tables, 'glyf');
  const count = font.widths.length;
  const loca = Buffer.alloc((count + 1) * 4);
  const shapes: Buffer[] = [];
  let size = 0;
  for (let glyph = 0; glyph < count; glyph += 1) {
    loca.writeUInt32BE(size, glyph * 4);
    if (!used.has(glyph)) continue;
    const shape = source.subarray(font.offsets[glyph], font.offsets[glyph + 1]);
    shapes.push(shape, Buffer.alloc(align(shape.length) - shape.length));
    size += align(shape.length);
  }
  loca.writeUInt32BE(size, count * 4);
  const head = Buffer.from(tableOf(font.tables, 'head'));
  head.writeUInt32BE(0, 8);
  head.writeInt16BE(1, 50);

  const tables: [string, Buffer][] = [
    ['glyf', Buffer.concat(shapes)],
    ['head', head],
    ...['hhea', 'hmtx'].map((name): [string, Buffer] => [name, tableOf(font.tables, name)]),
    ['loca', loca],
    ['maxp', tableOf(font.tables, 'maxp')],
    // Holds the copyright and the license.
    ['name', tableOf(font.tables, 'name')],
  ];
  const power = Math.floor(Math.log2(tables.length));
  const directory = Buffer.alloc(12 + tables.length * 16);
  directory.writeUInt32BE(0x00010000, 0);
  directory.writeUInt16BE(tables.length, 4);
  directory.writeUInt16BE(2 ** power * 16, 6);
  directory.writeUInt16BE(power, 8);
  directory.writeUInt16BE(tables.length * 16 - 2 ** power * 16, 10);
  let offset = directory.length;
  const body: Buffer[] = [];
  for (const [index, [name, table]] of tables.entries()) {
    const at = 12 + index * 16;
    const padded = Buffer.alloc(align(table.length));
    table.copy(padded);
    let sum = 0;
    for (let word = 0; word < padded.length; word += 4)
      sum = (sum + padded.readUInt32BE(word)) >>> 0;
    directory.write(name, at, 'latin1');
    directory.writeUInt32BE(sum, at + 4);
    directory.writeUInt32BE(offset, at + 8);
    directory.writeUInt32BE(table.length, at + 12);
    offset += padded.length;
    body.push(padded);
  }
  return Buffer.concat([directory, ...body]);
};
