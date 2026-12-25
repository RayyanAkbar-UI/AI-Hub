import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      '{packages,apps,workers}/*/test/**/*.test.ts',
      'scripts/**/*.test.ts',
      'tests/integration/**/*.{test,spec}.{ts,tsx}',
    ],
    environment: 'node',
    // Every test file runs with outbound network access blocked.
    setupFiles: ['./packages/config/src/vitest-setup.ts'],
    restoreMocks: true,
  },
});
