import type { Page } from '@playwright/test';
import { expect, openView, runTask, VIEWS } from './fixtures.ts';

/** Text or controls that reach past the window, or do not fit their own box. */
export const findClipped = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll('body *')]
      .filter(
        (element) =>
          !element.closest('.visually-hidden, .skip-link, dialog:not([open]), option, svg') &&
          // Titles are the person's own text and may be shortened. Names of icons are for readers.
          !element.closest('.conversation-list a, [data-open=false] .rail-label') &&
          element.checkVisibility() &&
          (element.getBoundingClientRect().right > innerWidth + 1 ||
            element.getBoundingClientRect().left < -1 ||
            (element.scrollWidth > element.clientWidth + 1 &&
              element.matches('button, span, a, p, h1, h2, label, legend, dd, dt'))) &&
          getComputedStyle(element).display !== 'inline',
      )
      .map((element) => element.outerHTML.slice(0, 120)),
  );

/** Words that stand on more than one line. Codes and other very long words have to break. */
export const findBrokenWords = (page: Page): Promise<string[]> =>
  page.locator('main').evaluate((main) => {
    const broken: string[] = [];
    const texts = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    for (let text = texts.nextNode(); text; text = texts.nextNode()) {
      const { parentElement } = text;
      if (!parentElement?.checkVisibility()) continue;
      if (parentElement.closest('.visually-hidden, .mono, option')) continue;
      // A line may end after a hyphen or a slash.
      for (const { 0: word, index } of (text.textContent ?? '').matchAll(/[^\s/-]+/g)) {
        const range = document.createRange();
        range.setStart(text, index);
        range.setEnd(text, index + word.length);
        const lines = new Set([...range.getClientRects()].map(({ top }) => Math.round(top)));
        if (word.length <= 24 && lines.size > 1) broken.push(word);
      }
    }
    return broken;
  });

/** Fills every kind of place that can hold a long text. */
const fillWithLongTexts = async (page: Page, locale: 'id' | 'en'): Promise<string> => {
  await runTask(page, locale, 'Kata'.repeat(60));
  const conversation = new URL(page.url()).hash;
  await page.goto('/#projects');
  await page.getByRole('textbox').fill('Proyek'.repeat(20));
  await page.getByRole('textbox').press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Proyek'.repeat(20));
  await page.getByRole('textbox').fill('Catatan'.repeat(20));
  await page
    .getByRole('button', { name: locale === 'id' ? 'Simpan catatan' : 'Save note' })
    .click();
  await page
    .getByRole('button', { name: locale === 'id' ? 'Setuju dan simpan' : 'Agree and save' })
    .click();
  await expect(page.locator('.note-text')).toBeVisible();
  return conversation;
};

/** Goes through the introduction and every view, starting from a first visit in this language. */
export const expectEveryViewToFit = async (page: Page, locale: 'id' | 'en'): Promise<void> => {
  for (const step of [1, 2, 3]) {
    await expect(page.locator('.introduction .helper').first()).toContainText(String(step));
    expect(await findClipped(page), `introduction ${step}`).toEqual([]);
    await page.locator('.introduction .button').first().click();
  }
  await page.getByRole('textbox').fill('');
  const conversation = await fillWithLongTexts(page, locale);
  const project = new URL(page.url()).hash;
  for (const view of [...VIEWS, conversation, project]) {
    await openView(page, view);
    expect(await findClipped(page), view).toEqual([]);
    const toggle = page.locator('.rail-toggle');
    if (!(await toggle.isVisible())) continue;
    await toggle.click();
    await expect(page.locator('.rail-label').first()).toBeVisible();
    expect(await findClipped(page), `${view} with the menu open`).toEqual([]);
    await toggle.click();
  }
  await page.goto('/#chat/new');
  for (const mode of ['AI Arena', 'AI Council']) {
    await page.getByRole('radio', { name: mode }).check();
    expect(await findClipped(page), mode).toEqual([]);
  }
};
