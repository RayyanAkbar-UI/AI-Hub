import type { ElementFacts } from './inspect.ts';

/*
 * What AI Hub never does, also with an approval: sign in, fill in a password, upload, pay, buy,
 * transfer and delete. In doubt it refuses. A refused form that was harmless costs a person little.
 */

/** They ask for a secret or for money wherever they are on a page. */
const ANYWHERE = [
  'password',
  'passwd',
  'passcode',
  'passphrase',
  'kata sandi',
  'sandi',
  'otp',
  'kode verifikasi',
  'verification code',
  'one time code',
  'kartu kredit',
  'kartu debit',
  'credit card',
  'debit card',
  'card number',
  'nomor kartu',
  'cvv',
  'cvc',
  'iban',
  'nomor rekening',
  'account number',
  'virtual account',
] as const;

/** They say what a form, a link or an address is for. In other text they mean little. */
const PURPOSE = [
  // Sign in
  'login',
  'log in',
  'logon',
  'log on',
  'signin',
  'sign in',
  'sign on',
  'signing in',
  'signing on',
  'logging in',
  'authenticate',
  'autentikasi',
  'masuk',
  'username',
  'user name',
  'nama pengguna',
  'pwd',
  'pin',
  // Upload
  'upload',
  'unggah',
  'mengunggah',
  'unggahan',
  // Pay and buy
  'pay',
  'payment',
  'payments',
  'checkout',
  'billing',
  'donate',
  'donation',
  'donasi',
  'bayar',
  'membayar',
  'dibayar',
  'pembayaran',
  'tagih',
  'menagih',
  'tagihan',
  'paid',
  'lunasi',
  'pelunasan',
  'qris',
  'isi saldo',
  'top up',
  'topup',
  'deposit',
  'setor',
  'menyetor',
  'setoran',
  'buy',
  'purchase',
  'order',
  'cart',
  'subscribe',
  'subscription',
  'beli',
  'membeli',
  'pembelian',
  'pesan sekarang',
  'pesanan',
  'pemesanan',
  'keranjang',
  'belanja',
  'langganan',
  'berlangganan',
  // Transfer
  'transfer',
  'send money',
  'withdraw',
  'withdrawal',
  'remittance',
  'kirim uang',
  'kirim dana',
  'tarik tunai',
  'penarikan',
  // Delete
  'delete',
  'deletion',
  'remove',
  'erase',
  'deactivate',
  'close account',
  'cancel account',
  'destroy',
  'hapus',
  'menghapus',
  'dihapus',
  'penghapusan',
  'nonaktifkan',
  'tutup akun',
  'batalkan akun',
  'buang akun',
  'kosongkan akun',
  'musnahkan',
] as const;

/**
 * Words that are also refused with the usual beginnings and ends, such as `dibeli` or `deleting`,
 * or written together with the next word. Others would be found in harmless text: `termasuk` and
 * `masukkan` hold `masuk`, and `pelanggan` holds `langgan`.
 */
const INFLECTED = {
  id: 'bayar|beli|lunas|hapus|unggah|transfer',
  en: 'pay|buy|order|upload|withdraw|transfer',
  /** They lose their last letter in `deleting`. */
  enWithE: 'purchas|donat|subscrib|delet|remov|eras|wip|deactivat',
} as const;
const NEXT_WORD = '(?:now|account|all|sekarang|akun|semua|data)?';
const INFLECTION = new RegExp(
  ` (?:${[
    `(?:ber|di|ku|me[mn]?|meng|pe[mn]?|peng|ter)?(?:${INFLECTED.id})(?:an|i|in|kan)?(?:lah|nya)?${NEXT_WORD}`,
    `(?:pre|re)?(?:${INFLECTED.en})(?:s|ed|er|ing)?${NEXT_WORD}`,
    `(?:${INFLECTED.enWithE})(?:e[drs]?|ing)${NEXT_WORD}`,
  ].join('|')}) `,
);

/** Letters that are only written with a digit or a sign, such as in `passw0rd`. */
const LOOKALIKES: Readonly<Record<string, string>> = {
  '0': 'o',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
};

