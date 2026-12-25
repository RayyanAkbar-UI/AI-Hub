import { createTranslator } from '@ai-hub/i18n';
import type { Locator, Page } from '@playwright/test';
import { expect, notice, text, type Locale } from './fixtures.ts';

export const PROJECT = '<b>Kedai</b> & Kawan';
export const NOTE = '<img src=x onerror="document.title=1"> Kopi susu paling laku';
export const FILE = {
  name: "harga & 'menu' {x}.csv",
  mimeType: 'text/csv',
  buffer: Buffer.from('<script>document.title = 1</script>\nkopi,18000\n'),
};

/** The words of the page. `memory.*` stands where the demo speaks of its own storage. */
export const wordsOf = (locale: Locale) => {
  const t = createTranslator(locale);
  return { t, ...text[locale] };
};

export const addProject = async (page: Page, locale: Locale, title = PROJECT): Promise<string> => {
  const { t } = wordsOf(locale);
  await page.goto('/#projects');
  await page.getByLabel(t('project.name')).fill(title);
  await page.getByRole('button', { name: t('project.create') }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  return new URL(page.url()).hash;
};
export const saveNote = async (page: Page, locale: Locale, note: string): Promise<void> => {
  const { t } = wordsOf(locale);
  await page.getByLabel(t('note.label')).fill(note);
  await page.getByRole('button', { name: t('note.save') }).click();
};
export const allow = (page: Page, locale: Locale): Promise<void> =>
  page
    .getByRole('dialog')
    .getByRole('button', { name: wordsOf(locale).t('memory.allow') })
    .click();
/** Chooses files as a person does, in the dialog that the button opens. */
export const choose = async (
  page: Page,
  locale: Locale,
  files: { name: string; mimeType: string; buffer: Buffer }[],
): Promise<void> => {
  const opening = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: wordsOf(locale).t('file.choose'), exact: true }).click();
  await (await opening).setFiles(files);
};
export const uploads = (page: Page, locale: Locale): Locator =>
  page.getByRole('list', { name: wordsOf(locale).t('file.unsentTitle') });
export const textFile = (name: string, content: string) => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(content),
});
/** A project with a note and a file, stored with consent. */
export const fill = async (page: Page, locale: Locale): Promise<string> => {
  const { t } = wordsOf(locale);
  const address = await addProject(page, locale);
  await saveNote(page, locale, NOTE);
  await allow(page, locale);
  await expect(notice(page)).toHaveText(t('note.saved'));
  await choose(page, locale, [FILE]);
  await expect(page.getByText(t('file.result', { stored: 1, failed: 0 }))).toBeVisible();
  return address;
};
export const openTask = async (page: Page, locale: Locale): Promise<void> => {
  const { t, prompt } = wordsOf(locale);
  await page.getByRole('link', { name: t('project.newTask') }).click();
  await expect(page.getByRole('textbox', { name: prompt })).toBeVisible();
};
/** A tab that hears nothing of the others, as if it slept. */
export const openOldTab = async (page: Page, address: string): Promise<Page> => {
  const old = await page.context().newPage();
  await old.addInitScript(() => Object.assign(globalThis, { BroadcastChannel: undefined }));
  await old.goto(`/${address}`);
  await expect(old.locator('.credits')).toBeVisible();
  return old;
};

/** Presses Tab until this control has the focus. */
export const tabTo = async (page: Page, target: Locator): Promise<void> => {
  for (let presses = 0; presses < 100; presses += 1) {
    if (await target.evaluateAll((all) => all.includes(document.activeElement as HTMLElement))) {
      return;
    }
    await page.keyboard.press('Tab');
  }
  throw new Error('No key press leads to this control');
};
