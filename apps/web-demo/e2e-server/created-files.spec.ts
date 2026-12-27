import { MAX_UPLOAD_BYTES, type AccountExport } from '@ai-hub/contracts';
import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { findClipped } from '../e2e/layout-checks.ts';
import {
  enter,
  expect,
  expectAccessible,
  notice,
  startTask,
  test,
  type Locale,
} from './fixtures.ts';
import { addProject, allow, FILE, fill, NOTE, saveNote, tabTo, wordsOf } from './library.ts';

type Format = 'docx' | 'xlsx' | 'pptx' | 'pdf';

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const list = (page: Page, locale: Locale) =>
  page.getByRole('region', { name: wordsOf(locale).t('created.title') });
const spent = (locale: Locale): string => {
  const { t } = wordsOf(locale);
  return `${t('server.runCompleted')} ${t('server.runCredits', { used: 10, released: 0 })}`;
};
const chooseFormat = (page: Page, locale: Locale, format: Format) =>
  page.getByLabel(wordsOf(locale).t('composer.format')).selectOption(format);
/** Runs a task that creates a file, and returns the end of its answer. */
const create = async (page: Page, locale: Locale, format: Format, prompt = 'Buat laporan') => {
  await chooseFormat(page, locale, format);
  await startTask(page, locale, prompt);
  // A process of its own makes a real file, which a busy computer does not always do in 5 seconds.
  await expect(notice(page)).toHaveText(spent(locale), { timeout: 20_000 });
  return page.locator('.message-assistant').last();
};
const download = async (page: Page, press: () => Promise<void>): Promise<Buffer> => {
  const downloading = page.waitForEvent('download');
  await press();
  return readFileSync(await (await downloading).path());
};