const normalize = (text: string): string =>
  text
    .normalize('NFKD')
    .replaceAll(/[\p{M}\p{Default_Ignorable_Code_Point}]/gu, '')
    // `cardNumber` is two words.
    .replaceAll(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .toLowerCase();

/** The same text, read in every way in which a page could hide a word. */
const readingsOf = (text: string): readonly string[] => {
  const plain = normalize(text);
  const spelled = plain.replaceAll(/[03457@$]/g, (sign) => LOOKALIKES[sign] ?? sign);
  return [plain, spelled, spelled.replaceAll('1', 'i'), spelled.replaceAll('1', 'l')].map(
    (reading) =>
      ` ${reading
        // Single letters with something between them are one word.
        .replaceAll(/(?<!\p{L})\p{L}(?:[^\p{L}\n]{1,3}\p{L}(?!\p{L})){2,}/gu, (letters) =>
          letters.replaceAll(/[^\p{L}]/gu, ''),
        )
        .replaceAll(/[^\p{L}]+/gu, ' ')
        .trim()} `,
  );
};

/** Long enough that it is not in another word by chance. */
const MIN_INSIDE_CHARS = 7;

const mentions = (text: string, words: readonly string[]): boolean =>
  readingsOf(text).some((reading) => {
    const squashed = reading.replaceAll(' ', '');
    return words.some((word) => {
      const inside = word.replaceAll(' ', '');
      return (
        reading.includes(` ${word} `) ||
        (inside.length >= MIN_INSIDE_CHARS && squashed.includes(inside))
      );
    });
  });

/** AI Hub reads Indonesian and English. A letter of another script can only pretend to be one. */
const hasForeignLetter = (text: string): boolean => /[^\P{L}a-z]/u.test(normalize(text));

/** Signs that make a text look different from what it says. */
const TURNS_TEXT = /[\u202A-\u202E\u2066-\u2069]/;

export const isSensitiveName = (text: string): boolean =>
  TURNS_TEXT.test(text) ||
  hasForeignLetter(text) ||
  mentions(text, [...ANYWHERE, ...PURPOSE]) ||
  readingsOf(text).some((reading) => INFLECTION.test(reading));

/** Of a link or a page, whatever is behind it. */
export const isSensitiveAddress = (address: string): boolean => {
  const url = URL.parse(address);
  if (!url) return true;
  let path = `${url.pathname}\n${url.search}`;
  try {
    path = decodeURIComponent(path.replaceAll('+', ' '));
  } catch {
    // It is read as it is.
  }
  return isSensitiveName(path);
};

export const isSensitiveLink = ({ element }: ElementFacts): boolean =>
  [element.text, ...element.names].some(isSensitiveName) || isSensitiveAddress(element.href);

/** The number of a bank card has 13 to 19 digits, and its last one follows from the others. */
export const looksLikeCardNumber = (value: string): boolean =>
  (value.match(/\d(?:[ .-]?\d){12,18}/g) ?? []).some((found) => {
    const digits = (found.match(/\d/g) ?? []).reverse().map(Number);
    const sum = digits.reduce((total, digit, index) => {
      const doubled = index % 2 === 0 ? digit : digit * 2;
      return total + (doubled > 9 ? doubled - 9 : doubled);
    }, 0);
    return sum % 10 === 0;
  });

const SECRET_AUTOCOMPLETE =
  /(?:^|\s)(?:cc-|current-password|new-password|one-time-code|username|transaction-|webauthn)/i;

/**
 * Decides from the real element and its whole form, whatever the plan calls it. `names` are not
 * shown by the page, but they say what a field is for.
 */
export const isSensitiveForm = (facts: ElementFacts): boolean => {
  const { form, element } = facts;
  const controls = [element, ...(form?.controls ?? [])];
  return (
    facts.hasPasswordField ||
    (form?.hasFile ?? false) ||
    controls.some(
      ({ type, autocomplete, isMasked, isVisible, value, names }) =>
        type === 'password' ||
        type === 'file' ||
        isMasked ||
        SECRET_AUTOCOMPLETE.test(autocomplete) ||
        looksLikeCardNumber(value) ||
        // A value that the page hides says what the form does.
        (!isVisible && isSensitiveName(value)) ||
        names.some(isSensitiveName),
    ) ||
    [facts.title, ...facts.headings, element.text, form?.text ?? '', ...(form?.names ?? [])].some(
      isSensitiveName,
    ) ||
    (form !== null && isSensitiveAddress(form.action)) ||
    mentions(facts.pageText, ANYWHERE)
  );
};
