import { MAX_FILES_PER_PROJECT, MAX_UPLOAD_BYTES } from '@ai-hub/contracts';
import { createTranslator } from '@ai-hub/i18n';
import type { Locator, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { findClipped } from '../e2e/layout-checks.ts';
import {
  chooseLanguage,
  enter,
  expect,
  expectAccessible,
  notice,
  signIn,
  startTask,
  test,
  text,
  type Locale,
} from './fixtures.ts';

const PROJECT = '<b>Kedai</b> & Kawan';
const NOTE = '<img src=x onerror="document.title=1"> Kopi susu paling laku';
const FILE = {
  name: "harga & 'menu' {x}.csv",
  mimeType: 'text/csv',
  buffer: Buffer.from('<script>document.title = 1</script>\nkopi,18000\n'),
};

/** The words of the page. `memory.*` stands where the demo speaks of its own storage. */
const wordsOf = (locale: Locale) => {
  const t = createTranslator(locale);
  return { t, ...text[locale] };
};

const addProject = async (page: Page, locale: Locale, title = PROJECT): Promise<string> => {
  const { t } = wordsOf(locale);
  await page.goto('/#projects');
  await page.getByLabel(t('project.name')).fill(title);
  await page.getByRole('button', { name: t('project.create') }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  return new URL(page.url()).hash;
};
const saveNote = async (page: Page, locale: Locale, note: string): Promise<void> => {
  const { t } = wordsOf(locale);
  await page.getByLabel(t('note.label')).fill(note);
  await page.getByRole('button', { name: t('note.save') }).click();
};
const allow = (page: Page, locale: Locale): Promise<void> =>
  page
    .getByRole('dialog')
    .getByRole('button', { name: wordsOf(locale).t('memory.allow') })
    .click();
/** Chooses files as a person does, in the dialog that the button opens. */
const choose = async (
  page: Page,
  locale: Locale,
  files: { name: string; mimeType: string; buffer: Buffer }[],
): Promise<void> => {
  const opening = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: wordsOf(locale).t('file.choose'), exact: true }).click();
  await (await opening).setFiles(files);
};
const uploads = (page: Page, locale: Locale): Locator =>
  page.getByRole('list', { name: wordsOf(locale).t('file.unsentTitle') });
const textFile = (name: string, content: string) => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(content),
});
/** A project with a note and a file, stored with consent. */
const fill = async (page: Page, locale: Locale): Promise<string> => {
  const { t } = wordsOf(locale);
  const address = await addProject(page, locale);
  await saveNote(page, locale, NOTE);
  await allow(page, locale);
  await expect(notice(page)).toHaveText(t('note.saved'));
  await choose(page, locale, [FILE]);
  await expect(page.getByText(t('file.result', { stored: 1, failed: 0 }))).toBeVisible();
  return address;
};
const openTask = async (page: Page, locale: Locale): Promise<void> => {
  const { t, prompt } = wordsOf(locale);
  await page.getByRole('link', { name: t('project.newTask') }).click();
  await expect(page.getByRole('textbox', { name: prompt })).toBeVisible();
};
/** A tab that hears nothing of the others, as if it slept. */
const openOldTab = async (page: Page, address: string): Promise<Page> => {
  const old = await page.context().newPage();
  await old.addInitScript(() => Object.assign(globalThis, { BroadcastChannel: undefined }));
  await old.goto(`/${address}`);
  await expect(old.locator('.credits')).toBeVisible();
  return old;
};

/** Presses Tab until this control has the focus. */
const tabTo = async (page: Page, target: Locator): Promise<void> => {
  for (let presses = 0; presses < 100; presses += 1) {
    if (await target.evaluateAll((all) => all.includes(document.activeElement as HTMLElement))) {
      return;
    }
    await page.keyboard.press('Tab');
  }
  throw new Error('No key press leads to this control');
};

