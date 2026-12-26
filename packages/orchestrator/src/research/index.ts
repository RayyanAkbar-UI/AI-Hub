import { RESEARCH_LIMITS, type Citation, type SourceCheck, type Uuid } from '@ai-hub/contracts';
import { researchReport } from '@ai-hub/fixtures';
import type { ReadSource } from '@ai-hub/providers';
import { checkClaims } from './check-claims.ts';
import { readClaims, readQueries } from './proposal.ts';
import {
  outcomeOf,
  readSources,
  type ReadSourcesOptions,
  type SourceResult,
} from './read-sources.ts';

export interface ResearchReport {
  /** The sources that were read, now that it is known whether a claim quotes them. */
  readonly sources: readonly SourceCheck[];
  readonly before: string;
  readonly citations: readonly Citation[];
  readonly after: string;
}

/** The work of one research task. It opens only pages of its library, which is in memory. */
export interface ResearchWork {
  /** Takes the searches that a model proposes. False if nobody can read the proposal. */
  readonly plan: (proposal: string) => boolean;
  /** Reads the sources. Returns those that could not be read, with the reason. */
  readonly read: () => Promise<readonly SourceCheck[]>;
  /** For the model, each page once. */
  readonly sources: () => readonly ReadSource[];
  /** The sources that were read, if there is no report. */
  readonly unused: () => readonly SourceCheck[];
  /** Checks what the model claims. Undefined if nobody can read the proposal. */
  readonly report: (proposal: string, answerId: Uuid) => Promise<ResearchReport | undefined>;
}

const checkOf = (
  result: SourceResult,
  isUsed: (url: string) => boolean = () => false,
): SourceCheck => {
  const { named: url } = result;
  if ('reason' in result) {
    const { reason } = result;
    return { url, title: null, outcome: outcomeOf(reason), reason };
  }
  const { page } = result;
  return { url, title: page.title, outcome: isUsed(page.url) ? 'used' : 'unused', reason: null };
};

export const createResearch = (options: Omit<ReadSourcesOptions, 'queries'>): ResearchWork => {
  let queries: readonly string[] = [];
  let results: readonly SourceResult[] = [];
  const read = () => results.filter((result) => 'page' in result);
  /** Two addresses can lead to the same page. */
  const pages = () => [...new Map(read().map(({ page }) => [page.url, page])).values()];

  return {
    plan: (proposal) => {
      const proposed = readQueries(proposal);
      queries = proposed ?? [];
      return proposed !== undefined;
    },
    read: async () => {
      results = await readSources({ ...options, queries });
      return results.flatMap((result) => ('reason' in result ? [checkOf(result)] : []));
    },
    sources: () => pages().map(({ role, url, title, text }) => ({ role, url, title, text })),
    unused: () => read().map((result) => checkOf(result)),
    report: async (proposal, answerId) => {
      const proposed = readClaims(proposal);
      if (!proposed) return undefined;
      const checked = await checkClaims(proposed, pages(), answerId);
      const { citations, dropped, overLimit } = checked;
      const isUsed = (url: string): boolean => citations.some(({ sourceUrl }) => sourceUrl === url);
      const facts = {
        sources: results.map((result) => checkOf(result, isUsed)),
        claims: citations.length,
        dropped,
        claimsOverLimit: overLimit,
        searchesOverLimit: Math.max(0, queries.length - RESEARCH_LIMITS.searches),
      };
      return {
        sources: read().map((result) => checkOf(result, isUsed)),
        citations,
        ...researchReport(facts, options.locale),
      };
    },
  };
};
