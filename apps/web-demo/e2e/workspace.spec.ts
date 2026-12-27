import type { Page } from '@playwright/test';
import {
  chooseLanguage,
  chooseTheme,
  expect,
  expectCost,
  holdAnswers,
  release,
  runTask,
  skipIntroduction,
  test,
  text,
} from './fixtures.ts';

const status = (page: Page) => page.getByRole('status');
const messages = (page: Page) => page.locator('.message-text');
const railLink = (page: Page, name: string) =>
  page.getByRole('navigation').getByRole('link', { name, exact: true });

test.describe('introduction', () => {
  test('has the only language choice from the first moment', async ({ page }) => {
    // The stored state arrives when the test says so.
    await page.addInitScript(() => {
      const original = Object.getOwnPropertyDescriptor(IDBFactory.prototype, 'open')?.value as (
        name: string,
        version?: number,
      ) => IDBOpenDBRequest;
      const { promise, resolve } = Promise.withResolvers<undefined>();
      Object.assign(globalThis, { goOn: resolve });
      Object.assign(IDBFactory.prototype, {
        open(this: IDBFactory, name: string, version?: number) {
          const late: Partial<Record<'onupgradeneeded' | 'onsuccess', (event: Event) => void>> = {};
          const shell = Object.assign(late, { result: undefined, transaction: undefined });
          void promise.then(() => {
            const request = original.call(this, name, version);
            for (const kind of ['onupgradeneeded', 'onsuccess'] as const) {
              request[kind] = (event: Event) => {
                Object.assign(shell, { result: request.result, transaction: request.transaction });
                late[kind]?.(event);
              };
            }
          });
          return shell;
        },
      });
    });
    await page.goto('/');
    const choices = page.getByRole('radio', { name: 'English' });
    await expect(page.locator('.app-header')).toBeVisible();
    // Here it would vanish as soon as the introduction appears, together with the focus.
    await expect(choices).toHaveCount(0);
    await page.evaluate(() => (Reflect.get(globalThis, 'goOn') as () => void)());
    await expect(
      page.locator('.introduction').getByRole('radio', { name: 'English' }),
    ).toBeVisible();
    await expect(choices).toHaveCount(1);
  });

  test('leaves the language choice in the bar if the state cannot be read', async ({ page }) => {
    await page.addInitScript(() => {
      Object.assign(IDBFactory.prototype, {
        open: () => {
          throw new DOMException('Broken for this test', 'SecurityError');
        },
      });
    });
    await page.goto('/');
    const choice = page.locator('.app-header').getByRole('radio', { name: 'English' });
    await expect(choice).toBeVisible();
    // Also after the message about it is gone.
    await page.goto('/#settings');
    await page.goto('/#chat');
    await choice.check();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test('explains the demo in three steps and prepares a sample task', async ({ page }) => {
    await page.goto('/');
    const card = page.locator('.introduction');
    await expect(card).toContainText('Langkah 1 dari 3');
    await expect(card).toContainText('simulasi yang sudah disiapkan');
    await expect(card.getByRole('button', { name: 'Lewati' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Lanjutkan' }).click();
    await expect(
      card.getByRole('heading', { name: 'Data demo tersimpan di perangkat ini' }),
    ).toBeFocused();

    // Changing the language keeps the step, and the simulation label is always there.
    await chooseLanguage(page, 'en');
    await expect(card).toContainText('Step 2 of 3');
    await expect(page.getByText('Demo · simulated')).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(card).toContainText('Step 1 of 3');
    await chooseLanguage(page, 'id');
    for (const _ of [1, 2]) await page.getByRole('button', { name: 'Lanjutkan' }).click();
    await page.getByRole('button', { name: 'Coba tugas contoh' }).click();

    const prompt = page.getByRole('textbox', { name: text.id.prompt });
    await expect(prompt).toHaveValue('Buat jadwal belajar 7 hari untuk ujian statistika.');
    await expect(prompt).toBeFocused();
    await expect(messages(page)).toHaveCount(0);
    // One more action gives the first simulated answer.
    await expectCost(page);
    await page.keyboard.press('Enter');
    await expect(status(page)).toHaveText(text.id.completed);
  });

  test('is remembered, shown again on request, and shown again after a reset', async ({ page }) => {
    await page.goto('/');
    await skipIntroduction(page);
    await page.reload();
    await expect(page.getByRole('textbox')).toBeVisible();
    await expect(page.locator('.introduction')).toHaveCount(0);

    await railLink(page, 'Pengaturan').click();
    await page.getByRole('button', { name: 'Lihat pengenalan lagi' }).click();
    await expect(page.locator('.introduction')).toContainText('Langkah 1 dari 3');
    await skipIntroduction(page);

    await railLink(page, 'Pengaturan').click();
    await page.getByRole('main').getByRole('radio', { name: 'English' }).check();
    await page.getByRole('button', { name: 'Delete demo data' }).click();
    const dialog = page.getByRole('dialog');
    for (const word of ['projects', 'notes', 'consent']) await expect(dialog).toContainText(word);
    await page.getByRole('button', { name: 'Delete data', exact: true }).click();
    await expect(status(page)).toHaveText('Data demo telah dihapus.');
    await expect(page.locator('.introduction')).toContainText('Langkah 1 dari 3');
  });

  test('records no consent', async ({ page }) => {
    await page.goto('/');
    await skipIntroduction(page);
    await railLink(page, 'Pengaturan').click();
    await expect(page.getByText('Belum ada persetujuan')).toBeVisible();
  });
});

test('every view is one click away and says that it is simulated', async ({ page }) => {
  await page.goto('/');
  for (const [link, title] of [
    ['Tanya AI', text.id.title],
    ['Riset', 'Riset'],
    ['Buat dokumen', 'Buat dokumen'],
    ['Studio', 'Studio'],
    ['Kode', 'Kode'],
    ['Agen AI', 'Agen AI'],
    ['Suara', 'Suara'],
    ['Otomatisasi', 'Otomatisasi'],
    ['Daftar percakapan', 'Daftar percakapan'],
    ['Proyek', 'Proyek'],
    ['Pengaturan', 'Pengaturan'],
    ['Tugas baru', text.id.title],
  ] as const) {
    await railLink(page, link).click();
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText(title);
    await expect(heading).toBeFocused();
    await expect(railLink(page, link)).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('Demo · simulasi').first()).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/API key|kunci API/i);
  }
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pengaturan');
});

test('gives a new view the focus in the step in which it shows it', async ({ page }) => {
  await page.goto('/#settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Pengaturan' })).toBeVisible();
  // Runs after each change of the page, and before the browser can take the next key.
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(globalThis, { seen });
    let last = document.querySelector('main h1')?.textContent;
    new MutationObserver(() => {
      const title = document.querySelector('main h1');
      if (!title || title.textContent === last) return;
      last = title.textContent;
      seen.push(`${last}: ${document.activeElement === title}`);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const seen = () => page.evaluate(() => (globalThis as unknown as { seen: string[] }).seen);
  await railLink(page, 'Jadwal').click();
  await expect.poll(seen).toHaveLength(1);
  await page.goBack();
  await expect.poll(seen).toHaveLength(2);
  expect(await seen()).toEqual(['Jadwal: true', 'Pengaturan: true']);
});

// layout.spec.ts opens every view with a new page load, so this covers the way between them.
test('every view opens from the one before it in English too', async ({ page }) => {
  await page.goto('/');
  await chooseLanguage(page, 'en');
  await page.evaluate(() => Object.assign(globalThis, { sameDocument: true }));
  for (const [link, title] of [
    ['Ask AI', text.en.title],
    ['Research', 'Research'],
    ['Create document', 'Create document'],
    ['Studio', 'Studio'],
    ['Code', 'Code'],
    ['AI agent', 'AI agent'],
    ['Voice', 'Voice'],
    ['Automation', 'Automation'],
    ['Conversation list', 'Conversation list'],
    ['Projects', 'Projects'],
    ['Settings', 'Settings'],
    ['New task', text.en.title],
  ] as const) {
    await railLink(page, link).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(railLink(page, link)).toHaveAttribute('aria-current', 'page');
  }
  expect(await page.evaluate(() => 'sameDocument' in globalThis)).toBe(true);
});

test('keeps draft, model and place when the language and theme change', async ({ page }) => {
  await page.goto('/');
  await skipIntroduction(page);
  await railLink(page, 'Riset').click();
  await page.getByRole('textbox').fill('Draf riset');
  await chooseLanguage(page, 'en');
  await chooseTheme(page, 'Light');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Research');
  await expect(page.getByRole('textbox')).toHaveValue('Draf riset');
  // Opened again without an address, the app returns to the unfinished instructions.
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Research');
  await expect(page.getByRole('textbox')).toHaveValue('Draf riset');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('a sample task never replaces what the person wrote', async ({ page }) => {
  await page.goto('/');
  const sample = page.getByRole('button', { name: 'Buat jadwal belajar 7 hari' });
  await sample.click();
  await expect(page.getByRole('textbox')).toHaveValue(/^Buat jadwal/);
  await expect(sample).toBeEnabled();
  await page.getByRole('textbox').fill('Tulisan saya');
  await expect(sample).toBeDisabled();
  for (const _ of [1, 2]) await page.getByRole('button', { name: 'Lanjutkan' }).click();
  await page.getByRole('button', { name: 'Coba tugas contoh' }).click();
  await expect(page.getByRole('textbox')).toHaveValue('Tulisan saya');
});

test('marks a stopped answer, also after a reload and in English', async ({ page }) => {
  await holdAnswers(page);
  await page.goto('/');
  await page.getByRole('textbox').fill('Tugas yang dihentikan');
  await expectCost(page);
  await page.keyboard.press('Enter');
  await release(page);
  await expect(messages(page)).toHaveCount(2);
  await page.getByRole('button', { name: text.id.stop, exact: true }).click();
  await expect(status(page)).toHaveText('Simulasi dihentikan. Kredit demo tidak berkurang.');
  const answer = page.locator('.message-assistant');
  await expect(answer).toContainText('Dihentikan, belum lengkap');
  await page.reload();
  await expect(answer).toContainText('Dihentikan, belum lengkap');
  await chooseLanguage(page, 'en');
  await expect(answer).toContainText('Stopped, not complete');
  await expect(page.getByText(text.en.balance('1,000'), { exact: true })).toBeVisible();
});

test('answers a question again with the other model and keeps the first answer', async ({
  page,
}) => {
  await page.goto('/');
  await runTask(page, 'id', 'Apa itu AI?');
  await page.getByRole('textbox').fill('Draf lain');
  await page.getByLabel('Model').selectOption('mock-model-b');
  await page.getByRole('button', { name: 'Jawab lagi' }).click();
  await expect(status(page)).toHaveText(text.id.completed);
  await expect(page.locator('.message-user')).toHaveCount(1);
  await expect(page.locator('.message-assistant strong')).toHaveText([
    'Mock Model A',
    'Mock Model B',
  ]);
  await expect(page.getByRole('textbox')).toHaveValue('Draf lain');
  await expect(page.getByText(text.id.balance('990'), { exact: true })).toBeVisible();
});

test.describe('conversations', () => {
  test('are separate, and each one can be continued', async ({ page }) => {
    await page.goto('/');
    await runTask(page, 'id', 'Percakapan pertama');
    await railLink(page, 'Tugas baru').click();
    await expect(messages(page)).toHaveCount(0);
    await runTask(page, 'id', 'Percakapan kedua');
    await expect(messages(page)).toHaveCount(2);
    await railLink(page, 'Percakapan pertama').click();
    await expect(messages(page).first()).toHaveText('Percakapan pertama');
    await runTask(page, 'id', 'Lanjutan');
    await expect(page.locator('.message-user .message-text')).toHaveText([
      'Percakapan pertama',
      'Lanjutan',
    ]);
    await page.reload();
    await expect(messages(page)).toHaveCount(4);
    await expect(page.locator('.rail .conversation-list a')).toHaveCount(2);
  });

  test('a deleted one ends its task and never comes back', async ({ page, context }) => {
    await holdAnswers(page);
    await page.goto('/');
    await page.getByRole('textbox').fill('Percobaan lama');
    await expectCost(page);
    await page.keyboard.press('Enter');
    await release(page);
    await expect(messages(page)).toHaveCount(2);

    const other = await context.newPage();
    await other.goto('/');
    await expect(messages(other)).toHaveText(['Percobaan lama']);
    await other.getByRole('button', { name: 'Hapus percakapan: Percobaan lama' }).click();
    const dialog = other.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Batal' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Hapus percakapan' }).click();
    await expect(status(other)).toHaveText('Percakapan telah dihapus.');

    for (const tab of [page, other]) {
      await expect(messages(tab)).toHaveCount(0);
      await expect(tab.getByText('Percobaan lama')).toHaveCount(0);
    }
    await expect(status(page)).toHaveText(
      'Percakapan dihapus. Tugasnya dihentikan dan kredit demo tidak berkurang.',
    );
    // What was still on its way must not bring it back, and the old address stays empty.
    await release(page, true);
    await runTask(page, 'id', 'Pertanyaan baru');
    for (const tab of [page, other]) {
      await tab.reload();
      await expect(tab.getByRole('textbox')).toBeVisible();
      await expect(tab.getByText('Percobaan lama')).toHaveCount(0);
    }
    await expect(messages(page)).toHaveCount(2);
    await expect(page.getByText(text.id.balance('995'), { exact: true })).toBeVisible();
  });
});

for (const locale of ['id', 'en'] as const) {
  test(`saves a note only after consent and deletes it on withdrawal, ${locale}`, async ({
    page,
  }) => {
    const words =
      locale === 'id'
        ? {
            save: 'Simpan catatan',
            decline: 'Jangan simpan',
            declined: 'Catatan tidak disimpan. Anda tetap dapat memakai proyek ini.',
            allow: 'Setuju dan simpan',
            saved: 'Catatan telah disimpan.',
            withdraw: 'Cabut persetujuan',
            warning: 'Semua catatan proyek dan instruksi khusus yang tersimpan akan dihapus',
            confirm: 'Cabut dan hapus semuanya',
            withdrawn: 'Persetujuan dicabut. Catatan proyek dan instruksi khusus telah dihapus.',
            empty: 'Belum ada catatan.',
            settings: 'Pengaturan',
          }
        : {
            save: 'Save note',
            decline: 'Do not save',
            declined: 'The note was not saved. You can still use this project.',
            allow: 'Agree and save',
            saved: 'Note saved.',
            withdraw: 'Withdraw consent',
            warning: 'All saved project notes and custom instructions will be deleted',
            confirm: 'Withdraw and delete everything',
            withdrawn: 'Consent withdrawn. Project notes and custom instructions were deleted.',
            empty: 'No notes yet.',
            settings: 'Settings',
          };
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.goto('/');
    await chooseLanguage(page, locale);
    await page.goto('/#projects');
    await page.getByRole('textbox').fill('Proyek contoh');
    await page.getByRole('textbox').press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Proyek contoh');
    const project = page.url();

    await page.getByRole('textbox').fill('Catatan contoh');
    await button(words.save).click();
    await expect(button(words.decline)).toBeFocused();
    await button(words.decline).click();
    await expect(status(page)).toHaveText(words.declined);
    await expect(page.locator('.note-text')).toHaveCount(0);
    await expect(page.getByRole('textbox')).toHaveValue('Catatan contoh');

    await button(words.save).click();
    await button(words.allow).click();
    await expect(status(page)).toHaveText(words.saved);
    await expect(page.locator('.note-text')).toHaveText('Catatan contoh');
    // The next note needs no new question.
    await page.getByRole('textbox').fill('Catatan kedua');
    await button(words.save).click();
    await expect(page.locator('.note-text')).toHaveCount(2);

    await railLink(page, words.settings).click();
    await button(words.withdraw).click();
    await expect(page.getByRole('dialog')).toContainText(words.warning);
    await button(words.confirm).click();
    await expect(status(page)).toHaveText(words.withdrawn);
    await page.goto(project);
    await page.reload();
    await expect(page.getByText(words.empty)).toBeVisible();
    await expect(page.locator('.note-text')).toHaveCount(0);
  });
}

test('a project keeps its conversations, and deleting it deletes them', async ({ page }) => {
  await page.goto('/#projects');
  await page.getByRole('textbox').fill('Proyek contoh');
  await page.getByRole('textbox').press('Enter');
  await page.getByRole('link', { name: 'Tugas baru di proyek ini' }).click();
  await expect(page.getByText('Proyek: Proyek contoh')).toBeVisible();
  await runTask(page, 'id', 'Tugas proyek');
  // The project is still known once the task has its own address.
  await expect(page.getByText('Proyek: Proyek contoh')).toBeVisible();
  await runTask(page, 'id', 'Tugas kedua');
  await expect(messages(page)).toHaveCount(4);
  await railLink(page, 'Proyek').click();
  await page.getByRole('main').getByRole('link', { name: 'Proyek contoh' }).click();
  await expect(page.getByRole('main').getByRole('link', { name: 'Tugas proyek' })).toBeVisible();
  await page.getByRole('button', { name: 'Hapus proyek: Proyek contoh' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Hapus proyek' }).click();
  await expect(status(page)).toHaveText('Proyek telah dihapus.');
  await expect(page.getByText('Belum ada proyek.')).toBeVisible();
  await expect(page.locator('.rail .conversation-list a')).toHaveCount(0);
});

test('the feedback questionnaire says that it is not available', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Beri masukan' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Kuesioner masukan belum tersedia.');
  await expect(dialog.getByRole('button', { name: 'Buka kuesioner' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Tidak sekarang' }).click();
  await expect(page.getByRole('button', { name: 'Beri masukan' })).toBeFocused();
});

for (const [name, block] of [
  [
    'refuses to open',
    () => {
      IDBFactory.prototype.open = () => {
        throw new DOMException('denied', 'SecurityError');
      };
    },
  ],
  [
    'does not exist',
    () => {
      Object.defineProperty(globalThis, 'indexedDB', { value: undefined });
    },
  ],
] as const) {
  test(`explains blocked storage in both languages when it ${name}`, async ({ page }) => {
    await page.addInitScript(block);
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'AI Hub tidak dapat membuka penyimpanan' }),
    ).toBeVisible();
    await expect(status(page)).toContainText('tidak dapat disimpan');
    await chooseLanguage(page, 'en');
    await expect(
      page.getByRole('heading', { name: 'AI Hub cannot open its storage' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  });
}

test('previews a text sample and shows its origin', async ({ page }) => {
  await page.goto('/#documents');
  const file = page.locator('.artifact').filter({ hasText: 'ai-hub-contoh-sample.md' });
  await expect(file).toContainText('Contoh simulasi');
  await expect(file).toContainText('Asal: berkas contoh yang disertakan dalam demo ini.');
  await file.getByRole('button', { name: /^Lihat pratinjau/ }).click();
  await expect(file.getByRole('region')).toContainText('bukan hasil AI');
  await file.getByRole('button', { name: /^Tutup pratinjau/ }).click();
  await expect(file.getByRole('region')).toHaveCount(0);
});

test('shows that the device is offline and still runs a task', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await expect(page.getByText('Tanpa internet')).toBeVisible();
  await runTask(page, 'id', 'Tugas tanpa internet');
  await page.reload();
  await expect(messages(page)).toHaveCount(2);
});
