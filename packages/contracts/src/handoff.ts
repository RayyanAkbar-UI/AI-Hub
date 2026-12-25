import { z } from 'zod';
import { UuidSchema } from './primitives.ts';

export const MAX_SELECTION_CHARS = 8_000;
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
  text: z.string().trim().min(1).max(MAX_SELECTION_CHARS),
  /** Only if the person has switched it on. The address comes without its query and fragment. */
  source: z
    .strictObject({
      title: z.string().max(300),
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
