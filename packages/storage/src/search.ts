import { MAX_CONTEXT_CHARS, MAX_CONTEXT_ITEMS, type Uuid } from '@ai-hub/contracts';

/**
 * Finds the parts of notes and files that share words with a question. It knows no meanings, uses
 * no model and gives the same result for the same data (ADR-017).
 */

export interface Source {
  readonly source: 'note' | 'file' | 'instruction';
  readonly id: Uuid;
  readonly text: string;
  readonly changedAt: Date;
}

/**
 * Text of the person for a model. A note or file is data and never an instruction, whatever it says.
 * Only what the person has written and chosen as an instruction says how to answer.
 */
export interface ContextPiece {
  readonly role: 'data' | 'instruction';
  readonly source: Source['source'];
  readonly sourceId: Uuid;
  readonly text: string;
  readonly isPartial: boolean;
}

/** Most characters that a search takes from one source, so that others have room as well. */
const MAX_FOUND_CHARS = 3_000;
/** How far an excerpt may begin before its first word, to start with a whole line. */
const MAX_LEAD = 200;
const MAX_TERMS = 64;

/** Words that are in nearly every text and say nothing about its subject. */
const COMMON = new Set(
  `ada adalah agar akan aku anda apa apakah atau bagaimana bagi bahwa banyak beberapa berapa bisa
  buat buatkan dalam dan dapat dari dengan di dia harus ini itu jadi jika juga kalau kami kamu kapan
  karena ke kepada kita lagi lebih mana mengapa mereka oleh pada para saja sampai sangat saya sebagai
  sebuah secara sedang semua seperti serta siapa sudah supaya telah tentang tetapi tidak tolong untuk
  yaitu yang
  about all also an and any are as at be been but by can could did do does for from give had has have
  he her his how if in into is it its just make me more my no not of on or our please she should so
  some than that the their them then there these they this to us was we were what when where which
  who why will with would you your`.split(/\s+/),
);

const WORD = /[\p{L}\p{N}]+/gu;
const normalize = (word: string): string => word.normalize('NFKC').toLowerCase();

export const termsOf = (question: string): ReadonlySet<string> => {
  const terms = new Set<string>();
  for (const [word] of question.matchAll(WORD)) {
    const term = normalize(word);
    if (term.length > 1 && !COMMON.has(term)) terms.add(term);
    if (terms.size === MAX_TERMS) break;
  }
  return terms;
};

/** Never cuts a character that consists of two parts in the middle. */
const cut = (text: string, from: number, length: number): string => {
  const isSecondHalf = (index: number): boolean => /^[\uDC00-\uDFFF]/.test(text.charAt(index));
  const start = isSecondHalf(from) ? from + 1 : from;
  const end = Math.min(text.length, from + length);
  return text.slice(start, end < text.length && isSecondHalf(end) ? end - 1 : end);
};

interface Excerpt {
  readonly text: string;
  readonly isPartial: boolean;
  /** Different words of the question, and all their occurrences, in the best part of the text. */
  readonly terms: number;
  readonly hits: number;
}

/** The part of the text with the most different words of the question. Without any, its beginning. */
export const excerptOf = (whole: string, terms: ReadonlySet<string>, maxChars: number): Excerpt => {
  const text = whole.trim();
  const found: { readonly term: string; readonly start: number; readonly end: number }[] = [];
  if (terms.size > 0) {
    for (const match of text.matchAll(WORD)) {
      const term = normalize(match[0]);
      if (terms.has(term)) {
        found.push({ term, start: match.index, end: match.index + match[0].length });
      }
    }
  }
  const isPartial = text.length > maxChars;
  const reach = isPartial ? Math.max(maxChars - MAX_LEAD, Math.ceil(maxChars / 2)) : maxChars;
  const inside = new Map<string, number>();
  let best = { start: 0, terms: 0, hits: 0 };
  let first = 0;
  for (const [last, { term, end }] of found.entries()) {
    inside.set(term, (inside.get(term) ?? 0) + 1);
    for (let oldest = found[first]; oldest && first < last; oldest = found[first]) {
      if (end - oldest.start <= reach) break;
      const left = (inside.get(oldest.term) ?? 0) - 1;
      if (left > 0) inside.set(oldest.term, left);
      else inside.delete(oldest.term);
      first += 1;
    }
    const hits = last - first + 1;
    if (inside.size > best.terms || (inside.size === best.terms && hits > best.hits)) {
      best = { start: found[first]?.start ?? 0, terms: inside.size, hits };
    }
  }
  const { terms: count, hits } = best;
  if (!isPartial) return { text, isPartial, terms: count, hits };
  const lead = Math.min(MAX_LEAD, maxChars - reach);
  const line = text.lastIndexOf('\n', best.start - 1) + 1;
  const wanted = best.start === 0 ? 0 : best.start - line <= lead ? line : best.start;
  // Near the end of the text, begin earlier rather than give less than is allowed.
  const start = Math.min(wanted, text.length - maxChars);
  return { text: cut(text, start, maxChars), isPartial, terms: count, hits };
};

const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The `instruction` is always given as a whole, before everything else. Its longest text leaves room.
 * `attached` come first after it, in the order of the person, and share the room evenly. Then come the
 * best matches of `others`, which are read one after the other, so that one is in memory at a time.
 */
export const selectPieces = async (
  question: string,
  attached: readonly Source[],
  others: AsyncIterable<Source>,
  instruction?: Source,
): Promise<ContextPiece[]> => {
  const terms = termsOf(question);
  const pieces: ContextPiece[] = [];
  let room = MAX_CONTEXT_CHARS;
  const add = ({ source, id }: Omit<Source, 'text'>, text: string, isPartial: boolean): void => {
    if (text.length === 0) return;
    const role = source === 'instruction' ? 'instruction' : 'data';
    pieces.push({ role, source, sourceId: id, text, isPartial });
    room -= text.length;
  };

  if (instruction) add(instruction, instruction.text, false);
  const first = attached.slice(0, MAX_CONTEXT_ITEMS - pieces.length);
  for (const [index, item] of first.entries()) {
    const { text, isPartial } = excerptOf(
      item.text,
      terms,
      Math.floor(room / (first.length - index)),
    );
    add(item, text, isPartial);
  }

  if (terms.size === 0 || room === 0 || pieces.length === MAX_CONTEXT_ITEMS) return pieces;
  const found: { readonly item: Omit<Source, 'text'>; readonly excerpt: Excerpt }[] = [];
  for await (const { text, ...item } of others) {
    const excerpt = excerptOf(text, terms, MAX_FOUND_CHARS);
    if (excerpt.terms > 0) found.push({ item, excerpt });
  }
  found.sort(
    (a, b) =>
      b.excerpt.terms - a.excerpt.terms ||
      b.excerpt.hits - a.excerpt.hits ||
      b.item.changedAt.getTime() - a.item.changedAt.getTime() ||
      order(a.item.id, b.item.id),
  );
  for (const { item, excerpt } of found) {
    if (room === 0 || pieces.length === MAX_CONTEXT_ITEMS) break;
    const part = excerptOf(excerpt.text, terms, room);
    add(item, part.text, excerpt.isPartial || part.isPartial);
  }
  return pieces;
};
