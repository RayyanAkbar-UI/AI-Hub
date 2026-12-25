import { z } from 'zod';
import { UuidSchema } from './primitives.ts';

export const MAX_SELECTION_CHARS = 8_000;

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
      url: z
        .url({ protocol: /^https?$/ })
        .max(2_000)
        .refine((url) => !/[?#]/.test(url), { error: 'Without query and fragment' }),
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
