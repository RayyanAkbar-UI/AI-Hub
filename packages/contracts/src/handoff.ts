import { z } from 'zod';
import { UuidSchema } from './primitives.ts';

export const MAX_SELECTION_CHARS = 8_000;
export const MAX_TITLE_CHARS = 300;
const MAX_SOURCE_URL_CHARS = 2_000;

/**
 * The address of a page as it may be handed over: http or https, without name and password, query
 * and fragment, and always written in the same way. Null if there is none.
 */
export const sourceUrlOf = (address: string): string | null => {
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  url.username = '';
  url.password = '';
  url.search = '';
  url.hash = '';
  return url.href.length <= MAX_SOURCE_URL_CHARS ? url.href : null;
};

/** Signs that nobody sees, or that change the order of what is seen. Tag signs are among them. */
const HIDDEN = /[\p{Default_Ignorable_Code_Point}\p{Bidi_Control}\p{Cc}\p{Cs}\u{fff9}-\u{fffb}]/gu;
const KEPT = new Set(['\t', '\n', '\u{200c}', '\u{200d}', '\u{fe0e}', '\u{fe0f}']);
/** Chooses the form of an emoji. At most one, directly after the emoji or in a keycap. */
const STRAY_SELECTOR =
  /(?<!\p{Extended_Pictographic})\u{fe0e}|(?<!\p{Extended_Pictographic}|[0-9#*](?=\u{fe0f}\u{20e3}))\u{fe0f}/gu;
/** Joins two emoji, or shapes two letters of a writing that needs it, such as Persian or Hindi. */
const STRAY_JOINER = (() => {
  const letter = `[${[
    ...['Arabic', 'Syriac', 'Mongolian', 'Nko', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati'],
    ...['Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Khmer', 'Myanmar'],
  ]
    .map((script) => `\\p{Script=${script}}`)
    .join('')}]`;
  const emoji = '\\p{Extended_Pictographic}(?:\\u{fe0f}|\\p{Emoji_Modifier})?';
  const joins = `(?<=${letter})[\\u{200c}\\u{200d}](?=${letter})|(?<=${emoji})\\u{200d}(?=\\p{Extended_Pictographic})`;
  return new RegExp(`(?!${joins})[\\u{200c}\\u{200d}]`, 'gu');
})();

/**
 * Text as it may be handed over: whoever has seen it has seen all of it. Nothing hidden stays in
 * it, and line ends are always written in the same way. The same text never changes twice.
 * `removed` counts the hidden signs that were taken out.
 */
export const cleanSelection = (
  text: string,
): { readonly text: string; readonly removed: number } => {
  let removed = 0;
  const drop = (): string => {
    removed += 1;
    return '';
  };
  const clean = text
    .replace(/\r\n?|[\v\f\u{85}\u{2028}\u{2029}]/gu, '\n')
    .replace(HIDDEN, (sign) => (KEPT.has(sign) ? sign : drop()))
    .replace(STRAY_SELECTOR, drop)
    .replace(STRAY_JOINER, drop)
    .trim();
  return { text: clean, removed };
};

const isClean = (text: string): boolean => cleanSelection(text).text === text;
const CLEAN = { error: 'Only text that cleanSelection returns' };

/**
 * The page of AI Hub says on its `<html>` element whether it takes a selection now. The extension
 * sends nothing to a page that does not say `ready`.
 */
export const SELECTION_STATE_ATTRIBUTE = 'data-selection';
export type SelectionState = 'ready' | 'signed_out';

/**
 * Text that a person has selected on a page and sends to AI Hub with the browser extension. The
 * page of AI Hub gets it as a window message, treats it as text from outside, shows it, and puts
 * it into the question only when the person agrees. It never starts a task.
 */
export const SelectionHandoffSchema = z.strictObject({
  kind: z.literal('aihub.selection'),
  version: z.literal(1),
  /** New for every handoff, so that a repeated message is shown once. */
  id: UuidSchema,
  text: z.string().min(1).max(MAX_SELECTION_CHARS).refine(isClean, CLEAN),
  /** Only if the person has switched it on. The address comes without its query and fragment. */
  source: z
    .strictObject({
      title: z.string().max(MAX_TITLE_CHARS).refine(isClean, CLEAN),
      url: z.string().refine((url) => sourceUrlOf(url) === url, {
        error: 'Only an address that sourceUrlOf returns',
      }),
    })
    .nullable(),
});
export type SelectionHandoff = z.infer<typeof SelectionHandoffSchema>;

/** The answer of the page: it shows the text. It says nothing about what the person does with it. */
export const SelectionReceivedSchema = z.strictObject({
  kind: z.literal('aihub.selection_received'),
  version: z.literal(1),
  id: UuidSchema,
});
export type SelectionReceived = z.infer<typeof SelectionReceivedSchema>;