for (const locale of ['id', 'en'] as const) {
  const words = wordsOf(locale);
  const { t } = words;

  test(`from a project to a created file and to the end of the account (${locale})`, async ({
    page,
    server,
  }) => {
    test.setTimeout(120_000);
    await enter(page, server, { locale });
    const project = await fill(page, locale);

    // What it costs stands there before the task.
    await page
      .getByRole('main')
      .getByRole('link', { name: t('nav.create') })
      .click();
    await expect(page.getByText(t('created.intro'))).toBeVisible();
    await expect(page.getByText(t('created.charge'))).toBeVisible();
    await expect(page.locator('.composer .estimate')).toContainText(words.balance(10));
    await expect(list(page, locale)).toContainText(t('created.empty'));
    await expectAccessible(page, 'before the task');

    // The task uses the note and the file.
    await page.getByRole('checkbox', { name: t('context.useProject') }).check();
    await page.getByRole('checkbox', { name: FILE.name }).check();
    const answer = await create(page, locale, 'docx', 'Buat laporan kopi susu');
    await expect(answer).toContainText(t('context.note', { text: NOTE }));
    await expect(answer).toContainText(t('context.file', { name: FILE.name }));
    await expect(answer.locator('.artifact')).toHaveCount(1);
    await expect(answer.locator('.artifact')).toContainText(t('format.docx'));
    await expect(answer.locator('.artifact')).toContainText(t('history.simulatedBadge'));
    await expect(answer.locator('.artifact')).toContainText(/\d kB/);
    await expect(page.locator('.credits')).toHaveText(words.balance(90));
    const name = (await answer.locator('.artifact-name').textContent()) ?? '';
    expect(name).toMatch(/\.docx$/);

    // Preview and download with the keyboard.
    await tabTo(page, answer.getByRole('button', { name: t('artifact.preview', { name }) }));
    await page.keyboard.press('Enter');
    const preview = answer.getByRole('region', { name: t('artifact.preview', { name }) });
    await expect(preview.getByRole('heading', { level: 3 })).toBeVisible();
    await expect(preview.getByRole('heading', { level: 4 }).first()).toBeVisible();
    await expect(preview.getByRole('table').first()).toBeVisible();
    await expect(preview.getByRole('listitem').first()).toBeVisible();
    await expect(answer).toContainText(t('created.previewNote'));
    await expect(answer).not.toContainText(t('created.previewPartial'));
    await expectAccessible(page, 'preview');
    await tabTo(page, preview);
    await page.keyboard.press('End');
    await expect.poll(() => preview.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    const button = answer.getByRole('button', { name: t('artifact.downloadNamed', { name }) });
    await tabTo(page, button);
    const bytes = await download(page, () => page.keyboard.press('Enter'));
    await expect(notice(page)).toHaveText(t('artifact.downloaded', { name }));

    // The other kinds of files.
    for (const format of ['xlsx', 'pptx', 'pdf'] as const) {
      const tile = (await create(page, locale, format)).locator('.artifact');
      await expect(tile).toContainText(t(`format.${format}`));
      await tile.getByRole('button').first().click();
      await expect(tile.getByRole('region').getByRole('heading').first()).toBeVisible();
      const parts = ({ xlsx: 'created.sheets', pptx: 'created.slides', pdf: null } as const)[
        format
      ];
      if (parts) await expect(tile.getByRole('region')).toContainText(t(parts));
      await expectAccessible(page, format);
      await tile.getByRole('button').first().click();
    }
    await expect(list(page, locale).getByRole('listitem')).toHaveCount(4);

    // The answer stays without its file, also after a reload.
    const first = page.locator('.message-assistant').first();
    await tabTo(page, first.getByRole('button', { name: t('file.delete', { name }) }));
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(name);
    await expect(dialog).toContainText(t('created.deleteBody'));
    await expectAccessible(page, 'question');
    await page.keyboard.press('Escape');
    await expect(first.locator('.artifact')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await tabTo(page, dialog.getByRole('button', { name: t('file.deleteConfirm') }));
    await page.keyboard.press('Enter');
    await expect(notice(page)).toHaveText(t('file.deleted'));
    await expect(first).toContainText(t('created.deleted'));
    await expect(first.getByText(t('created.deleted'))).toBeVisible();
    await expect(first.locator('div:focus')).toHaveText(t('created.deleted'));
    await page.reload();
    await expect(first).toContainText(t('created.deleted'));
    await expect(list(page, locale).getByRole('listitem')).toHaveCount(3);

    // A withdrawal takes the note and the upload. It leaves the created files and says so.
    await page.goto(`/${project}`);
    await page.getByRole('button', { name: t('consent.withdraw') }).click();
    await expect(dialog).toContainText(t('created.stay'));
    await dialog.getByRole('button', { name: t('memory.withdrawConfirm') }).click();
    await expect(notice(page)).toHaveText(t('memory.withdrawn'));
    await page.goto('/#documents');
    await expect(list(page, locale).getByRole('listitem')).toHaveCount(3);

    // The export has every file that is left, with the bytes that the server has checked.
    await page.goto('/#account');
    const exported = await download(page, () =>
      page.getByRole('button', { name: words.exportData }).click(),
    );
    const { server: data } = JSON.parse(exported.toString()) as { server: AccountExport };
    expect(data.files).toEqual([]);
    expect(data.artifacts.map(({ artifact }) => artifact.extension).toSorted()).toEqual([
      'pdf',
      'pptx',
      'xlsx',
    ]);
    for (const { artifact, contentBase64 } of data.artifacts) {
      expect(sha256(Buffer.from(contentBase64, 'base64'))).toBe(artifact.sha256);
    }
    const delivered = data.runs
      .flatMap(({ events }) => events)
      .flatMap((event) => (event.kind === 'artifact.ready' ? [event.payload.artifact] : []));
    expect(delivered.find(({ extension }) => extension === 'docx')?.sha256).toBe(sha256(bytes));

    await page.getByRole('button', { name: words.deleteAccount }).click();
    await dialog.getByRole('button', { name: words.deleteAccount }).click();
    await expect(page.getByText(words.deleted)).toBeVisible();
    expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
  });

  test(`a stopped task costs nothing and leaves no file (${locale})`, async ({ page, server }) => {
    await enter(page, server, { locale });
    await page.goto('/#documents');
    await startTask(page, locale, 'hang');
    await expect(page.locator('.credits')).toHaveText(words.balance(90));
    await page.getByRole('button', { name: words.stop, exact: true }).click();
    await expect(notice(page)).toHaveText(
      `${t('server.runStopped')} ${t('server.runCredits', { used: 0, released: 10 })}`,
    );
    await expect(page.locator('.credits')).toHaveText(words.balance(100));
    await expect(list(page, locale)).toContainText(t('created.empty'));
  });

  test(`says that room is missing, and not credits (${locale})`, async ({ page, server }) => {
    test.setTimeout(90_000);
    await enter(page, server, { locale });
    const address = await addProject(page, locale, 'Penuh');
    await saveNote(page, locale, 'Catatan');
    await allow(page, locale);
    await expect(notice(page)).toHaveText(t('note.saved'));
    // Fills the space to the last byte, faster than a person.
    await page.evaluate(
      async ({ projectId, contentBase64 }) => {
        const { epoch } = (await (await fetch('/api/v1/me')).json()) as { epoch: string };
        for (let index = 0; index < 20; index += 1) {
          const { ok, status } = await fetch(`/api/v1/projects/${projectId}/files`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              id: crypto.randomUUID(),
              name: `besar-${index}.txt`,
              contentBase64,
              memoryRevision: 1,
              epoch,
            }),
          });
          if (!ok) throw new Error(`Refused with ${status}`);
        }
      },
      {
        projectId: address.split('/').at(-1) ?? '',
        contentBase64: Buffer.alloc(MAX_UPLOAD_BYTES, 'x').toString('base64'),
      },
    );

    // This page does not know it yet, so the task is refused by the server.
    await page.goto('/#documents');
    await expect(page.getByText(t('created.spaceFull'))).toHaveCount(0);
    await startTask(page, locale, 'Buat laporan');
    await expect(notice(page)).toHaveText(
      `${t('created.storeFull')} ${t('server.runCredits', { used: 0, released: 10 })}`,
    );
    await expect(notice(page)).not.toContainText(words.t('server.limitReached'));
    // Now it does, and says so before the next task.
    await expect(page.getByText(t('created.spaceFull'))).toBeVisible();
    await expectAccessible(page, 'full');

    await page.goto(`/${address}`);
    await expect(page.locator('.drop-zone')).toContainText(
      t('memory.space', { used: '20 MB', limit: '20 MB' }),
    );
    await page.getByRole('button', { name: t('file.delete', { name: 'besar-0.txt' }) }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: t('file.deleteConfirm') }).click();
    await expect(notice(page)).toHaveText(t('file.deleted'));
    await page.goto('/#documents');
    await expect(page.getByText(t('created.spaceFull'))).toHaveCount(0);
    await create(page, locale, 'pdf');
  });

  test(`another tab follows, and a failed preview says so (${locale})`, async ({
    page,
    context,
    server,
  }) => {
    await enter(page, server, { locale });
    const other = await context.newPage();
    await other.goto('/#documents');
    await expect(list(other, locale)).toContainText(t('created.empty'));
    await page.goto('/#documents');
    const answer = await create(page, locale, 'xlsx');
    const tile = list(other, locale).getByRole('listitem');
    await expect(tile).toHaveCount(1);

    await other.route('**/preview', (route) => route.abort());
    await tile.getByRole('button').first().click();
    await expect(tile).toContainText(t('created.previewFailed'), { timeout: 15_000 });
    await other.unroute('**/preview');
    await tile.getByRole('button').first().click();
    await tile.getByRole('button').first().click();
    await expect(tile.getByRole('table').first()).toBeVisible();

    await tile.getByRole('button').last().click();
    await other
      .getByRole('dialog')
      .getByRole('button', { name: t('file.deleteConfirm') })
      .click();
    await expect(tile).toHaveCount(0);
    await expect(list(other, locale).getByRole('heading')).toBeFocused();
    await expect(answer).toContainText(t('created.deleted'));
  });

  test(`another tab never calls a new file deleted (${locale})`, async ({
    page,
    context,
    server,
  }) => {
    await enter(page, server, { locale });
    await page.goto('/#documents');
    await create(page, locale, 'docx', 'Halo');
    const other = await context.newPage();
    await other.goto(page.url());
    const answers = other.locator('.message-assistant');
    await expect(
      answers
        .last()
        .getByRole('button', { name: /laporan|report/i })
        .first(),
    ).toBeVisible();
    // Counts every moment in which the page says it, however short.
    await other.evaluate((words) => {
      const watch = (): void => {
        if (document.body.textContent.includes(words)) document.body.dataset['said'] = 'yes';
      };
      new MutationObserver(watch).observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }, t('created.deleted'));

    await other.route('**/api/v1/library', (route) => route.abort());
    const answer = await create(page, locale, 'pdf', 'Sekali lagi');
    await expect(answers).toHaveCount(2);
    await expect(answers.last()).toContainText(t('created.unconfirmed'));
    await expectAccessible(other, 'an answer whose file is not loaded');
    await other.unroute('**/api/v1/library');
    await expect(answers.last()).toContainText(t('created.origin'), { timeout: 30_000 });
    expect(await other.evaluate(() => document.body.dataset['said'])).toBeUndefined();

    await answer
      .getByRole('button', { name: /^(Hapus|Delete)/ })
      .last()
      .click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: t('file.deleteConfirm') })
      .click();
    await expect(answer).toContainText(t('created.deleted'));
    await expect(answers.last()).toContainText(t('created.deleted'));
    await expect(answers.first()).toContainText(t('created.origin'));
  });

  for (const [size, viewport] of [
    ['a phone', { width: 390, height: 844 }],
    // What a window of 1280 by 720 has left at a zoom of 200%.
    ['a zoom of 200%', { width: 640, height: 360 }],
  ] as const) {
    test(`created files fit ${size}, in both themes (${locale})`, async ({ page, server }) => {
      await page.setViewportSize(viewport);
      await enter(page, server, { locale });
      await page.goto('/#documents');
      const answer = await create(page, locale, 'xlsx');
      expect(await findClipped(page), 'answer').toEqual([]);
      await answer.locator('.artifact').getByRole('button').first().click();
      const preview = answer.locator('.preview-content');
      await expect(preview.getByRole('table').first()).toBeVisible();
      // Only the preview itself scrolls to the side.
      const width = () => page.evaluate(() => document.documentElement.scrollWidth);
      expect(await width()).toBeLessThanOrEqual(viewport.width);
      await answer.locator('.artifact').getByRole('button').last().click();
      expect(await width()).toBeLessThanOrEqual(viewport.width);
      await page.keyboard.press('Escape');

      // In the other theme and language.
      await page.goto('/#settings');
      await page
        .getByRole('radio', { name: t('settings.themeLight') })
        .last()
        .check();
      await page
        .getByRole('main')
        .getByRole('radio', { name: locale === 'id' ? 'English' : 'Bahasa Indonesia' })
        .check();
      await page.goBack();
      const { t: translated } = wordsOf(locale === 'id' ? 'en' : 'id');
      const tile = page.locator('.created-files .artifact');
      await expect(tile).toContainText(translated('created.origin'));
      await tile.getByRole('button').first().click();
      await expect(tile.getByRole('table').first()).toBeVisible();
      await expectAccessible(page, 'light');
    });
  }
}
