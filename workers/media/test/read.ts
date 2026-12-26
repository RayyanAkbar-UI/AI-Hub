/** Reads finished files for the tests, without the code that wrote them and strictly. */
import { inflateSync } from 'node:zlib';

const must = (isTrue: boolean, what: string): void => {
  if (!isTrue) throw new Error(what);
};

/** The checksum of PNG, calculated bit by bit from its definition. */
const checksum = (bytes: Buffer): number => {
  let sum = 0xffffffff;
  for (const byte of bytes) {
    sum ^= byte;
    for (let bit = 0; bit < 8; bit += 1) sum = sum & 1 ? (sum >>> 1) ^ 0xedb88320 : sum >>> 1;
  }
  return (sum ^ 0xffffffff) >>> 0;
};

export const readPng = (file: Uint8Array) => {
  const bytes = Buffer.from(file);
  must(bytes.toString('latin1', 0, 8) === '\x89PNG\r\n\x1a\n', 'Not a PNG file');
  const texts: Record<string, string> = {};
  const packed: Buffer[] = [];
  const types: string[] = [];
  let size = { width: 0, height: 0 };
  let at = 8;
  while (at < bytes.length) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    const content = bytes.subarray(at + 8, at + 8 + length);
    must(content.length === length, 'A part is cut off');
    const sum = bytes.readUInt32BE(at + 8 + length);
    must(checksum(bytes.subarray(at + 4, at + 8 + length)) === sum, `Damaged: ${type}`);
    types.push(type);
    if (type === 'IHDR') {
      size = { width: content.readUInt32BE(0), height: content.readUInt32BE(4) };
      must(content.subarray(8).equals(Buffer.from([8, 2, 0, 0, 0])), 'Another kind of picture');
    } else if (type === 'iTXt') {
      const [name = '', , , , , text = ''] = content.toString('utf8').split('\0');
      texts[name] = text;
    } else if (type === 'IDAT') packed.push(content);
    at += 12 + length;
  }
  must(types[0] === 'IHDR' && types.at(-1) === 'IEND', 'The parts are in the wrong order');
  const rows = inflateSync(Buffer.concat(packed));
  const stride = 1 + size.width * 3;
  must(rows.length === stride * size.height, 'The picture has another size');
  const colorAt = (x: number, y: number): readonly number[] => {
    must(rows[y * stride] === 0, 'An unknown filter');
    return [...rows.subarray(y * stride + 1 + x * 3, y * stride + 4 + x * 3)];
  };
  return { ...size, texts, colorAt };
};

export const readWav = (file: Uint8Array) => {
  const bytes = Buffer.from(file);
  const nameAt = (at: number): string => bytes.toString('latin1', at, at + 4);
  must(nameAt(0) === 'RIFF' && nameAt(8) === 'WAVE', 'Not a WAV file');
  must(bytes.readUInt32LE(4) === bytes.length - 8, 'The file has another size');
  const texts: Record<string, string> = {};
  let format: readonly number[] = [];
  let samples = new Int16Array();
  const readChunks = (start: number, end: number): void => {
    for (let at = start; at < end;) {
      const type = nameAt(at);
      const length = bytes.readUInt32LE(at + 4);
      const content = bytes.subarray(at + 8, at + 8 + length);
      must(at + 8 + length <= end, 'A part is cut off');
      if (type === 'fmt ') {
        format = [0, 2, 12, 14].map((offset) => content.readUInt16LE(offset));
        format = [...format, content.readUInt32LE(4), content.readUInt32LE(8)];
      } else if (type === 'LIST') readChunks(at + 12, at + 8 + length);
      else if (type === 'data') {
        samples = Int16Array.from({ length: length / 2 }, (_, index) =>
          content.readInt16LE(index * 2),
        );
      } else {
        must(content.at(-1) === 0, 'A text without its end');
        texts[type] = content.toString('latin1', 0, length - 1);
      }
      at += 8 + length + (length % 2);
    }
  };
  readChunks(12, bytes.length);
  return { format, samples, texts };
};
