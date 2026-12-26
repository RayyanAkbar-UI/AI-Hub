import type { Locale, SourceCheck } from '@ai-hub/contracts';
import { SCRIPT_LABEL, type Localized } from './script.ts';

/** What became of the claims of a model. */
export interface ClaimCounts {
  readonly claims: number;
  /** Claims without a passage that was read. */
  readonly dropped: number;
  /** Valid claims above the limit. */
  readonly claimsOverLimit: number;
}

/** What the engine counted. Nothing of it comes from the text of a model. */
export interface ReportFacts extends ClaimCounts {
  readonly sources: readonly SourceCheck[];
  readonly searchesOverLimit: number;
}

type Reason = NonNullable<SourceCheck['reason']>;

const REASONS: Readonly<Record<Reason, Localized<string>>> = {
  address_not_allowed: {
    id: 'alamatnya tidak boleh dibuka',
    en: 'its address may not be opened',
  },
  too_many_redirects: { id: 'terlalu banyak pengalihan', en: 'too many redirects' },
  not_found: { id: 'halaman tidak ditemukan', en: 'page not found' },
  too_large: { id: 'halaman terlalu besar', en: 'page too large' },
  wrong_type: { id: 'bukan halaman teks', en: 'not a text page' },
  timeout: { id: 'waktu habis', en: 'out of time' },
  limit_reached: { id: 'batas riset tercapai', en: 'research limit reached' },
};

interface Texts {
  readonly intro: string;
  readonly found: string;
  readonly nothingFound: string;
  readonly nothingRead: string;
  readonly nothingFits: string;
  readonly dropped: (count: number) => string;
  readonly claimsOverLimit: (count: number) => string;
  readonly searchesOverLimit: (count: number) => string;
  readonly caution: string;
}

const TEXTS: Localized<Texts> = {
  id: {
    intro:
      'Laporan ini hanya memakai halaman latihan yang disiapkan di dalam AI Hub. Semua nama dan angkanya fiktif, dan tidak ada situs web yang dibuka.',
    found: 'Yang tertulis di sumber:',
    nothingFound:
      'Tidak ada halaman latihan yang cocok dengan permintaan Anda, jadi laporan ini tidak menyatakan apa pun. Halaman latihan membahas kopi dan jalur sepeda di kota fiktif Arunika.',
    nothingRead:
      'Tidak ada sumber yang dapat dibaca, jadi laporan ini tidak menyatakan apa pun. Alasannya:',
    nothingFits:
      'Tidak ada pernyataan yang didukung oleh sumber yang dibaca, jadi laporan ini tidak menyatakan apa pun.',
    dropped: (count) =>
      `${count} pernyataan dihapus karena kutipannya tidak ada dalam sumber yang dibaca.`,
    claimsOverLimit: (count) =>
      `${count} pernyataan lain tidak ditampilkan karena batas jumlah pernyataan tercapai.`,
    searchesOverLimit: (count) =>
      `${count} pencarian lain tidak dilakukan karena batas jumlah pencarian tercapai.`,
    caution:
      'Setiap kutipan benar-benar ada dalam sumbernya. Itu tidak membuktikan bahwa sumbernya benar, dan sumber dapat saling bertentangan.',
  },
  en: {
    intro:
      'This report uses only practice pages that are prepared inside AI Hub. All of their names and numbers are invented, and no website was opened.',
    found: 'Written in the sources:',
    nothingFound:
      'No practice page fits your request, so this report claims nothing. The practice pages are about coffee and bicycle lanes in the fictional city of Arunika.',
    nothingRead: 'No source could be read, so this report claims nothing. The reasons:',
    nothingFits:
      'No statement is supported by the sources that were read, so this report claims nothing.',
    dropped: (count) =>
      count === 1
        ? '1 statement was removed because its quote is not in a source that was read.'
        : `${count} statements were removed because their quotes are not in a source that was read.`,
    claimsOverLimit: (count) =>
      count === 1
        ? '1 more statement is not shown because the limit for statements was reached.'
        : `${count} more statements are not shown because the limit for statements was reached.`,
    searchesOverLimit: (count) =>
      count === 1
        ? '1 more search was not made because the limit for searches was reached.'
        : `${count} more searches were not made because the limit for searches was reached.`,
    caution:
      'Every quote really is in its source. That does not prove that the source is right, and sources can contradict each other.',
  },
};

/** What there is to say after the claims. */
export const claimNotes = (
  {
    claims,
    dropped,
    claimsOverLimit,
    searchesOverLimit = 0,
  }: ClaimCounts & Partial<Pick<ReportFacts, 'searchesOverLimit'>>,
  locale: Locale,
): string => {
  const texts = TEXTS[locale];
  return [
    dropped > 0 && texts.dropped(dropped),
    claimsOverLimit > 0 && texts.claimsOverLimit(claimsOverLimit),
    searchesOverLimit > 0 && texts.searchesOverLimit(searchesOverLimit),
    claims > 0 && texts.caution,
  ]
    .filter((note) => note !== false)
    .map((note) => `\n\n${note}`)
    .join('');
};

/** The text before and after the claims. */
export const researchReport = (
  facts: ReportFacts,
  locale: Locale,
): { readonly before: string; readonly after: string } => {
  const { sources, claims } = facts;
  const texts = TEXTS[locale];
  const isRead = ({ outcome }: SourceCheck): boolean => outcome === 'used' || outcome === 'unused';
  const result = (): string => {
    if (claims > 0) return texts.found;
    if (sources.length === 0) return texts.nothingFound;
    if (sources.some(isRead)) return texts.nothingFits;
    const reasons = sources.map(({ url, reason }) =>
      reason ? `\n• ${url}: ${REASONS[reason][locale]}` : '',
    );
    return texts.nothingRead + reasons.join('');
  };
  return {
    before: `${SCRIPT_LABEL[locale]}${texts.intro}\n\n${result()}`,
    after: claimNotes(facts, locale),
  };
};
