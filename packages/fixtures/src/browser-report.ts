import type { BrowserStepResult, Locale } from '@ai-hub/contracts';
import { claimNotes, type ClaimCounts } from './research-report.ts';
import { SCRIPT_LABEL, type Localized } from './script.ts';

type Reason = NonNullable<BrowserStepResult['reason']>;
type Undone = 'denied' | 'skipped';

const REASONS: Localized<Readonly<Record<Reason | Undone, string>>> = {
  id: {
    address_not_allowed: 'alamatnya tidak boleh dibuka',
    sensitive_action:
      'AI Hub tidak masuk ke akun, tidak mengisi kata sandi, dan tidak membayar, membeli, mentransfer, mengunggah, atau menghapus',
    not_found: 'tidak ditemukan tepat satu di halaman',
    timeout: 'waktu habis',
    page_error: 'halaman tidak dapat dipakai atau sudah berubah',
    denied: 'tidak dilakukan, karena Anda tidak menyetujuinya',
    skipped: 'tidak dilakukan, karena rencana berakhir sebelumnya',
  },
  en: {
    address_not_allowed: 'its address may not be opened',
    sensitive_action:
      'AI Hub does not sign in, fill in passwords, pay, buy, transfer, upload or delete',
    not_found: 'there is not exactly one on the page',
    timeout: 'out of time',
    page_error: 'the page cannot be used or has changed',
    denied: 'not done, because you did not approve it',
    skipped: 'not done, because the plan ended before it',
  },
};

/** The answer can be late although the form arrived. Without a yes, nothing was sent. */
const NO_ANSWER: Localized<string> = {
  id: 'waktu habis; jika Anda sudah menyetujuinya, formulirnya mungkin tetap terkirim',
  en: 'out of time; if you had approved it, the form may have been sent all the same',
};

const LABELS: Localized<{
  readonly intro: string;
  readonly steps: string;
  readonly found: string;
  readonly blocked: (reason: string) => string;
  readonly failed: (reason: string) => string;
}> = {
  id: {
    intro:
      'Tugas ini memakai peramban terpisah yang hanya membuka situs latihan di dalam AI Hub. Semua isinya fiktif, dan tidak ada situs web sungguhan yang dibuka. Langkahnya disiapkan sebelumnya dan tidak mengikuti permintaan Anda.',
    steps: 'Langkah-langkahnya:',
    found: 'Yang tertulis di halaman:',
    blocked: (reason) => `ditolak: ${reason}`,
    failed: (reason) => `gagal: ${reason}`,
  },
  en: {
    intro:
      'This task used a separate browser that only opens a practice site inside AI Hub. Everything on it is invented, and no real website was opened. The steps were prepared in advance and do not follow your request.',
    steps: 'The steps:',
    found: 'Written on the pages:',
    blocked: (reason) => `refused: ${reason}`,
    failed: (reason) => `failed: ${reason}`,
  },
};

const nameOf = ({ action }: BrowserStepResult, locale: Locale): string => {
  const isIndonesian = locale === 'id';
  switch (action.type) {
    case 'open':
      return `${isIndonesian ? 'Membuka' : 'Open'} ${action.url}`;
    case 'read':
      return isIndonesian ? 'Membaca halaman' : 'Read the page';
    case 'follow_link':
      return `${isIndonesian ? 'Mengikuti tautan' : 'Follow the link'} “${action.target}”`;
    case 'fill':
      return `${isIndonesian ? 'Mengisi' : 'Fill in'} “${action.target}”`;
    case 'screenshot':
      return isIndonesian ? 'Mengambil tangkapan layar' : 'Take a screenshot';
    case 'submit':
      return `${isIndonesian ? 'Mengirim formulir dengan tombol' : 'Send the form with the button'} “${action.target}”`;
  }
};

const lineOf = (step: BrowserStepResult, index: number, locale: Locale): string => {
  const { outcome, reason } = step;
  const texts = LABELS[locale];
  const ending = (): string => {
    if (outcome === 'done') return '';
    if (outcome === 'denied' || outcome === 'skipped') return `: ${REASONS[locale][outcome]}`;
    const isLate = step.action.type === 'submit' && reason === 'timeout';
    const why = isLate ? NO_ANSWER[locale] : REASONS[locale][reason ?? 'page_error'];
    return `: ${outcome === 'blocked' ? texts.blocked(why) : texts.failed(why)}`;
  };
  return `\n${index + 1}. ${nameOf(step, locale)}${ending()}`;
};

/** The text before and after the claims. What a page says is only in the claims. */
export const browserReport = (
  steps: readonly BrowserStepResult[],
  counts: ClaimCounts,
  locale: Locale,
): { readonly before: string; readonly after: string } => {
  const texts = LABELS[locale];
  const lines = steps.map((step, index) => lineOf(step, index, locale)).join('');
  return {
    before: `${SCRIPT_LABEL[locale]}${texts.intro}\n\n${texts.steps}${lines}${counts.claims > 0 ? `\n\n${texts.found}` : ''}`,
    after: claimNotes(counts, locale),
  };
};

/** What the person is asked to approve. `button` is a text of the page, and is marked as such. */
export const submitAction = (button: string, locale: Locale): string =>
  ({
    id: `Mengirim formulir di situs latihan dengan tombol “${button}”`,
    en: `Send the form on the practice site with the button “${button}”`,
  })[locale];

/** The name of a value in the approval. The page chooses the label, so the real name is added. */
export const fieldLabel = (
  { label, name, isHidden }: { label: string; name: string; isHidden: boolean },
  locale: Locale,
): string => {
  const hidden = { id: 'tidak terlihat di halaman', en: 'not visible on the page' }[locale];
  const shown = label === '' || label === name ? name : `${label} [${name}]`;
  return isHidden ? `${shown} (${hidden})` : shown;
};

export const screenshotName = (count: number, locale: Locale): string =>
  `${{ id: 'tangkapan-layar', en: 'screenshot' }[locale]}-${count}.png`;
