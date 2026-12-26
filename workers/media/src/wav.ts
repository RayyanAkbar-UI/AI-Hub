/** With an even number of bytes, as the format wants. The length does not count the filler. */
const chunk = (type: string, content: Buffer): Buffer => {
  const head = Buffer.alloc(8);
  head.write(type, 'latin1');
  head.writeUInt32LE(content.length, 4);
  return Buffer.concat([head, content, Buffer.alloc(content.length % 2)]);
};

/** Writes one channel with 16 bits for each sample. `texts` must be plain ASCII. */
export const writeWav = (
  samples: Int16Array,
  rate: number,
  texts: Readonly<Record<string, string>>,
): Buffer => {
  const format = Buffer.alloc(16);
  // PCM, one channel, samples and bytes for each second, bytes and bits for each sample.
  format.writeUInt16LE(1, 0);
  format.writeUInt16LE(1, 2);
  format.writeUInt32LE(rate, 4);
  format.writeUInt32LE(rate * 2, 8);
  format.writeUInt16LE(2, 12);
  format.writeUInt16LE(16, 14);
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, index) => data.writeInt16LE(sample, index * 2));
  const info = Object.entries(texts).map(([type, text]) =>
    chunk(type, Buffer.from(`${text}\0`, 'latin1')),
  );
  return chunk(
    'RIFF',
    Buffer.concat([
      Buffer.from('WAVE', 'latin1'),
      chunk('fmt ', format),
      chunk('LIST', Buffer.concat([Buffer.from('INFO', 'latin1'), ...info])),
      chunk('data', data),
    ]),
  );
};
