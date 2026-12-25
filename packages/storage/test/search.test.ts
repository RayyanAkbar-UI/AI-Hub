import { MAX_CONTEXT_CHARS, MAX_CONTEXT_ITEMS } from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import { excerptOf, selectPieces, termsOf, type Source } from '../src/search.ts';

const source = (id: string, text: string, day = 1, kind: Source['source'] = 'note'): Source => ({
  source: kind,
  id,
  text,
  changedAt: new Date(Date.UTC(2026, 0, day)),
});
const search = async (question: string, attached: Source[], others: Source[]) =>
  selectPieces(
    question,
    attached,
    (async function* () {
      yield* others;
    })(),
  );
const ids = (pieces: readonly { readonly sourceId: string }[]) =>
  pieces.map(({ sourceId }) => sourceId);
const isWellFormed = (text: string) => text.isWellFormed();

describe('the words of a question', () => {
  it('leave out common words of both languages and single letters', () => {
    expect([
      ...termsOf('Apa harga Kopi untuk toko yang di Bandung? What is the PRICE x 25'),
    ]).toEqual(['harga', 'kopi', 'toko', 'bandung', 'price', '25']);
    expect(termsOf('apa itu? what is this?').size).toBe(0);
  });

  it('are limited in number', () => {
    const many = Array.from({ length: 500 }, (_, index) => `kata${index}`).join(' ');
    expect(termsOf(many).size).toBe(64);
  });
});

describe('an excerpt', () => {
  it('is the whole text if it fits', () => {
    expect(excerptOf('  Harga kopi naik.\n', termsOf('harga'), 100)).toEqual({
      text: 'Harga kopi naik.',
      isPartial: false,
      terms: 1,
      hits: 1,
    });
  });

  it('is the part with the most different words, from the start of its line', () => {
    const filler = 'lorem ipsum dolor\n'.repeat(500);
    const text = `harga harga harga\n${filler}Catatan: harga kopi di Bandung\n${filler}`;
    const excerpt = excerptOf(text, termsOf('harga kopi bandung'), 1_000);
    expect(excerpt).toMatchObject({ isPartial: true, terms: 3 });
    expect(excerpt.text.startsWith('Catatan: harga kopi')).toBe(true);
    expect(excerpt.text.length).toBeLessThanOrEqual(1_000);
  });

  it('is the beginning if no word fits, and reaches to the end if the words are there', () => {
    const text = `awal ${'x '.repeat(5_000)}akhir`;
    expect(excerptOf(text, termsOf('kopi'), 100).text.startsWith('awal')).toBe(true);
    expect(excerptOf(text, termsOf('akhir'), 100).text.endsWith('akhir')).toBe(true);
  });

  it.each([1, 2, 3, 7, 50, 51])('never cuts a character in two at %i', (length) => {
    const text = `${'😀'.repeat(300)} kopi ${'😀'.repeat(300)}`;
    for (const question of ['kopi', 'teh']) {
      const { text: part } = excerptOf(text, termsOf(question), length);
      expect(isWellFormed(part)).toBe(true);
      expect(part.length).toBeLessThanOrEqual(length);
    }
  });
});

describe('the selection', () => {
  it('orders by different words, then by all words, then by time, then by ID', async () => {
    const others = [
      source('b', 'kopi', 1),
      source('a', 'kopi', 1),
      source('c', 'kopi', 2),
      source('d', 'kopi kopi', 1),
      source('e', 'harga kopi', 1),
      source('f', 'teh manis', 9),
    ];
    const pieces = await search('harga kopi', [], others);
    expect(ids(pieces)).toEqual(['e', 'd', 'c', 'a', 'b']);
    expect(ids(await search('harga kopi', [], others.reverse()))).toEqual(ids(pieces));
    expect(pieces[0]).toHaveProperty('role', 'data');
  });

  it('finds nothing without a word that fits, or with common words only', async () => {
    expect(await search('cuaca besok', [], [source('a', 'harga kopi')])).toEqual([]);
    expect(await search('apa itu', [], [source('a', 'apa itu')])).toEqual([]);
  });

  it('never goes above either limit', async () => {
    const long = 'kopi '.repeat(2_000);
    const many = Array.from({ length: 30 }, (_, index) => source(`${index}`, long));
    for (const [attached, others] of [
      [[], many],
      [many, []],
      [many.slice(0, 3), many.slice(3)],
      [[], Array.from({ length: 30 }, (_, index) => source(`${index}`, 'kopi'))],
    ] as const) {
      const pieces = await search('kopi', [...attached], [...others]);
      const chars = pieces.reduce((sum, { text }) => sum + text.length, 0);
      expect(pieces.length).toBeLessThanOrEqual(MAX_CONTEXT_ITEMS);
      expect(chars).toBeLessThanOrEqual(MAX_CONTEXT_CHARS);
      expect(new Set(ids(pieces)).size).toBe(pieces.length);
      expect(pieces.every(({ text }) => text.length > 0)).toBe(true);
    }
  });

  it('takes attached files first, in order, and shares the room', async () => {
    const attached = [
      source('long', 'x'.repeat(50_000), 1, 'file'),
      source('short', 'pendek', 1, 'file'),
      source('other', 'y'.repeat(50_000), 1, 'file'),
    ];
    const pieces = await search('kopi', attached, [source('note', 'kopi')]);
    expect(
      pieces.map(({ sourceId, text, isPartial }) => [sourceId, text.length, isPartial]),
    ).toEqual([
      ['long', 4_000, true],
      ['short', 6, false],
      ['other', 7_994, true],
    ]);
    const small = await search('kopi', attached.slice(1, 2), [source('note', 'kopi')]);
    expect(ids(small)).toEqual(['short', 'note']);
  });
});
