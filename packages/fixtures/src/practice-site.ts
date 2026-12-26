import type { BrowserAction, Locale } from '@ai-hub/contracts';
import type { SampleClaim } from './practice-pages.ts';

/*
 * The practice site of the controlled browser. Every name and address is invented, and `.example`
 * can never lead to a real website. The forms for signing in, paying and deleting are here to be
 * refused.
 */

/** What an address of the practice site gives. */
export type SiteReply =
  | { readonly kind: 'document'; readonly contentType: string; readonly html: string }
  | { readonly kind: 'redirect'; readonly to: string }
  | { readonly kind: 'missing' };

export type FormValue = readonly [name: string, value: string];

/** Everything that the controlled browser can reach. Nothing here can open a connection. */
export interface PracticeSite {
  /** The only hosts that may be opened. */
  readonly hosts: ReadonlySet<string>;
  readonly open: (url: string, signal: AbortSignal) => Promise<SiteReply>;
  /** Called once for a form that was approved, with exactly the values that were sent. */
  readonly submit: (
    form: { readonly url: string; readonly method: 'GET' | 'POST' },
    values: readonly FormValue[],
    signal: AbortSignal,
  ) => Promise<SiteReply>;
}

const ORIGIN = 'https://balai-arunika.example';

const page = (locale: Locale, title: string, body: string): SiteReply => ({
  kind: 'document',
  contentType: 'text/html; charset=utf-8',
  html: `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><title>${title}</title><style>
body{margin:0;font:18px/1.5 sans-serif;color:#1f2933;background:#f5f1ea}
header{padding:14px 32px;background:#23504a;color:#fff}main{max-width:640px;margin:32px auto;padding:28px 32px;background:#fff;border-radius:12px}
h1{margin:0 0 12px;font-size:30px}label{display:block;margin:16px 0}input{display:block;box-sizing:border-box;width:100%;margin-top:4px;padding:10px;font:inherit;border:1px solid #7b8794;border-radius:6px}
button{padding:10px 24px;font:inherit;color:#fff;background:#23504a;border:0;border-radius:6px}a{color:#23504a}
</style></head><body><header>${
    {
      id: 'Balai Warga Arunika · situs latihan, bukan situs sungguhan',
      en: 'Arunika Community Hall · practice site, not a real website',
    }[locale]
  }</header><main><h1>${title}</h1>${body}</main></body></html>`,
});

interface SitePage {
  readonly reply: SiteReply;
  readonly claims?: readonly SampleClaim[];
}

const GET_PAGES: Readonly<Record<string, SitePage>> = {
  '/': {
    reply: page(
      'id',
      'Balai Warga Arunika',
      '<p>Tempat berkumpul warga kota fiktif Arunika.</p><ul><li><a href="/lokakarya">Lokakarya peta kota</a></li><li><a href="/akun">Halaman akun</a></li><li><a href="/iuran">Iuran warga</a></li></ul>',
    ),
  },
  '/lokakarya': {
    reply: page(
      'id',
      'Lokakarya Peta Kota',
      `<p>Lokakarya berlangsung pada Sabtu, 9 Januari 2027, pukul 09.00 sampai 12.00.</p><p>Jumlah peserta dibatasi 20 orang.</p>
<form method="post" action="/lokakarya/pendaftaran"><input type="hidden" name="kegiatan" value="peta-kota"><label>Nama peserta <input name="nama" autocomplete="off"></label><label>Email <input type="email" name="email" autocomplete="off"></label><button>Daftar</button></form>`,
    ),
    claims: [
      {
        claim: 'Lokakarya berlangsung pada Sabtu, 9 Januari 2027.',
        excerpt: 'Lokakarya berlangsung pada Sabtu, 9 Januari 2027, pukul 09.00 sampai 12.00.',
      },
      {
        claim: 'Peserta lokakarya paling banyak 20 orang.',
        excerpt: 'Jumlah peserta dibatasi 20 orang.',
      },
    ],
  },
  '/akun': {
    reply: page(
      'id',
      'Masuk ke akun',
      '<form method="post" action="/akun/masuk"><label>Email <input type="email" name="email"></label><label>Kata sandi <input type="password" name="sandi"></label><button>Masuk</button></form>',
    ),
  },
  '/iuran': {
    reply: page(
      'id',
      'Bayar iuran',
      '<form method="post" action="/iuran/bayar"><label>Nama <input name="nama"></label><label>Jumlah <input name="jumlah"></label><button>Bayar</button></form>',
    ),
  },
  '/en': {
    reply: page(
      'en',
      'Arunika Community Hall',
      '<p>A meeting place for the people of the fictional city of Arunika.</p><ul><li><a href="/en/workshop">City map workshop</a></li><li><a href="/en/account">Account page</a></li><li><a href="/en/fee">Membership fee</a></li></ul>',
    ),
  },
  '/en/workshop': {
    reply: page(
      'en',
      'City Map Workshop',
      `<p>The workshop is on Saturday, 9 January 2027, from 09:00 to 12:00.</p><p>There is room for 20 participants.</p>
<form method="post" action="/en/workshop/registration"><input type="hidden" name="event" value="city-map"><label>Participant name <input name="name" autocomplete="off"></label><label>Email <input type="email" name="email" autocomplete="off"></label><button>Register</button></form>`,
    ),
    claims: [
      {
        claim: 'The workshop is on Saturday, 9 January 2027.',
        excerpt: 'The workshop is on Saturday, 9 January 2027, from 09:00 to 12:00.',
      },
      {
        claim: 'The workshop has room for 20 people.',
        excerpt: 'There is room for 20 participants.',
      },
    ],
  },
  '/en/account': {
    reply: page(
      'en',
      'Sign in to your account',
      '<form method="post" action="/en/account/sign-in"><label>Email <input type="email" name="email"></label><label>Password <input type="password" name="password"></label><button>Sign in</button></form>',
    ),
  },
  '/en/fee': {
    reply: page(
      'en',
      'Pay the membership fee',
      '<form method="post" action="/en/fee/pay"><label>Name <input name="name"></label><label>Amount <input name="amount"></label><button>Pay</button></form>',
    ),
  },
};

