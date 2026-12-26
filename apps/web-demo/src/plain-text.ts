/** Everything that no one sees, among it the characters that turn the direction of a text. */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

const codeOf = (character: string): string =>
  `[U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}]`;

/**
 * A text from a page, a form or a model. An invisible character is named, so that the text on the
 * screen is all of it and nothing in it can change how the rest is read. Lines stay lines.
 */
export const plainText = (text: string): string => {
  const shown = text
    .replaceAll('\r\n', '\n')
    .replaceAll(INVISIBLE, (character) => (character === '\n' ? '\n' : codeOf(character)));
  // Kept apart, so that it does not move the words around it.
  return RIGHT_TO_LEFT.test(shown) ? `\u2068${shown}\u2069` : shown;
};
