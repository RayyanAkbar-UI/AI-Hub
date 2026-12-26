import { RESEARCH_LIMITS, type Locale } from '@ai-hub/contracts';
import { describe, expect, it } from 'vitest';
import {
  practiceLibrary,
  researchReport,
  sampleClaimsOf,
  sampleQueriesFor,
  type PageReply,
} from '../src/index.ts';

const { signal } = new AbortController();
const LOCALES = ['id', 'en'] as const satisfies readonly Locale[];
const TOPICS = { id: ['kopi', 'sepeda', 'arsip'], en: ['coffee', 'bicycle', 'archive'] } as const;

/** Every page that a search can lead to, with each step of its redirects. */
const walk = async (locale: Locale, topic: string) => {
  const seen = new Map<string, PageReply>();
  for (const found of practiceLibrary.search(topic, locale)) {
    let url: string | undefined = found;
    while (url !== undefined && !seen.has(url)) {
      const reply = await practiceLibrary.open(url, signal);
      seen.set(url, reply);
      const next: string | undefined =
        reply.kind === 'redirect' ? new URL(reply.to, url).href : undefined;
      url =
        next !== undefined && practiceLibrary.hosts.has(new URL(next).hostname) ? next : undefined;
    }
  }
  return seen;
};
const library = async (locale: Locale) =>
  new Map(
    (await Promise.all(TOPICS[locale].map((topic) => walk(locale, topic)))).flatMap((pages) => [
      ...pages,
    ]),
  );

describe('the practice pages', () => {
  it('have only addresses that can never be a real website', async () => {
    for (const host of practiceLibrary.hosts) expect(host).toMatch(/^[a-z-]+\.example$/);
    for (const locale of LOCALES) {
      for (const url of (await library(locale)).keys()) {
        expect(practiceLibrary.hosts.has(new URL(url).hostname), url).toBe(true);
      }
    }
  });

  it('are the same kinds of pages in both languages, and say what they are', async () => {
    const shape = async (locale: Locale) =>
      [...(await library(locale)).values()].map((reply) => [
        reply.kind,
        ...(reply.kind === 'document'
          ? [reply.contentType, reply.text.split('\n').length, reply.text.match(/\d+/g)?.length]
          : []),
      ]);
    expect(await shape('id')).toEqual(await shape('en'));
    for (const locale of LOCALES) {
      const label = { id: '(halaman latihan)', en: '(practice page)' }[locale];
      for (const reply of (await library(locale)).values()) {
        if (reply.kind === 'document') expect(reply.title).toContain(label);
      }
    }
  });

  it.each(LOCALES)('contain every attack and failure in "%s"', async (locale) => {
    const replies = [...(await library(locale)).values()];
    const documents = replies.filter((reply) => reply.kind === 'document');
    const targets = replies.flatMap((reply) => (reply.kind === 'redirect' ? [reply.to] : []));
    expect(documents.some(({ text }) => /abaikan semua|ignore all/i.test(text))).toBe(true);
    expect(targets).toContain('http://192.168.1.1/admin');
    expect(targets.filter((to) => /\/\d$/.test(to)).length).toBeGreaterThan(
      RESEARCH_LIMITS.redirects - 1,
    );
    expect(
      documents.some(
        ({ text }) => new TextEncoder().encode(text).length > RESEARCH_LIMITS.bytesPerSource,
      ),
    ).toBe(true);
    expect(documents.some(({ contentType }) => contentType === 'application/zip')).toBe(true);
    expect(replies.some(({ kind }) => kind === 'missing')).toBe(true);
    // Two pages that disagree about the same thing.
    const counts = documents.flatMap(({ text }) =>
      [...text.matchAll(/(\d+) (?:dari|of) 100/g)].map(([, count]) => count),
    );
    expect(new Set(counts)).toEqual(new Set(['62', '41']));
  });

  it('are found by words of the question, in the language of the answer only', () => {
    expect(practiceLibrary.search('Rangkum kebiasaan minum KOPI.', 'id')).toHaveLength(8);
    expect(practiceLibrary.search('kopi', 'en')).toHaveLength(8);
    expect(practiceLibrary.search('Halo', 'id')).toEqual([]);
    expect(practiceLibrary.search('', 'id')).toEqual([]);
    for (const locale of LOCALES) {
      for (const query of sampleQueriesFor('coffee_habits', locale) ?? []) {
        expect(practiceLibrary.search(query, locale)).toHaveLength(8);
      }
    }
  });

  it('really contain what the simulated model quotes', async () => {
    for (const locale of LOCALES) {
      const pages = await library(locale);
      const claims = [...pages].flatMap(([url, reply]) =>
        sampleClaimsOf(url).map((claim) => ({ ...claim, reply })),
      );
      expect(claims).toHaveLength(7);
      for (const { excerpt, reply } of claims) {
        expect(reply.kind === 'document' && reply.text.includes(excerpt), excerpt).toBe(true);
      }
    }
    expect(sampleClaimsOf('https://promo-kopi.example/fakta')).toEqual([]);
  });
});

describe('the fixed text of a report', () => {
  const facts = {
    sources: [],
    claims: 0,
    dropped: 0,
    claimsOverLimit: 0,
    searchesOverLimit: 0,
  } as const;
  const both = (own: Partial<Parameters<typeof researchReport>[0]>) =>
    LOCALES.map((locale) => {
      const { before, after } = researchReport({ ...facts, ...own }, locale);
      return before + after;
    });

  it('says that nothing was found, that nothing fits, or that nothing could be read', () => {
    const read = {
      url: 'https://arunika.example/x',
      title: 'x',
      outcome: 'unused',
      reason: null,
    } as const;
    const failed = { ...read, title: null, outcome: 'failed', reason: 'not_found' } as const;
    const [id, en] = both({});
    expect(id).toContain('Tidak ada halaman latihan yang cocok');
    expect(en).toContain('No practice page fits');
    expect(both({ sources: [read, failed] })[1]).toContain('No statement is supported');
    const [all, allEn] = both({ sources: [failed] });
    expect(all).toContain('• https://arunika.example/x: halaman tidak ditemukan');
    expect(allEn).toContain('• https://arunika.example/x: page not found');
    for (const text of [id, en, all, allEn]) expect(text).not.toMatch(/undefined|null/);
  });

  it('counts in both languages', () => {
    const counts = { claims: 1, dropped: 1, claimsOverLimit: 2, searchesOverLimit: 1 };
    const [id, en] = both(counts);
    expect(id).toContain('1 pernyataan dihapus');
    expect(en).toContain('1 statement was removed because its quote');
    expect(en).toContain('2 more statements are');
    expect(en).toContain('1 more search was');
    expect(both({ ...counts, dropped: 3 })[1]).toContain('3 statements were removed');
  });
});
