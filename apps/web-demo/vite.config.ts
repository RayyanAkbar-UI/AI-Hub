import { parseRuntimeConfig } from '@ai-hub/config';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { contentSecurityPolicy, offlineWorker } from './build/plugins.ts';

export default defineConfig(({ mode }) => {
  // Only these two names are read. The rest of the environment never reaches the client.
  const env = loadEnv(mode, import.meta.dirname, ['AI_HUB_MODE', 'AI_HUB_LIVE_ENABLED']);
  const input = {
    AI_HUB_MODE: env.AI_HUB_MODE,
    AI_HUB_LIVE_ENABLED: env.AI_HUB_LIVE_ENABLED,
  };
  // Throws, and so stops the dev server or build, on anything except mock mode.
  parseRuntimeConfig(input);

  return {
    base: './',
    // An empty prefix list is not allowed, so use one that no variable should have.
    envPrefix: 'AI_HUB_PUBLIC_',
    define: { __AI_HUB_CONFIG__: JSON.stringify(input) },
    plugins: [react(), contentSecurityPolicy(), offlineWorker()],
    build: { target: 'es2023', assetsInlineLimit: 0 },
  };
});