for (const locale of ['id', 'en'] as const) {
  const words = wordsOf(locale);
  const { t } = words;

  test(`a project with the keyboard alone, from the consent to the answer (${locale})`, async ({
    page,
    server,
  }) => {
    test.setTimeout(90_000);
    await enter(page, server, { locale });
    await page.goto('/#projects');
    const press = async (role: 'button' | 'link', name: string): Promise<void> => {
      await tabTo(page, page.getByRole(role, { name, exact: true }));
      await page.keyboard.press('Enter');
    };
    await tabTo(page, page.getByLabel(t('project.name')));
    await page.keyboard.type(PROJECT);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(PROJECT);
    // Kinds and limits stand there before anybody chooses a file.
    await expect(page.getByText('.txt, .md')).toContainText('50');
    await expectAccessible(page, 'empty project');

    // Whoever declines keeps the text.
    await tabTo(page, page.getByLabel(t('note.label')));
    await page.keyboard.type(NOTE);
    await press('button', t('note.save'));
    const dialog = page.getByRole('dialog');
    for (const key of ['memory.what', 'memory.use', 'memory.change', 'memory.answersStay'] as const)
      await expect(dialog).toContainText(t(key));
    await expectAccessible(page, 'consent');
    await page.keyboard.press('Escape');
    await expect(notice(page)).toHaveText(t('memory.declined'));
    await expect(page.getByLabel(t('note.label'))).toHaveValue(NOTE);
    await press('button', t('note.save'));
    await press('button', t('memory.allow'));
    await expect(notice(page)).toHaveText(t('note.saved'));
    await expect(page.locator('.note-text')).toHaveText(NOTE);

    const opening = page.waitForEvent('filechooser');
    await press('button', t('file.choose'));
    await (await opening).setFiles([FILE]);
    const result = page.getByText(t('file.result', { stored: 1, failed: 0 }));
    await expect(result).toHaveAttribute('role', 'status');
    await expect(page.getByRole('button', { name: FILE.name }).first()).toBeVisible();
    await expectAccessible(page, 'full project');

    // Nothing of the project is used unless it was chosen.
    await press('link', t('project.newTask'));
    const prompt = page.getByRole('textbox', { name: words.prompt });
    await expect(page.getByRole('checkbox')).toHaveCount(2);
    for (const box of await page.getByRole('checkbox').all()) await expect(box).not.toBeChecked();
    await tabTo(page, prompt);
    await page.keyboard.type('Apa menu yang paling laku?');
    await expect(page.locator('.composer .estimate')).toContainText(/\d/);
    await page.keyboard.press('Enter');
    await expect(notice(page)).toHaveText(words.completed);
    await expect(page.locator('.message')).toHaveCount(2);
    await expect(page.getByText(t('context.title'))).toHaveCount(0);
    await expect(page.getByText(t('context.none'))).toHaveCount(0);

    // Now with the notes and one file.
    await tabTo(page, page.getByRole('checkbox', { name: t('context.useProject') }));
    await page.keyboard.press('Space');
    await tabTo(page, page.getByRole('checkbox', { name: FILE.name }));
    await page.keyboard.press('Space');
    await expectAccessible(page, 'task with files');
    await tabTo(page, prompt);
    await page.keyboard.type('Apa menu yang paling laku?');
    await expect(page.locator('.composer .estimate')).toContainText(/\d/);
    await page.keyboard.press('Enter');
    await expect(notice(page)).toHaveText(words.completed);
    const used = page.locator('.message .used-context');
    await expect(used.getByRole('listitem')).toHaveText([
      t('context.file', { name: FILE.name }),
      t('context.note', { text: NOTE }),
    ]);
    await expect(
      page.locator('.message-user').getByText(t('history.attached', { name: FILE.name })),
    ).toBeVisible();
    await expectAccessible(page, 'answer with its sources');

    // Another language and theme change the words and nothing else.
    const other = wordsOf(locale === 'id' ? 'en' : 'id');
    await page.getByRole('checkbox', { name: t('context.useProject') }).check();
    await chooseLanguage(page, locale === 'id' ? 'en' : 'id');
    await page.getByRole('radio', { name: other.t('settings.themeLight') }).check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(used.getByRole('listitem').first()).toHaveText(
      other.t('context.file', { name: FILE.name }),
    );
    await expect(page.getByRole('checkbox', { name: other.t('context.useProject') })).toBeChecked();
    await chooseLanguage(page, locale);

    // The name goes with the file, also in the answer.
    await page.getByRole('link', { name: t('nav.projects'), exact: true }).click();
    await page.getByRole('link', { name: PROJECT }).click();
    await page.getByRole('button', { name: t('file.delete', { name: FILE.name }) }).click();
    await expect(dialog).toContainText(t('memory.answersStay'));
    await dialog.getByRole('button', { name: t('file.deleteConfirm') }).click();
    await expect(notice(page)).toHaveText(t('file.deleted'));
    await page.locator('.panel .conversation-list a').first().click();
    await expect(used.getByRole('listitem').first()).toHaveText(t('context.fileGone'));
    await expect(page.getByText(t('context.attachedGone'))).toBeVisible();
    await expect(used).not.toContainText(FILE.name);
    await expect(used.getByRole('listitem').last()).toHaveText(t('context.note', { text: NOTE }));
    // Nothing that looked like a program ever ran.
    expect(await page.title()).not.toBe('1');
    await expect(page.locator('main img[src=x], main script, main b')).toHaveCount(0);
  });

  test(`every refused upload has its own reason (${locale})`, async ({ page, server }) => {
    await enter(page, server, { locale });
    await addProject(page, locale, 'Berkas');
    const cases = [
      [textFile('gambar.png', 'x'), t('file.wrongKind')],
      [textFile('tanpa-akhiran', 'x'), t('file.wrongKind')],
      [textFile(`${'n'.repeat(160)}.txt`, 'x'), t('file.wrongName')],
      [textFile('besar.txt', 'x'.repeat(MAX_UPLOAD_BYTES + 1)), /1\sMB/],
      [textFile('kosong.txt', ''), t('file.noContent')],
      [textFile('spasi.md', ' \n\t '), t('file.noContent')],
      [{ ...textFile('biner.txt', ''), buffer: Buffer.from([0x50, 0, 1, 2]) }, t('file.notText')],
      [{ ...textFile('latin.csv', ''), buffer: Buffer.from([0x63, 0xe9]) }, t('file.notText')],
      [textFile('baik.md', '# Baik'), t('file.stored')],
    ] as const;
    await choose(
      page,
      locale,
      cases.map(([file]) => file),
    );
    await allow(page, locale);
    await expect(page.getByText(t('file.result', { stored: 1, failed: 8 }))).toBeVisible();
    const items = uploads(page, locale).getByRole('listitem');
    await expect(items).toHaveCount(cases.length);
    for (const [index, [, message]] of cases.entries()) {
      await expect(items.nth(index)).toContainText(message);
    }
    await expectAccessible(page, 'refused uploads');
    await page.getByRole('button', { name: t('file.dismiss', { name: 'kosong.txt' }) }).click();
    await expect(items).toHaveCount(cases.length - 1);

    // A file that is dropped takes the same way, and one that misses the box does no harm.
    const drop = async (selector: string, name: string): Promise<void> => {
      const data = await page.evaluateHandle((fileName) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File(['Isi yang diseret'], fileName, { type: 'text/plain' }));
        return transfer;
      }, name);
      await page.dispatchEvent(selector, 'dragover', { dataTransfer: data });
      await page.dispatchEvent(selector, 'drop', { dataTransfer: data });
    };
    await drop('h1', 'meleset.txt');
    await drop('.drop-zone', 'diseret.txt');
    await expect(
      page.getByRole('button', { name: t('file.delete', { name: 'diseret.txt' }) }),
    ).toBeVisible();
    await expect(page.getByText('meleset.txt')).toHaveCount(0);
  });

  test(`tells a full project from a full store, and tries again (${locale})`, async ({
    page,
    server,
  }) => {
    test.setTimeout(90_000);
    await enter(page, server, { locale });
    await addProject(page, locale, 'Penuh');
    const small = Array.from({ length: MAX_FILES_PER_PROJECT }, (_none, index) =>
      textFile(`kecil-${index}.txt`, 'x'),
    );
    await choose(page, locale, [...small, textFile('lebih.txt', 'x')]);
    await allow(page, locale);
    await expect(
      page.getByText(t('file.result', { stored: MAX_FILES_PER_PROJECT, failed: 1 })),
    ).toBeVisible({ timeout: 30_000 });
    const last = uploads(page, locale).getByRole('listitem').last();
    await expect(last).toContainText(t('file.tooMany', { count: MAX_FILES_PER_PROJECT }));
    await page.getByRole('button', { name: t('file.delete', { name: 'kecil-0.txt' }) }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: t('file.deleteConfirm') })
      .click();
    await expect(notice(page)).toHaveText(t('file.deleted'));
    await page.getByRole('button', { name: t('file.retry', { name: 'lebih.txt' }) }).click();
    await expect(last).toContainText(t('file.stored'));

    await addProject(page, locale, 'Besar');
    const large = Array.from({ length: 20 }, (_none, index) =>
      textFile(`besar-${index}.txt`, 'x'.repeat(MAX_UPLOAD_BYTES)),
    );
    await choose(page, locale, large);
    await expect(page.getByText(t('file.result', { stored: 19, failed: 1 }))).toBeVisible({
      timeout: 60_000,
    });
    await expect(last).toContainText(t('file.noRoom'));
    await expect(page.locator('.drop-zone')).toContainText('20 MB');
  });

  test(`another tab, a reload and another browser show the same (${locale})`, async ({
    page,
    browser,
    server,
  }) => {
    const person = await enter(page, server, { locale });
    const address = await addProject(page, locale);
    const other = await page.context().newPage();
    await other.goto(`/${address}`);
    await expect(other.getByRole('heading', { level: 1 })).toHaveText(PROJECT);
    await saveNote(page, locale, NOTE);
    await allow(page, locale);
    await expect(notice(page)).toHaveText(t('note.saved'));
    await choose(page, locale, [FILE]);
    const expectAll = async (where: Page): Promise<void> => {
      await expect(where.getByRole('heading', { level: 1 })).toHaveText(PROJECT);
      await expect(where.getByText(NOTE, { exact: true })).toBeVisible();
      await expect(where.getByText(FILE.name, { exact: true }).first()).toBeVisible();
      await expect(where.getByRole('button', { name: t('consent.withdraw') })).toBeVisible();
    };
    await expectAll(other);
    await page.reload();
    await expectAll(page);

    const second = await browser.newContext({ locale: 'en-US' });
    try {
      const there = await second.newPage();
      await there.goto(server.browser().origin);
      if (locale === 'en') await chooseLanguage(there, locale);
      await signIn(there, person, locale);
      await there.goto(`${server.browser().origin}/${address}`);
      await expectAll(there);
      const downloading = there.waitForEvent('download');
      await there.getByRole('button', { name: t('file.download', { name: FILE.name }) }).click();
      const downloaded = await downloading;
      expect(readFileSync(await downloaded.path())).toEqual(FILE.buffer);
    } finally {
      await second.close();
    }
  });

  test(`an old tab changes nothing and says what to do (${locale})`, async ({ page, server }) => {
    test.setTimeout(120_000);
    await enter(page, server, { locale });
    const address = await fill(page, locale);
    const dialog = page.getByRole('dialog');
    /** The consent is withdrawn and given again, while the old tab hears nothing. */
    const renew = async (): Promise<void> => {
      await page.goto(`/${address}`);
      await page.getByRole('button', { name: t('consent.withdraw') }).click();
      await dialog.getByRole('button', { name: t('memory.withdrawConfirm') }).click();
      await expect(notice(page)).toHaveText(t('memory.withdrawn'));
      await saveNote(page, locale, 'Catatan sesudahnya');
      await allow(page, locale);
      await expect(notice(page)).toHaveText(t('note.saved'));
      await choose(page, locale, [FILE]);
      await expect(page.getByText(t('file.result', { stored: 1, failed: 0 }))).toBeVisible();
    };
    const openOld = () => openOldTab(page, address);
    const changed = t('memory.changed');

    const forNote = await openOld();
    const forUpload = await openOld();
    const forConsent = await openOld();
    const forTask = await openOld();
    await openTask(forTask, locale);
    await forTask.getByRole('checkbox', { name: t('context.useProject') }).check();
    await forTask.getByRole('textbox', { name: words.prompt }).fill('Apa yang paling laku?');
    await expect(forTask.locator('.composer .estimate')).toContainText(/\d/);
    const forEstimate = await openOld();
    await openTask(forEstimate, locale);
    await expect(forEstimate.locator('.composer .estimate')).toContainText(/\d/);
    await renew();

    await saveNote(forNote, locale, 'Ditulis di tab lama');
    await expect(notice(forNote)).toHaveText(changed);
    await expect(forNote.getByLabel(t('note.label'))).toHaveValue('Ditulis di tab lama');
    // It now shows what is true, so the next try is a new decision.
    await expect(forNote.getByText('Catatan sesudahnya')).toBeVisible();
    await forNote.getByRole('button', { name: t('note.save') }).click();
    await expect(notice(forNote)).toHaveText(t('note.saved'));

    await choose(forUpload, locale, [textFile('lama.txt', 'Dari tab lama')]);
    await expect(uploads(forUpload, locale)).toContainText(changed);
    await forUpload.getByRole('button', { name: t('file.retry', { name: 'lama.txt' }) }).click();
    await expect(uploads(forUpload, locale)).toContainText(t('file.stored'));

    await forConsent.getByRole('button', { name: t('consent.withdraw') }).click();
    await forConsent
      .getByRole('dialog')
      .getByRole('button', { name: t('memory.withdrawConfirm') })
      .click();
    await expect(notice(forConsent)).toHaveText(changed);
    await expect(forConsent.getByText('Catatan sesudahnya')).toBeVisible();

    await forTask.getByRole('button', { name: words.run }).click();
    await expect(notice(forTask)).toHaveText(changed);
    await expect(forTask.getByText(t('memory.choiceLost'))).toBeVisible();
    await expect(forTask.getByRole('textbox', { name: words.prompt })).toHaveValue(
      'Apa yang paling laku?',
    );
    await expectAccessible(forTask, 'refused task');

    await forEstimate.getByRole('checkbox', { name: t('context.useProject') }).check();
    await expect(forEstimate.getByText(t('memory.choiceLost'))).toBeVisible();
    await expect(
      forEstimate.getByRole('checkbox', { name: t('context.useProject') }),
    ).toBeVisible();
    const { runs } = (await (await page.request.get('/api/v1/me/data')).json()) as {
      runs: unknown[];
    };
    expect(runs).toEqual([]);
  });

  test(`an action belongs to the consent on the screen, not to a newer one (${locale})`, async ({
    page,
    server,
  }) => {
    test.setTimeout(90_000);
    // React draws what comes from outside in a later step. This makes the step wait, as a busy
    // computer does, so that the page knows more than it shows.
    await page.addInitScript(() => {
      // A time limit would end the request that is left unanswered below, and draw as well.
      AbortSignal.timeout = () => new AbortController().signal;
      const waiting: (() => void)[] = [];
      const scope = globalThis as unknown as { hold: () => void; draw: () => void };
      let isHeld = false;
      scope.hold = () => {
        isHeld = true;
      };
      scope.draw = () => {
        isHeld = false;
        for (const post of waiting.splice(0)) post();
      };
      const { prototype } = MessagePort as unknown as {
        prototype: { postMessage: (this: MessagePort, message: unknown) => void };
      };
      const post = prototype.postMessage;
      prototype.postMessage = function (message) {
        if (isHeld) waiting.push(() => post.call(this, message));
        else post.call(this, message);
      };
    });
    await enter(page, server, { locale });
    const address = await fill(page, locale);
    // Any answer about the credits would make React draw at once, so there is none.
    await page.route('**/api/v1/credits', () => undefined);
    const other = await page.context().newPage();
    await other.goto(`/${address}`);
    /** The other tab renews the consent. This one knows it, but still shows the old one. */
    const renewUnseen = async (note: string): Promise<void> => {
      await page.evaluate(() => (globalThis as unknown as { hold: () => void }).hold());
      await other.getByRole('button', { name: t('consent.withdraw') }).click();
      await other
        .getByRole('dialog')
        .getByRole('button', { name: t('memory.withdrawConfirm') })
        .click();
      await expect(notice(other)).toHaveText(t('memory.withdrawn'));
      await saveNote(other, locale, note);
      const isKnown = page.waitForResponse(
        async (response) =>
          response.url().endsWith('/api/v1/library') && (await response.text()).includes(note),
      );
      await allow(other, locale);
      await isKnown;
      // Until the answer has gone through the queue of this tab.
      await page.waitForTimeout(500);
      await expect(page.getByText(note)).toHaveCount(0);
    };
    const draw = () => page.evaluate(() => (globalThis as unknown as { draw: () => void }).draw());

    await page.getByLabel(t('note.label')).fill('Di bawah izin lama');
    await renewUnseen('Izin kedua');
    await page.getByRole('button', { name: t('note.save') }).click();
    await draw();
    await expect(notice(page)).toHaveText(t('memory.changed'));
    await expect(page.getByLabel(t('note.label'))).toHaveValue('Di bawah izin lama');

    await page.getByRole('button', { name: t('consent.withdraw') }).click();
    await renewUnseen('Izin ketiga');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: t('memory.withdrawConfirm') })
      .click();
    await draw();
    await expect(notice(page)).toHaveText(t('memory.changed'));
    await expect(page.getByText('Izin ketiga')).toBeVisible();

    await openTask(page, locale);
    await page.getByRole('checkbox', { name: t('context.useProject') }).check();
    await page.getByRole('textbox', { name: words.prompt }).fill('Apa izin saya?');
    await expect(page.locator('.composer .estimate')).toContainText(/\d/);
    await renewUnseen('Izin keempat');
    await page.getByRole('button', { name: words.run }).click();
    await draw();
    await expect(notice(page)).toHaveText(t('memory.changed'));
    const library = (await (await page.request.get('/api/v1/library')).json()) as object;
    expect(library).toMatchObject({ notes: [{ text: 'Izin keempat' }] });
    const { runs } = (await (await page.request.get('/api/v1/me/data')).json()) as {
      runs: unknown[];
    };
    expect(runs).toEqual([]);
  });

  test(`no file arrives after the session has ended (${locale})`, async ({ page, server }) => {
    await enter(page, server, { locale });
    await fill(page, locale);
    const { promise: isReleased, resolve: release } = Promise.withResolvers<undefined>();
    const isAsked = page.waitForRequest('**/files/*/download');
    await page.route('**/files/*/download', async (route) => {
      const response = await route.fetch();
      await isReleased;
      // The page may have given up the request.
      await route.fulfill({ response }).catch(() => undefined);
    });
    const downloads: string[] = [];
    page.on('download', (download) => downloads.push(download.suggestedFilename()));
    const button = page.getByRole('button', { name: t('file.download', { name: FILE.name }) });
    await button.click();
    await isAsked;
    await page.context().clearCookies();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(button).toHaveCount(0);
    release(undefined);
    await page.waitForTimeout(500);
    expect(downloads).toEqual([]);
  });

  test(`an answer says what is only a part, unused or deleted (${locale})`, async ({
    page,
    server,
  }) => {
    await enter(page, server, { locale });
    const address = await fill(page, locale);
    await choose(page, locale, [textFile('panjang.md', 'Kopi susu dan gula aren. '.repeat(1000))]);
    await expect(uploads(page, locale)).toContainText(t('file.stored'));
    await openTask(page, locale);
    const used = page.locator('.message .used-context');
    await page.getByRole('checkbox', { name: 'panjang.md' }).check();
    await startTask(page, locale, 'Halo');
    await expect(notice(page)).toHaveText(words.completed);
    await expect(used.getByRole('listitem')).toHaveText([
      `${t('context.file', { name: 'panjang.md' })} (${t('context.partial')})`,
    ]);
    await page.getByRole('checkbox', { name: 'panjang.md' }).uncheck();
    await page.getByRole('checkbox', { name: t('context.useProject') }).check();
    await startTask(page, locale, 'Zebra');
    await expect(page.getByText(t('context.none'))).toBeVisible();
    await startTask(page, locale, 'Menu laku');
    await expect(used).toHaveCount(2);
    await expect(used.last()).toContainText(t('context.note', { text: NOTE }));

    await page.goto(`/${address}`);
    await page.getByRole('button', { name: t('consent.withdraw') }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: t('memory.withdrawConfirm') }).click();
    await expect(notice(page)).toHaveText(t('memory.withdrawn'));
    await page.locator('.panel .conversation-list a').first().click();
    await expect(used.first()).toContainText(t('context.fileGone'));
    await expect(used.last()).toContainText(t('context.noteGone'));
    await expect(used.last()).not.toContainText('Kopi');
  });

  test(`a project comes back if the server refuses its deletion (${locale})`, async ({
    page,
    server,
  }) => {
    await enter(page, server, { locale });
    const address = await fill(page, locale);
    await openTask(page, locale);
    await startTask(page, locale, 'Halo');
    await expect(notice(page)).toHaveText(words.completed);
    await page.goto(`/${address}`);
    await page.route('**/api/v1/projects/*', (route) =>
      route.fulfill({
        status: 403,
        json: {
          code: 'FORBIDDEN',
          humanMessage: 'Refused by the test',
          requestId: crypto.randomUUID(),
          retryable: false,
          details: {},
        },
      }),
    );
    await page.getByRole('button', { name: t('project.delete', { name: PROJECT }) }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: t('project.deleteConfirm') })
      .click();
    await expect(page.locator('.service-state')).toContainText(
      t('memory.deletionRefused', { name: PROJECT }),
    );
    await page.goto(`/${address}`);
    await expect(page.locator('.panel .conversation-list li')).toHaveCount(1);
    await expect(page.locator('.note-text')).toHaveText([NOTE, FILE.name]);
  });

  test(`says what a withdrawal and a deletion remove (${locale})`, async ({ page, server }) => {
    await enter(page, server, { locale });
    const address = await fill(page, locale);
    await openTask(page, locale);
    await startTask(page, locale, 'Halo');
    await expect(notice(page)).toHaveText(words.completed);
    const dialog = page.getByRole('dialog');

    await page.goto('/#settings');
    await expectAccessible(page, 'settings');
    await page.getByRole('button', { name: t('consent.withdraw') }).click();
    await expect(dialog).toContainText(t('memory.withdrawBody', { notes: 1, files: 1 }));
    await expect(dialog).toContainText(t('memory.answersStay'));
    await expectAccessible(page, 'withdrawal');
    await page.keyboard.press('Escape');

    await page.goto(`/${address}`);
    await page.getByRole('button', { name: t('project.delete', { name: PROJECT }) }).click();
    await expect(dialog).toContainText(
      t('memory.projectDelete', { notes: 1, files: 1, conversations: 1 }),
    );
    await expect(dialog).toContainText(t('memory.projectDeleteMore'));
    await dialog.getByRole('button', { name: t('project.deleteConfirm') }).click();
    await expect(notice(page)).toHaveText(t('project.deleted'));
    await expect(page.getByText(t('project.empty'))).toBeVisible();
    await page.goto('/#conversations');
    await expect(page.getByText(t('empty.history'))).toBeVisible();
    // The consent is not part of the project.
    await page.goto('/#settings');
    await page.getByRole('button', { name: t('consent.withdraw') }).click();
    await expect(dialog).toContainText(t('memory.withdrawBody', { notes: 0, files: 0 }));
    await dialog.getByRole('button', { name: t('memory.withdrawConfirm') }).click();
    await expect(notice(page)).toHaveText(t('memory.withdrawn'));
    await expect(page.getByText(t('memory.statusOff'))).toBeVisible();
  });

  test(`finishes the deletion of a project after the page was closed (${locale})`, async ({
    page,
    server,
  }) => {
    await enter(page, server, { locale });
    const address = await fill(page, locale);
    await openTask(page, locale);
    await startTask(page, locale, 'Halo');
    await expect(notice(page)).toHaveText(words.completed);
    await page.goto('/#chat/new');
    await startTask(page, locale, 'Di luar proyek');
    await expect(notice(page)).toHaveText(words.completed);
    await page.goto(`/${address}`);
    // The server deletes the project, but the page never hears of it.
    await page.context().route('**/api/v1/projects/*', async (route) => {
      if (route.request().method() === 'DELETE') await route.fetch();
      await route.abort();
    });
    await page.getByRole('button', { name: t('project.delete', { name: PROJECT }) }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: t('project.deleteConfirm') })
      .click();
    await expect(page.locator('.service-state')).toContainText(PROJECT, { timeout: 15_000 });
    await expect(page.locator('.service-state')).toContainText(
      t('memory.deletionWaiting', { name: PROJECT }),
    );
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('nav.projects'));
    const context = page.context();
    const later = await context.newPage();
    await page.close();
    await context.unroute('**/api/v1/projects/*');
    await later.goto('/#conversations');
    await expect(later.locator('main .conversation-list li')).toHaveCount(1);
    await expect(later.locator('main .conversation-list')).toContainText('Di luar proyek');
    await expect(later.locator('.service-state')).toBeEmpty();
    await later.goto('/#projects');
    await expect(later.getByText(t('project.empty'))).toBeVisible();
  });

  test(`the export has the new data, and the account takes it away (${locale})`, async ({
    page,
    server,
  }) => {
    await enter(page, server, { locale });
    await fill(page, locale);
    await page.goto('/#account');
    await expect(page.getByText(t('server.exportBody'))).toBeVisible();
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: words.exportData }).click();
    const data = JSON.parse(readFileSync(await (await downloading).path(), 'utf8')) as {
      server: { notes: { text: string }[]; files: { contentBase64: string }[] };
      browser: object;
    };
    expect(data.server.notes.map((note) => note.text)).toEqual([NOTE]);
    expect(Buffer.from(data.server.files[0]?.contentBase64 ?? '', 'base64')).toEqual(FILE.buffer);
    expect(data.browser).not.toHaveProperty('notes');
    await page.getByRole('button', { name: words.deleteAccount }).click();
    await page.getByRole('dialog').getByRole('button', { name: words.deleteAccount }).click();
    await expect(page.getByText(words.deleted)).toBeVisible();
    expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
  });

  for (const [size, viewport] of [
    ['a phone', { width: 390, height: 844 }],
    // What a window of 1280 by 720 has left at a zoom of 200%.
    ['a zoom of 200%', { width: 640, height: 360 }],
  ] as const) {
    test(`projects and files fit ${size} (${locale})`, async ({ page, server }) => {
      await page.setViewportSize(viewport);
      await enter(page, server, { locale });
      await addProject(page, locale, 'Proyek'.repeat(20));
      await saveNote(page, locale, 'Catatan'.repeat(20));
      expect(await findClipped(page), 'consent').toEqual([]);
      await allow(page, locale);
      await expect(notice(page)).toHaveText(t('note.saved'));
      await choose(page, locale, [
        textFile(`${'berkas'.repeat(20)}.txt`, 'Isi'),
        textFile(`${'gambar'.repeat(20)}.png`, 'x'),
        textFile('latin.txt', '\0'),
      ]);
      await expect(page.getByText(t('file.result', { stored: 1, failed: 2 }))).toBeVisible();
      expect(await findClipped(page), 'project').toEqual([]);
      await openTask(page, locale);
      await page.getByRole('checkbox').first().check();
      await page.getByRole('checkbox').last().check();
      expect(await findClipped(page), 'task').toEqual([]);
      await startTask(page, locale, 'Apa isi catatan?');
      await expect(notice(page)).toHaveText(words.completed);
      await expect(page.locator('.used-context').first()).toBeVisible();
      expect(await findClipped(page), 'answer').toEqual([]);
      await page.goto('/#settings');
      await page.getByRole('button', { name: t('consent.withdraw') }).click();
      expect(await findClipped(page), 'withdrawal').toEqual([]);
    });
  }
}
