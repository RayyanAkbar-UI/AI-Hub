import type { Page } from '@playwright/test';
import { findClipped } from '../e2e/layout-checks.ts';
import { enter, expect, expectAccessible, signIn, signOut, test, text } from './fixtures.ts';

const t = {
  id: {
    title: 'Teks dari ekstensi peramban',
    use: 'Masukkan ke instruksi',
    add: 'Tambahkan di bawah tulisan saya',
    replace: 'Ganti tulisan saya',
    dismiss: 'Buang teks ini',
    hasText: 'Anda sudah menulis instruksi.',
    tooLong: 'instruksi akan melebihi 32.000 karakter',
    used: 'Teks sudah ada di instruksi.',
    dismissed: 'Teks dari ekstensi dibuang.',
    replaced: 'Teks ini menggantikan teks sebelumnya',
  },
  en: {
    title: 'Text from the browser extension',
    use: 'Put into the instructions',
    add: 'Add below my text',
    replace: 'Replace my text',
    dismiss: 'Discard this text',
    hasText: 'You have already written instructions.',
    tooLong: 'the instructions would be longer than 32,000 characters',
    used: 'The text is now in the instructions.',
    dismissed: 'The text from the extension was discarded.',
    replaced: 'This text replaces the one before',
  },
} as const;

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const handoff = (n: number, change: object = {}) => ({
  kind: 'aihub.selection',
  version: 1,
  id: uuid(n),
  text: `Teks ${n}`,
  source: null,
  ...change,
});

/** Sends a message like the extension does. Returns the answers that came within a moment. */
const post = (page: Page, message: unknown): Promise<unknown[]> =>
  page.evaluate(async (data) => {
    const answers: unknown[] = [];
    const listen = ({ data: answer }: MessageEvent<{ kind?: string } | null>): void => {
      if (answer?.kind === 'aihub.selection_received') answers.push(answer);
    };
    addEventListener('message', listen);
    window.postMessage(data, location.origin);
    await new Promise((resolve) => setTimeout(resolve, 150));
    removeEventListener('message', listen);
    return answers;
  }, message);
const received = (n: number) => [{ kind: 'aihub.selection_received', version: 1, id: uuid(n) }];

const shown = (page: Page) => page.locator('.selection-text');
const state = (page: Page) => page.locator('html').getAttribute('data-selection');

