import { RESEARCH_LIMITS, type Locale, type SourceCheck } from '@ai-hub/contracts';
import type { PageLibrary, PageReply } from '@ai-hub/fixtures';
import type { ReadSource } from '@ai-hub/providers';
import { allowedAddress } from './address.ts';

/** A page that was read. Its address is the one behind all redirects. */
export interface ReadPage extends ReadSource {
  readonly readAt: string;
}

type Reason = NonNullable<SourceCheck['reason']>;
type Read = { readonly page: ReadPage } | { readonly reason: Reason };

/** One source, as the search named it. */
export type SourceResult = Read & { readonly named: string };

export interface ReadSourcesOptions {
  readonly library: PageLibrary;
  readonly locale: Locale;
  readonly queries: readonly string[];
  readonly signal: AbortSignal;
  readonly now: () => Date;
  readonly wait: (milliseconds: number, signal: AbortSignal) => Promise<void>;
}

/** A search may name more than research looks at. What is behind these is not even listed. */
const RESULTS_PER_SEARCH = 10;
const MAX_URL_CHARS = 2_000;
const MAX_TITLE_CHARS = 500;
const TEXT_TYPES = new Set(['text/html', 'text/plain']);

const isText = (contentType: string): boolean =>
  TEXT_TYPES.has((contentType.split(';')[0] ?? '').trim().toLowerCase());

/** `blocked` if AI Hub did not open it, otherwise `failed`. */
export const outcomeOf = (reason: Reason): 'blocked' | 'failed' =>
  reason === 'address_not_allowed' || reason === 'limit_reached' ? 'blocked' : 'failed';

/** Different addresses, in the order of the searches. */
const namedSources = ({ library, locale, queries }: ReadSourcesOptions): readonly string[] => {
  const found = queries
    .slice(0, RESEARCH_LIMITS.searches)
    .flatMap((query) => library.search(query, locale).slice(0, RESULTS_PER_SEARCH));
  return [...new Set(found.map((url) => url.slice(0, MAX_URL_CHARS)))].filter((url) => url !== '');
};

/**
 * Opens what the searches found, one after the other, and nothing else: no page can add an address
 * except by a redirect, which is checked like the first one. Every limit is applied here, whatever
 * a model or a page says. If the signal is aborted, the list is not complete.
 */
export const readSources = async (
  options: ReadSourcesOptions,
): Promise<readonly SourceResult[]> => {
  const { library, signal, now, wait } = options;
  const done = new AbortController();
  /** Aborted when the time for all sources together is over, and after a stop. */
  const over = new AbortController();
  const ended = new Promise<undefined>((resolve) => {
    over.signal.addEventListener('abort', () => resolve(undefined), { once: true });
  });
  const isOver = (): boolean => over.signal.aborted;
  void wait(RESEARCH_LIMITS.seconds * 1_000, AbortSignal.any([signal, done.signal])).then(() =>
    over.abort(),
  );

  const open = async (url: string): Promise<PageReply | undefined> => {
    try {
      return await Promise.race([library.open(url, over.signal), ended]);
    } catch {
      return { kind: 'missing' };
    }
  };

  const read = async (named: string): Promise<Read> => {
    let url = allowedAddress(named, library.hosts);
    for (let redirects = 0; ; redirects += 1) {
      if (url === undefined) return { reason: 'address_not_allowed' };
      const reply = await open(url);
      if (!reply || isOver()) return { reason: 'timeout' };
      if (reply.kind === 'missing') return { reason: 'not_found' };
      if (reply.kind === 'document') {
        const { contentType, title, text } = reply;
        if (!isText(contentType)) return { reason: 'wrong_type' };
        // Counted in characters first, because counting the bytes of a huge text takes long.
        const limit = RESEARCH_LIMITS.bytesPerSource;
        if (text.length > limit || new TextEncoder().encode(text).length > limit) {
          return { reason: 'too_large' };
        }
        const name = title.trim().slice(0, MAX_TITLE_CHARS) || new URL(url).hostname;
        return { page: { role: 'data', url, title: name, text, readAt: now().toISOString() } };
      }
      if (redirects === RESEARCH_LIMITS.redirects) return { reason: 'too_many_redirects' };
      url = allowedAddress(reply.to, library.hosts, url);
    }
  };

  const results: SourceResult[] = [];
  try {
    for (const [index, named] of namedSources(options).entries()) {
      if (signal.aborted) break;
      const isLimited = index >= RESEARCH_LIMITS.sources || isOver();
      results.push({ named, ...(isLimited ? { reason: 'limit_reached' } : await read(named)) });
    }
  } finally {
    done.abort();
  }
  return results;
};
