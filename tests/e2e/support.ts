import { expect, test as base, type Page } from '@playwright/test';

const isExternal = (url: URL): boolean =>
  /^(?:https?|wss?):$/.test(url.protocol) && url.hostname !== '127.0.0.1';

/**
 * Refuses and records every request and socket to another computer. Any entry left in
 * `outbound` fails the test, whatever else the test checks.
 */
export const test = base.extend<{ outbound: string[] }>({
  outbound: [
    async ({ context }, use) => {
      const outbound: string[] = [];
      await context.route(isExternal, async (route) => {
        outbound.push(new URL(route.request().url()).host);
        await route.abort();
      });
      await context.routeWebSocket(isExternal, async (socket) => {
        outbound.push(new URL(socket.url()).host);
        await socket.close();
      });
      await use(outbound);
      expect(outbound, 'outbound connections').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export const status = (page: Page) => page.getByRole('status');

export const openApp = async (page: Page): Promise<void> => {
  await page.goto('/');
  await expect(page.getByRole('textbox')).toBeVisible();
};

/**
 * Works in both languages, because Enter runs the task. It waits for the cost first, because a
 * start before that only shows the cost and asks for a second one.
 */
export const startTask = async (page: Page, prompt: string): Promise<void> => {
  await page.getByRole('textbox').fill(prompt);
  await expect(page.locator('.composer .estimate')).toHaveText(/^[^…]+$/);
  await page.getByRole('textbox').press('Enter');
};

export const runTask = async (page: Page, prompt: string): Promise<void> => {
  await startTask(page, prompt);
  await expect(status(page)).toHaveText(/^(?:Simulasi selesai|Simulation complete)/);
};

export const deleteData = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: 'Hapus data demo' }).click();
  await page.getByRole('button', { name: 'Hapus data', exact: true }).click();
  await expect(status(page)).toHaveText('Data demo telah dihapus.');
};
