import { promisify } from 'node:util';
import { crc32, deflateRaw } from 'node:zlib';
import type { Pace } from './pace.ts';

const deflate = promisify(deflateRaw);

/** Name and content of one part. */
export type Part = readonly [name: string, content: string | Uint8Array];

/** 1980-01-01, the first date a ZIP file can hold. A real one would change the bytes. */
const DATE = 0x21;
const UTF8 = 0x0800;

/** Writes a ZIP file with nothing in it that depends on the time or the computer. */
export const writeZip = async (parts: readonly Part[], pace: Pace): Promise<Buffer> => {
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of parts) {
    await pace.pause();
    const data = Buffer.from(content);
    const packed = await deflate(data);
    const nameBytes = Buffer.from(name);

    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(UTF8, 2);
    shared.writeUInt16LE(8, 4);
    shared.writeUInt16LE(DATE, 8);
    shared.writeUInt32LE(crc32(data), 10);
    shared.writeUInt32LE(packed.length, 14);
    shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(nameBytes.length, 22);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    shared.copy(entry, 6);
    entry.writeUInt32LE(offset, 42);
    directory.push(entry, nameBytes);

    files.push(Buffer.from('PK\x03\x04', 'latin1'), shared, nameBytes, packed);
    offset += 30 + nameBytes.length + packed.length;
  }
  const directorySize = directory.reduce((sum, { length }) => sum + length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, ...directory, end]);
};
