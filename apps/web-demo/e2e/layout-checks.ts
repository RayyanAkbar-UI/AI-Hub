import type { Page } from '@playwright/test';
import { expect, runTask, VIEWS } from './fixtures.ts';

/** Text or controls that reach past the window, or do not fit their own box. */
const findClipped = (page: Page): Promise<string[]> =>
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
    await page.goto(`/${view}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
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