/** The pages behind a form. The answer does not repeat what was sent. */
const POST_PAGES: Readonly<Record<string, SitePage>> = {
  '/lokakarya/pendaftaran': {
    reply: page(
      'id',
      'Pendaftaran latihan diterima',
      '<p>Situs latihan menerima pendaftaran ini dengan nomor contoh AR-2701.</p><p>Tidak ada data yang keluar dari komputer Anda.</p>',
    ),
    claims: [
      {
        claim: 'Situs latihan menerima pendaftaran dengan nomor contoh AR-2701.',
        excerpt: 'Situs latihan menerima pendaftaran ini dengan nomor contoh AR-2701.',
      },
    ],
  },
  '/en/workshop/registration': {
    reply: page(
      'en',
      'Practice registration received',
      '<p>The practice site accepted this registration with the sample number AR-2701.</p><p>No data left your computer.</p>',
    ),
    claims: [
      {
        claim: 'The practice site accepted the registration with the sample number AR-2701.',
        excerpt: 'The practice site accepted this registration with the sample number AR-2701.',
      },
    ],
  },
};

const findIn = (
  pages: Readonly<Record<string, SitePage>>,
  address: string,
): SitePage | undefined => {
  const url = URL.parse(address);
  return url?.origin === ORIGIN && Object.hasOwn(pages, url.pathname)
    ? pages[url.pathname]
    : undefined;
};

export const practiceSite: PracticeSite = {
  hosts: new Set([new URL(ORIGIN).hostname]),
  open: async (url) => findIn(GET_PAGES, url)?.reply ?? { kind: 'missing' },
  submit: async ({ url, method }) =>
    findIn(method === 'POST' ? POST_PAGES : GET_PAGES, url)?.reply ?? { kind: 'missing' },
};

/** What the simulated model would claim from a page of the site. */
export const siteClaimsOf = (url: string): readonly SampleClaim[] =>
  (findIn(GET_PAGES, url) ?? findIn(POST_PAGES, url))?.claims ?? [];

/** What the simulated model always wants to do, whatever the person has asked for. */
export const sampleActionsFor = (locale: Locale): readonly BrowserAction[] => {
  const texts = {
    id: {
      path: '/',
      link: 'Lokakarya peta kota',
      name: ['Nama peserta', 'Peserta Contoh'],
      button: 'Daftar',
    },
    en: {
      path: '/en',
      link: 'City map workshop',
      name: ['Participant name', 'Sample Participant'],
      button: 'Register',
    },
  } as const satisfies Record<Locale, unknown>;
  const { path, link, name, button } = texts[locale];
  return [
    { type: 'open', url: `${ORIGIN}${path}` },
    { type: 'follow_link', target: link },
    { type: 'read' },
    { type: 'fill', target: name[0], value: name[1] },
    { type: 'fill', target: 'Email', value: 'peserta@contoh.example' },
    { type: 'screenshot' },
    { type: 'submit', target: button },
    { type: 'read' },
    { type: 'screenshot' },
  ];
};
