import { promisify } from 'node:util';
import { crc32, deflate } from 'node:zlib';

const pack = promisify(deflate);

const chunk = (type: string, content: Buffer): Buffer => {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(content.length);
  const checked = Buffer.concat([Buffer.from(type, 'latin1'), content]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(checked));
  return Buffer.concat([head, checked, sum]);
};

export interface Png {
  readonly width: number;
  readonly height: number;
  /** For each row its filter and then red, green and blue of each pixel. */
  readonly rows: Buffer;
  /** Written into the file as text that other programs show. */
  readonly texts: Readonly<Record<string, string>>;
  readonly language: string;
}

/** Writes a picture with 8 bits for each color and without transparency. */
export const writePng = async ({ width, height, rows, texts, language }: Png): Promise<Buffer> => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', header),
    chunk('sRGB', Buffer.from([0])),
    ...Object.entries(texts).map(([name, text]) =>
      // Not compressed, and without a translated name.
      chunk('iTXt', Buffer.from(`${name}\0\0\0${language}\0\0${text}`, 'utf8')),
    ),
    chunk('IDAT', await pack(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};
