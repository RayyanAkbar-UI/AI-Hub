import { defineConfig, devices } from '@playwright/test';

/** Tests the production build, so the CSP and offline worker are included. */
export default defineConfig({
  projects: [
    { name: 'web-demo', testDir: './e2e' },
    // Owned by QA. The folder may be empty or missing.
    { name: 'qa', testDir: '../../tests/e2e' },
  ],
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  fullyParallel: true,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    ...devices['Desktop Chrome'],
    // An English device must still open in Indonesian.
    locale: 'en-US',
    timezoneId: 'America/New_York',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm build && pnpm preview',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
  },
});
