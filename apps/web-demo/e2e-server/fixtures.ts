import { AxeBuilder } from '@axe-core/playwright';
import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { join } from 'node:path';
import { createTestServer, redeemBody, type TestServer } from '../../api/test/support.ts';
import { createTroubledEngine } from '../../../packages/server-client/test/troubled-engine.ts';

export { expect };
export const PAGE_DIRECTORY = join(import.meta.dirname, '../../api/dist/page');

/** The real server with the built page, one for each worker, on a temporary database. */
export const test = base.extend<
  { guardedPage: Page; allowedErrors: RegExp | null },
  { server: TestServer }
>({
  server: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads the names of the fixtures here.
    async ({}, use) => {
      const server = await createTestServer({
        engine: createTroubledEngine(40),
        pageDirectory: PAGE_DIRECTORY,
      });
      await use(server);
      await server.stop();
    },
    { scope: 'worker', timeout: 60_000 },
  ],
  allowedErrors: [null, { option: true }],
  baseURL: async ({ server }, use) => use(server.browser().origin),
  /** Fails a test whose page reaches for another address or logs an error. */
  guardedPage: [
    async ({ page, context, allowedErrors }, use) => {
      const outbound: string[] = [];
      const errors: string[] = [];
      await context.route(
        // Another port of this computer is left to the policy of the page.
        (url) => /^(https?|wss?):$/.test(url.protocol) && url.hostname !== '127.0.0.1',
        async (route) => {
          outbound.push(route.request().url());
          await route.abort();
        },
      );
      context.on('weberror', (error) => errors.push(error.error().message));
      context.on('console', (message) => {
        // The browser reports every refused or lost request itself.
        const isNetwork = message.text().startsWith('Failed to load resource');
        const isAllowed = isNetwork || allowedErrors?.test(message.text());
        if (message.type() === 'error' && !isAllowed) errors.push(message.text());
      });
      await use(page);
      expect(outbound, 'requests to other addresses').toEqual([]);
      expect(errors, 'page errors').toEqual([]);
    },
    { auto: true },
  ],
});

export type Locale = 'id' | 'en';

export const text = {
  id: {
    gate: 'Masuk ke AI Hub',
    invite: 'Kode undangan',
    name: 'Nama samaran',
    email: 'Alamat email contoh',
    password: 'Kata sandi',
    agree: 'Saya setuju dan hanya akan memakai data contoh.',
    redeem: 'Buat akun',
    signIn: 'Masuk',
    signOut: 'Keluar',
    signedOut: 'Anda telah keluar.',
    title: 'Apa yang ingin Anda kerjakan?',
    prompt: 'Instruksi Anda',
    run: 'Jalankan tugas',
    stop: 'Hentikan',
    completed: 'Simulasi selesai. 5 kredit demo digunakan dan 0 kredit demo dikembalikan.',
    stopped: 'Simulasi dihentikan. 0 kredit demo digunakan dan 5 kredit demo dikembalikan.',
    held: '5 kredit demo masih ditahan karena pemakaiannya belum dapat dipastikan.',
    returned: '0 kredit demo digunakan dan 5 kredit demo dikembalikan.',
    creditsUnknown: 'Lihat halaman Kredit.',
    deleteConversation: /^Hapus percakapan/,
    missed: 'Anda menyetujui tindakan itu, tetapi tindakan tidak dilakukan',
    simulated: 'Demo · simulasi',
    credits: 'Kredit',
    account: 'Akun',
    approve: 'Setujui tindakan',
    deny: 'Tolak',
    exportData: 'Unduh data saya',
    deleteAccount: 'Hapus akun saya',
    deleted: 'Akun Anda telah dihapus dari server.',
    deleteHere: 'Hapus dari peramban ini',
    deleteHereFailed: 'Data belum dapat dihapus.',
    leftOver: 'belum semuanya terhapus dari peramban ini',
    notStorable: 'Belum ada yang dihapus. Peramban ini tidak dapat menyimpan data sekarang',
    unconfirmed: 'Server belum memastikan bahwa akun Anda telah dihapus.',
    unconfirmedHere: 'belum dipastikan oleh server. Percakapan dan data lain akun itu masih ada',
    deletedHereOnly: 'Server belum memastikan bahwa akunnya juga dihapus.',
    notEnough: 'Kredit demo Anda tidak cukup untuk tugas ini.',
    paused: 'Tugas baru sedang dijeda untuk semua orang.',
    lost: 'Server lokal tidak menjawab.',
    balance: (credits: number) => `${credits} kredit demo`,
  },
  en: {
    gate: 'Sign in to AI Hub',
    invite: 'Invite code',
    name: 'Made-up name',
    email: 'Sample email address',
    password: 'Password',
    agree: 'I agree and will only use sample data.',
    redeem: 'Create account',
    signIn: 'Sign in',
    signOut: 'Sign out',
    signedOut: 'You have signed out.',
    title: 'What would you like to work on?',
    prompt: 'Your instructions',
    run: 'Run task',
    stop: 'Stop',
    completed: 'Simulation complete. 5 demo credits used and 0 demo credits returned.',
    stopped: 'Simulation stopped. 0 demo credits used and 5 demo credits returned.',
    held: '5 demo credits are still held because the usage could not be confirmed.',
    returned: '0 demo credits used and 5 demo credits returned.',
    creditsUnknown: 'See the Credits page.',
    deleteConversation: /^Delete conversation/,
    missed: 'You approved the action, but it was not carried out',
    simulated: 'Demo · simulated',
    credits: 'Credits',
    account: 'Account',
    approve: 'Approve action',
    deny: 'Deny',
    exportData: 'Download my data',
    deleteAccount: 'Delete my account',
    deleted: 'Your account was deleted from the server.',
    deleteHere: 'Delete from this browser',
    deleteHereFailed: 'The data could not be deleted yet.',
    leftOver: 'has been removed from this browser yet',
    notStorable: 'Nothing was deleted yet. This browser cannot store data right now',
    unconfirmed: 'The server has not confirmed that your account was deleted.',
    unconfirmedHere: 'conversations and other data of that account are still in this browser',
    deletedHereOnly: 'The server has not confirmed that the account was deleted as well.',
    notEnough: 'You do not have enough demo credits for this task.',
    paused: 'New tasks are paused for everyone.',
    lost: 'The local server does not answer.',
    balance: (credits: number) => `${credits} demo credits`,
  },
} as const;

