import { defineConfig, devices } from '@playwright/test';

const desktopChrome = devices['Desktop Chrome'];

/** Tests the production build, so the CSP and offline worker are included. */
export default defineConfig({
  projects: [
    { name: 'web-demo', testDir: './e2e', testIgnore: 'zoom.spec.ts', use: desktopChrome },
    // Owned by QA. The folder may be empty or missing.
    { name: 'qa', testDir: '../../tests/e2e', use: desktopChrome },
    // The page for the local server, delivered by a real server on a temporary database.
    { name: 'server', testDir: './e2e-server', use: desktopChrome },
    // The built browser extension in a profile of its own, with the page of the real server.
    { name: 'extension', testDir: '../extension/e2e' },
    // Without a device: its fixed window size and pixel ratio would replace the browser's zoom.
    { name: 'zoom', testDir: './e2e', testMatch: 'zoom.spec.ts' },
  ],
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  fullyParallel: true,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    // An English device must still open in Indonesian.
    locale: 'en-US',
    timezoneId: 'America/New_York',
    trace: 'retain-on-failure',
  },
  webServer: {
    command:
      'pnpm build && pnpm build:server && pnpm --filter @ai-hub/extension build && pnpm preview',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
  },
});
