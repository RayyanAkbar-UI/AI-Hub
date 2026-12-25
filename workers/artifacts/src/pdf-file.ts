import { promisify } from 'node:util';
import { deflate } from 'node:zlib';
import { type Font, type Glyph, subsetOf } from './fonts.ts';
import type { Pace } from './pace.ts';

const compress = promisify(deflate);

/** Text in a PDF outside of a page is written as numbers, so no sign in it can end it. */
const hexText = (text: string): string =>
  `<FEFF${Array.from({ length: text.length }, (_, at) => hex(text.charCodeAt(at))).join('')}>`;
const hex = (value: number): string => value.toString(16).padStart(4, '0').toUpperCase();

/** Two bytes name a character, and some numbers stay free. */
const MAX_CHARACTERS = 60_000;

/** One font of the file, with the characters that the document uses. */
class UsedFont {
  readonly name: string;
  readonly font: Font;
  readonly #codes = new Map<string, number>();
  readonly #glyphs: Glyph[] = [];

  constructor(name: string, font: Font) {
    this.name = name;
    this.font = font;
  }

  /** Each character has its own number, also when all of them show the same box. */
  codeOf(glyph: Glyph): string {
    let code = this.#codes.get(glyph.text);
    if (code === undefined) {
      if (this.#glyphs.length >= MAX_CHARACTERS) return hex(MAX_CHARACTERS);
      this.#glyphs.push(glyph);
      code = this.#glyphs.length;
      this.#codes.set(glyph.text, code);
    }
    return hex(code);
  }

  async write(file: PdfFile): Promise<number> {
    const { font } = this;
    const program = subsetOf(
      font,
      this.#glyphs.map(({ glyph }) => glyph),
    );
    const name = `/${this.name}AAA+${font.name}`;
    const stream = await file.addStream(program, `/Length1 ${program.length}`);
    const descriptor = file.add(
      `<< /Type /FontDescriptor /FontName ${name} /Flags 4 /FontBBox [${font.box.join(' ')}] /ItalicAngle 0 /Ascent ${font.ascent} /Descent ${font.descent} /CapHeight 714 /StemV 80 /FontFile2 ${stream} 0 R >>`,
    );
    const map = Buffer.alloc((this.#glyphs.length + 1) * 2);
    for (const [index, { glyph }] of this.#glyphs.entries()) {
      map.writeUInt16BE(glyph, (index + 1) * 2);
    }
    const toGlyph = await file.addStream(map);
    const inner = file.add(
      `<< /Type /Font /Subtype /CIDFontType2 /BaseFont ${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} 0 R /DW ${font.widths[0] ?? 600} /W [1 [${this.#glyphs.map(({ width }) => width).join(' ')}]] /CIDToGIDMap ${toGlyph} 0 R >>`,
    );
    const lines: string[] = [];
    for (let from = 0; from < this.#glyphs.length; from += 100) {
      const part = this.#glyphs.slice(from, from + 100);
      lines.push(`${part.length} beginbfchar`);
      for (const [index, { text }] of part.entries()) {
        const units = Array.from({ length: text.length }, (_, at) => hex(text.charCodeAt(at)));
        lines.push(`<${hex(from + index + 1)}> <${units.join('')}>`);
      }
      lines.push('endbfchar');
    }
    // With this table, copied and searched text is right, also for a character shown as a box.
    const toUnicode = await file.addStream(
      Buffer.from(
        `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${lines.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n`,
      ),
    );
    return file.add(
      `<< /Type /Font /Subtype /Type0 /BaseFont ${name} /Encoding /Identity-H /DescendantFonts [${inner} 0 R] /ToUnicode ${toUnicode} 0 R >>`,
    );
  }
}

/**
 * A PDF with text, lines and areas only. There is no way to add an action, a script, a link or an
 * attachment.
 */
export class PdfFile {
  readonly #objects: (Buffer | undefined)[] = [];
  readonly #fonts = new Map<Font, UsedFont>();

  reserve(): number {
    this.#objects.push(undefined);
    return this.#objects.length;
  }

  add(content: string | Buffer, number = this.reserve()): number {
    this.#objects[number - 1] = Buffer.from(content);
    return number;
  }

  async addStream(data: Uint8Array, entries = ''): Promise<number> {
    const packed = await compress(data);
    return this.add(
      Buffer.concat([
        Buffer.from(`<< /Length ${packed.length} /Filter /FlateDecode ${entries}>>\nstream\n`),
        packed,
        Buffer.from('\nendstream'),
      ]),
    );
  }

  /** The commands that show one line of text. `x` and `y` are its left end on the base line. */
  text(glyphs: readonly Glyph[], size: number, x: number, y: number, color: string): string {
    const runs: string[] = [];
    let current: Font | undefined;
    let codes = '';
    const finish = () => {
      if (codes) runs.push(`<${codes}> Tj`);
      codes = '';
    };
    for (const glyph of glyphs) {
      if (glyph.glyph < 0) continue;
      let used = this.#fonts.get(glyph.font);
      if (!used) {
        used = new UsedFont(`F${String.fromCharCode(65 + this.#fonts.size)}A`, glyph.font);
        this.#fonts.set(glyph.font, used);
      }
      if (current !== glyph.font) {
        finish();
        runs.push(`/${used.name} ${size} Tf`);
        current = glyph.font;
      }
      codes += used.codeOf(glyph);
    }
    finish();
    return runs.length === 0
      ? ''
      : `BT ${ink(color)} ${round(x)} ${round(y)} Td ${runs.join(' ')} ET`;
  }

  async finish(
    pages: readonly string[],
    details: { title: string; language: string; createdAt: string; width: number; height: number },
    pace: Pace,
  ): Promise<Buffer> {
    const { title, language, createdAt, width, height } = details;
    const tree = this.reserve();
    const resources = this.reserve();
    const kids: number[] = [];
    for (const page of pages) {
      const content = await this.addStream(Buffer.from(page));
      kids.push(
        this.add(
          `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${width} ${height}] /Resources ${resources} 0 R /Contents ${content} 0 R >>`,
        ),
      );
      await pace.step(1_000);
    }
    const fonts: string[] = [];
    for (const font of this.#fonts.values()) {
      await pace.pause();
      fonts.push(`/${font.name} ${await font.write(this)} 0 R`);
    }
    this.add(`<< /Font << ${fonts.join(' ')} >> >>`, resources);
    this.add(
      `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((kid) => `${kid} 0 R`).join(' ')}] >>`,
      tree,
    );
    const catalog = this.add(
      `<< /Type /Catalog /Pages ${tree} 0 R /Lang (${language}) /ViewerPreferences << /DisplayDocTitle true >> >>`,
    );
    const time = new Date(createdAt).toISOString().replace(/\D/g, '').slice(0, 14);
    const info = this.add(
      `<< /Title ${hexText(title)} /Creator (AI Hub) /Producer (AI Hub) /CreationDate (D:${time}Z) /ModDate (D:${time}Z) >>`,
    );

    const parts: Buffer[] = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
    let offset = parts[0]?.length ?? 0;
    const offsets: number[] = [];
    for (const [index, object] of this.#objects.entries()) {
      if (!object) throw new Error('An object of the PDF was reserved and never written');
      const part = Buffer.concat([
        Buffer.from(`${index + 1} 0 obj\n`),
        object,
        Buffer.from('\nendobj\n'),
      ]);
      offsets.push(offset);
      offset += part.length;
      parts.push(part);
    }
    parts.push(
      Buffer.from(
        `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets
          .map((at) => `${String(at).padStart(10, '0')} 00000 n \n`)
          .join(
            '',
          )}trailer\n<< /Size ${offsets.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${offset}\n%%EOF\n`,
      ),
    );
    return Buffer.concat(parts);
  }
}

const round = (value: number): string => String(Math.round(value * 100) / 100);

const ink = (color: string): string =>
  `${[0, 2, 4].map((at) => round(Number.parseInt(color.slice(at, at + 2), 16) / 255)).join(' ')} rg`;

export const area = (x: number, y: number, width: number, height: number, color: string): string =>
  `${ink(color)} ${round(x)} ${round(y)} ${round(width)} ${round(height)} re f`;