for (const locale of ['id', 'en'] as const) {
  test(`text from outside waits for the person (${locale})`, async ({ page, server }) => {
    const words = t[locale];
    await enter(page, server, { locale });
    const prompt = page.getByRole('textbox', { name: text[locale].prompt });
    const starts: string[] = [];
    page.on('request', (request) => {
      if (/\/runs/.test(request.url())) starts.push(request.url());
    });

    expect(await post(page, handoff(1))).toEqual(received(1));
    await expect(shown(page)).toHaveText('Teks 1');
    await expect(page.getByRole('heading', { name: words.title })).toBeFocused();
    await expect(prompt).toHaveValue('');
    await expectAccessible(page, 'panel');
    // The same message again shows nothing new and gets no second answer.
    expect(await post(page, handoff(1, { text: 'Lain' }))).toEqual([]);
    await expect(shown(page)).toHaveText('Teks 1');
    // A new one takes its place and says so.
    expect(await post(page, handoff(2))).toEqual(received(2));
    await expect(shown(page)).toHaveText('Teks 2');
    await expect(page.getByText(words.replaced)).toBeVisible();
    await page.getByRole('button', { name: words.use }).click();
    await expect(prompt).toHaveValue('Teks 2');
    await expect(prompt).toBeFocused();
    await expect(page.getByText(words.used)).toBeVisible();

    // What the person wrote is replaced only if they choose that.
    await prompt.fill('Tulisan saya');
    await post(page, handoff(3));
    await expect(page.getByText(words.hasText)).toBeVisible();
    await expect(page.getByRole('button', { name: words.use })).toHaveCount(0);
    await page.getByRole('button', { name: words.add }).click();
    await expect(prompt).toHaveValue('Tulisan saya\n\nTeks 3');
    await post(page, handoff(4));
    await page.getByRole('button', { name: words.dismiss }).click();
    await expect(prompt).toHaveValue('Tulisan saya\n\nTeks 3');
    await expect(page.getByText(words.dismissed)).toBeVisible();
    await prompt.fill('x'.repeat(31_995));
    await post(page, handoff(5));
    await expect(page.getByText(words.tooLong)).toBeVisible();
    await expect(page.getByRole('button', { name: words.add })).toBeDisabled();
    await expectAccessible(page, 'panel with a choice');
    await page.getByRole('button', { name: words.replace }).click();
    await expect(prompt).toHaveValue('Teks 5');
    expect(starts).toEqual([]);

    // It is an ordinary draft, so it is there after a reload. The panel is not.
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-unsaved'));
    await page.reload();
    await expect(prompt).toHaveValue('Teks 5');
    await expect(shown(page)).toHaveCount(0);
  });

  test(`the panel fits a phone and both themes (${locale})`, async ({ page, server }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enter(page, server, { locale });
    const source = { title: 'Judul'.repeat(50), url: `https://contoh.test/${'a'.repeat(300)}` };
    await post(
      page,
      handoff(1, { text: `${'panjang'.repeat(200)}\n${'baris\n'.repeat(60)}x`, source }),
    );
    await expect(shown(page)).toBeVisible();
    for (const theme of ['light', 'dark']) {
      await page.locator(`input[value="${theme}"]`).check();
      await expectAccessible(page, theme);
      expect(await findClipped(page), theme).toEqual([]);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
}

test('it goes to the question from a view without one', async ({ page, server }) => {
  await enter(page, server);
  await page.goto('/#settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Pengaturan' })).toBeVisible();
  await post(page, handoff(1));
  await page.getByRole('button', { name: t.id.use }).click();
  const prompt = page.getByRole('textbox', { name: text.id.prompt });
  await expect(prompt).toHaveValue('Teks 1');
  await expect(prompt).toBeFocused();
});

test('it takes nothing that is not exactly a selection from this window', async ({
  page,
  server,
}) => {
  await enter(page, server);
  const source = (url: string) => ({ source: { title: 'Judul', url } });
  const refused: readonly unknown[] = [
    null,
    'aihub.selection',
    handoff(1, { version: 2 }),
    handoff(1, { id: 'bukan-uuid' }),
    handoff(1, { text: '' }),
    handoff(1, { text: 'x'.repeat(8_001) }),
    handoff(1, { text: 'a\u202eb' }),
    handoff(1, { text: { toString: 'x' } }),
    handoff(1, { start: true }),
    handoff(1, { source: undefined }),
    handoff(1, source('javascript:alert(1)')),
    handoff(1, source('https://nama:sandi@contoh.test/')),
    handoff(1, source('https://contoh.test/?kunci=1')),
    handoff(1, source('https://contoh.test/#bagian')),
  ];
  for (const message of refused) {
    expect(await post(page, message), JSON.stringify(message)).toEqual([]);
  }
  // From another window, although it has the same origin.
  await page.evaluate(() => document.body.append(document.createElement('iframe')));
  await expect.poll(() => page.frames().length).toBe(2);
  await page.frames()[1]?.evaluate((data) => parent.postMessage(data, '*'), handoff(1));
  await expect(shown(page)).toHaveCount(0);
  // The same ID still works, so none of them was taken.
  expect(await post(page, handoff(1))).toEqual(received(1));
});

test('it takes nothing while nobody is signed in', async ({ page, server }) => {
  await page.goto('/');
  await expect.poll(() => state(page)).toBe('signed_out');
  expect(await post(page, handoff(1))).toEqual([]);
  const person = await enter(page, server);
  await expect.poll(() => state(page)).toBe('ready');
  await expect(shown(page)).toHaveCount(0);

  await post(page, handoff(2));
  await expect(shown(page)).toHaveText('Teks 2');
  await signOut(page);
  expect(await state(page)).toBe('signed_out');
  await expect(shown(page)).toHaveCount(0);
  expect(await post(page, handoff(3))).toEqual([]);
  // The next person does not find the text of the one before.
  await signIn(page, person);
  await expect.poll(() => state(page)).toBe('ready');
  await expect(shown(page)).toHaveCount(0);
});
