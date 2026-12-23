export const DEFAULT_SEED = 1;

/** mulberry32. The text is part of the seed, so equal texts are always cut the same way. */
const createRandom = (seed: number, text: string): (() => number) => {
  let state = seed | 0;
  for (const character of text)
    state = (Math.imul(state, 31) + (character.codePointAt(0) ?? 0)) | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
};

/** Cuts text after spaces, into pieces of about 24 to 48 characters. Joined, they are the text. */
export const chunkText = (text: string, seed = DEFAULT_SEED): readonly string[] => {
  const random = createRandom(seed, text);
  const chunks: string[] = [];
  let chunk = '';
  let size = 24 + random() * 24;
  for (const word of text.match(/\S*\s*/g) ?? []) {
    chunk += word;
    if (chunk.length < size) continue;
    chunks.push(chunk);
    chunk = '';
    size = 24 + random() * 24;
  }
  if (chunk !== '') chunks.push(chunk);
  return chunks;
};
