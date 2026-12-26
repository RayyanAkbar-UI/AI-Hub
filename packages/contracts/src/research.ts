import { z } from 'zod';

/** Limits of one research task. The engine enforces them, whatever a model asks for. */
export const RESEARCH_LIMITS = {
  searches: 3,
  sources: 8,
  redirects: 3,
  bytesPerSource: 262_144,
  seconds: 60,
  claims: 12,
} as const;

/**
 * What became of one source, also if nothing of it is in the answer.
 * `used`: a claim quotes it. `unused`: read, but nothing in it fits. `blocked`: AI Hub may not open
 * it, and did not. `failed`: it could not be read.
 */
export const SourceCheckSchema = z
  .strictObject({
    /** As the search or the page named it. It is shown as text and never opened from here. */
    url: z.string().min(1).max(2_000),
    /** Null if nothing was read. */
    title: z.string().min(1).max(500).nullable(),
    outcome: z.enum(['used', 'unused', 'blocked', 'failed']),
    reason: z
      .enum([
        'address_not_allowed',
        'too_many_redirects',
        'not_found',
        'too_large',
        'wrong_type',
        'timeout',
        'limit_reached',
      ])
      .nullable(),
  })
  .refine(({ outcome, reason }) => (outcome === 'blocked' || outcome === 'failed') === !!reason, {
    error: 'Exactly a source that was not read has a reason',
    path: ['reason'],
  });
export type SourceCheck = z.infer<typeof SourceCheckSchema>;