/** The notice about the last action. The banner above it has a role of its own. */
export const notice = (page: Page): Locator => page.locator('main > .status');

export interface Person {
  readonly invite: string;
  readonly email: string;
  readonly password: string;
}

export const newPerson = async (server: TestServer, credits = 100): Promise<Person> => {
  // Also resets the limits for sign-ins, which one computer reaches after ten invites.
  await server.addPerson(0);
  const { invite } = await server.invite(credits);
  return redeemBody(invite);
};

export const chooseLanguage = (page: Page, locale: Locale) =>
  page.getByRole('radio', { name: locale === 'id' ? 'Bahasa Indonesia' : 'English' }).check();

export const redeem = async (page: Page, person: Person, locale: Locale = 'id'): Promise<void> => {
  const t = text[locale];
  const form = page.locator('form').filter({ has: page.getByLabel(t.invite) });
  await form.getByLabel(t.invite).fill(person.invite);
  await form.getByLabel(t.name).fill('Peserta Contoh');
  await form.getByLabel(t.email).fill(person.email);
  await form.getByLabel(t.password).fill(person.password);
  await form.getByLabel(t.agree).check();
  await form.getByRole('button', { name: t.redeem }).click();
  await expect(page.locator('.credits')).toBeVisible();
};

export const signIn = async (page: Page, person: Person, locale: Locale = 'id'): Promise<void> => {
  const t = text[locale];
  const form = page.locator('form').first();
  await form.getByLabel(t.email).fill(person.email);
  await form.getByLabel(t.password).fill(person.password);
  await form.getByRole('button', { name: t.signIn }).click();
  await expect(page.locator('.credits')).toBeVisible();
};

export const signOut = async (page: Page, locale: Locale = 'id'): Promise<void> => {
  await page.goto('/#account');
  await page.getByRole('button', { name: text[locale].signOut }).click();
  await expect(page.getByText(text[locale].signedOut)).toBeVisible();
};

/** Opens the page with a new account, in Indonesian unless told otherwise. */
export const enter = async (
  page: Page,
  server: TestServer,
  { credits = 100, locale = 'id' }: { credits?: number; locale?: Locale } = {},
): Promise<Person> => {
  const person = await newPerson(server, credits);
  await page.goto('/');
  if (locale !== 'id') await chooseLanguage(page, locale);
  await redeem(page, person, locale);
  return person;
};

export const startTask = async (page: Page, locale: Locale, prompt: string): Promise<void> => {
  await page.getByRole('textbox', { name: text[locale].prompt }).fill(prompt);
  await expect(page.locator('.composer .estimate')).toHaveText(/^[^…]+$/);
  await page.getByRole('button', { name: text[locale].run }).click();
};

export const expectAccessible = async (page: Page, where: string): Promise<void> => {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ html }) => html).join(' ')}`),
    where,
  ).toEqual([]);
};
