import { expect, test as base, type Page } from '@playwright/test';

/** Records every request and socket that leaves this computer, and fails the test if any does. */
export const test = base.extend<{ noOutbound: undefined }>({
  noOutbound: [
    async ({ context }, use) => {
      const outbound: string[] = [];
      const record = (address: string): void => {
        const url = new URL(address);
        if (/^(?:https?|wss?):$/.test(url.protocol) && url.hostname !== '127.0.0.1') {
          outbound.push(url.host);
        }
      };
      context.on('request', (request) => record(request.url()));
      context.on('page', (page) => page.on('websocket', (socket) => record(socket.url())));
      await use(undefined);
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

/** Works in both languages, because Enter runs the task. */
export const startTask = async (page: Page, prompt: string): Promise<void> => {
  await page.getByRole('textbox').fill(prompt);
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
