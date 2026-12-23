import { defineConfig } from '@playwright/test';

/**
 * Tests the installed app on Windows. It installs and removes the app and blocks its network
 * access, so run it only on a computer that is thrown away afterwards, such as a CI machine.
 */
export default defineConfig({
  testDir: './e2e',
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 1,
  // Each step continues from the state that the one before it left on the computer.
  fullyParallel: false,
  maxFailures: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  outputDir: './test-results',
});
