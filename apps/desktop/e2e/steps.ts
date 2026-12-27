import type { Translate } from '@ai-hub/i18n';
import { expect, type Page } from '@playwright/test';

/** What a person does in the app, also in the one of Phase 1. */

export const status = (page: Page) => page.getByRole('status');
export const show = (page: Page, view: string) =>
  page.evaluate((hash) => {
    location.hash = hash;
  }, view);
export const runTask = async (page: Page, t: Translate, prompt: string) => {
  await page.getByRole('textbox', { name: t('composer.promptLabel') }).fill(prompt);
  // A start before the cost is shown would ask for a second one.
  await expect(page.locator('.composer .estimate')).toContainText(/\d/);
  await page.getByRole('button', { name: t('run.start') }).click();
  await expect(status(page)).toHaveText(/^(?:Simulasi selesai|Simulation complete)\./);
};

export const expectFirstLaunch = async (page: Page) => {
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('.introduction')).toBeVisible();
  await expect(page.locator('.message-user')).toHaveCount(0);
};

export const skipIntroduction = async (page: Page, t: Translate) => {
  await page.getByRole('button', { name: t('onboarding.next'), exact: true }).click();
  await page.getByRole('button', { name: t('onboarding.skip'), exact: true }).click();
  await expect(page.locator('.introduction')).toHaveCount(0);
};
