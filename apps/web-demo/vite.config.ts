import { loadConfigInput } from '@ai-hub/config/env-files';
import react from '@vitejs/plugin-react';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import { contentSecurityPolicy, offlineWorker } from './build/plugins.ts';

export default defineConfig(() => {
  // Throws, and so stops build, dev and preview, on anything except mock mode. Only two
  // named settings are read. The rest of the environment never reaches the client.
  const input = loadConfigInput({
    rootDirectory: join(import.meta.dirname, '../..'),
    appDirectory: import.meta.dirname,
    processEnv: process.env,
  });

  return {
    base: './',
    // Vite must not read .env files itself: loadConfigInput is the only reader.
    envDir: false as const,
    // An empty prefix list is not allowed, so use one that no variable should have.
    envPrefix: 'AI_HUB_PUBLIC_',
    define: { __AI_HUB_CONFIG__: JSON.stringify(input) },
    plugins: [react(), contentSecurityPolicy(), offlineWorker()],
    build: { target: 'es2023', assetsInlineLimit: 0 },
  };
});
