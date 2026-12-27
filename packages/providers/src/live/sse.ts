/** One event of a stream of server-sent events. Only its data counts, because it repeats the name. */
export type StreamData = Readonly<Record<string, unknown>>;

export class UnreadableStream extends Error {
  override readonly name = 'UnreadableStream';
}

export interface StreamLimits {
  readonly totalBytes: number;
  readonly eventBytes: number;
}

const LF = 10;
const CR = 13;

export const isObject = (value: unknown): value is StreamData =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parse = (data: string): StreamData => {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    throw new UnreadableStream('Not JSON');
  }
  if (!isObject(value)) throw new UnreadableStream('Not an object');
  return value;
};

/**
 * Reads the events, wherever the stream was cut: also inside a character or between CR and LF. An
 * event without the empty line after it never arrived as a whole, so it is left out.
 */
export async function* readEvents(
  pieces: AsyncIterable<Uint8Array>,
  limits: StreamLimits,
): AsyncGenerator<StreamData, void> {
  let line: number[] = [];
  let data: string[] = [];
  let total = 0;
  let size = 0;
  let isAfterCr = false;

  /** Takes a line and returns an event if the line has ended one. */
  const endLine = (): StreamData | null => {
    let text: string;
    try {
      // A byte order mark is only allowed at the start, and there it is ignored.
      text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(line));
    } catch {
      throw new UnreadableStream('Not UTF-8');
    }
    line = [];
    if (text === '') {
      const whole = data.join('\n');
      data = [];
      size = 0;
      return whole === '' ? null : parse(whole);
    }
    const [, field = '', value = ''] = /^([^:]*)(?::[ ]?(.*))?$/s.exec(text) ?? [];
    if (field === 'data') data.push(value);
    return null;
  };

  for await (const piece of pieces) {
    total += piece.length;
    if (total > limits.totalBytes) throw new UnreadableStream('Too long');
    for (const byte of piece) {
      const isSecondHalf = isAfterCr && byte === LF;
      isAfterCr = byte === CR;
      if (isSecondHalf) continue;
      if (byte !== LF && byte !== CR) {
        size += 1;
        if (size > limits.eventBytes) throw new UnreadableStream('An event is too long');
        line.push(byte);
        continue;
      }
      const event = endLine();
      if (event) yield event;
    }
  }
}
