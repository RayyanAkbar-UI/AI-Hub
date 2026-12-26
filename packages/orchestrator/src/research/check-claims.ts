import { RESEARCH_LIMITS, type Citation, type Uuid } from '@ai-hub/contracts';
import type { ProposedClaim } from './proposal.ts';
import type { ReadPage } from './read-sources.ts';

/** A shorter passage, such as one word, would be in almost every text and support nothing. */
export const MIN_EXCERPT_CHARS = 20;
/** As in `CitationSchema`. */
const MAX_EXCERPT_CHARS = 1_000;
const MAX_CLAIM_CHARS = 2_000;

export interface CheckedClaims {
  readonly citations: readonly Citation[];
  /** Without a passage that was read, or not a claim at all. */
  readonly dropped: number;
  readonly overLimit: number;
}

const sha256 = async (text: string): Promise<string> => {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};

/** Follows from the answer and the place in it, so that two tabs with the same task agree. */
const citationId = async (answerId: Uuid, index: number): Promise<Uuid> => {
  const hex = await sha256(`citation ${answerId} ${index}`);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(12, 15)}-8${hex.slice(15, 18)}-${hex.slice(18, 30)}`;
};

const isSupported = ({ claim, excerpt }: ProposedClaim, { text }: ReadPage): boolean =>
  claim.trim() !== '' &&
  claim.length <= MAX_CLAIM_CHARS &&
  excerpt.trim().length >= MIN_EXCERPT_CHARS &&
  excerpt.length <= MAX_EXCERPT_CHARS &&
  // Half of a character pair is in the text, but has no bytes of its own to hash.
  excerpt.isWellFormed() &&
  claim.isWellFormed() &&
  text.includes(excerpt);

/**
 * Keeps only claims whose passage is in the text of the page that they name, character by
 * character. The address, the title and the hash come from what was read and never from the model.
 */
export const checkClaims = async (
  proposed: readonly (ProposedClaim | null)[],
  pages: readonly ReadPage[],
  answerId: Uuid,
): Promise<CheckedClaims> => {
  const supported = proposed.flatMap((entry) => {
    const page = entry && pages.find(({ url }) => url === entry.url);
    return entry && page && isSupported(entry, page) ? [{ ...entry, page }] : [];
  });
  const citations = await Promise.all(
    supported
      .slice(0, RESEARCH_LIMITS.claims)
      .map(async ({ claim, excerpt, page }, index): Promise<Citation> => ({
        id: await citationId(answerId, index),
        sourceUrl: page.url,
        title: page.title,
        retrievedAt: page.readAt,
        excerptSha256: await sha256(excerpt),
        linkedClaim: claim,
        excerpt,
        // The pages are prepared. Research on real ones is not possible.
        sourceMode: 'mock',
      })),
  );
  return {
    citations,
    dropped: proposed.length - supported.length,
    overLimit: supported.length - citations.length,
  };
};
