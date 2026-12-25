import { glyphsOf, widthOf } from './fonts.ts';

/** More columns than this need smaller letters. */
export const MANY_COLUMNS = 6;

/** A word longer than this is broken instead of taking the room of the other columns. */
const LONGEST_WORD = 10;

/**
 * Shares the width of a table among its columns, all in units of the letter size: each column gets
 * room for its longest word as far as possible, and the rest goes to the columns with more text.
 */
export const shareWidth = (
  header: readonly string[],
  rows: readonly (readonly string[])[],
  available: number,
): number[] => {
  const measure = (text: string): number => widthOf(glyphsOf(text, 'bold'));
  const needs = header.map((title, column) => {
    let word = 0;
    let line = 0;
    for (const text of [title, ...rows.map((row) => row[column] ?? '')]) {
      const start = text.slice(0, 200);
      line = Math.max(line, measure(start));
      for (const part of start.split(/[\s-]+/)) word = Math.max(word, measure(part));
    }
    word = Math.min(word, LONGEST_WORD) + 1.5;
    return { word, more: Math.max(0, line + 1.5 - word) };
  });
  const words = needs.reduce((sum, { word }) => sum + word, 0);
  const more = needs.reduce((sum, need) => sum + need.more, 0);
  // With room to spare, every column gets the same proportion of it.
  const free = Math.min(more, Math.max(0, available - words));
  const parts = needs.map((need) => need.word + (more === 0 ? 0 : (free * need.more) / more));
  const sum = parts.reduce((total, part) => total + part, 0);
  return parts.map((part) => part / sum);
};
