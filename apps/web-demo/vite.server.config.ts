import { loadConfigInput } from '@ai-hub/config/env-files';
import react from '@vitejs/plugin-react';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import { contentSecurityPolicy, SERVER_PAGE_POLICY } from './build/plugins.ts';

/**
 * The page that the local server delivers. The server reads the result once at its start, so it
 * must be started again after a build. See ADR-014.
 */
export default defineConfig(() => {
  // The same check as for the demo: anything except mock mode stops the build.
  const input = loadConfigInput({
    rootDirectory: join(import.meta.dirname, '../..'),
    appDirectory: import.meta.dirname,
    processEnv: process.env,
  });

  return {
    root: join(import.meta.dirname, 'server'),
    publicDir: join(import.meta.dirname, 'public'),
    base: './',
    envDir: false as const,
    envPrefix: 'AI_HUB_PUBLIC_',
    define: { __AI_HUB_CONFIG__: JSON.stringify(input) },
    // No offline worker: an old page must never stand in front of a new server.
    plugins: [react(), contentSecurityPolicy(SERVER_PAGE_POLICY)],
    build: {
      target: 'es2023',
      outDir: join(import.meta.dirname, '../api/dist/page'),
      emptyOutDir: true,
      // The server delivers no WebP files, so the logo becomes part of the script.
      assetsInlineLimit: (path: string) => path.endsWith('.webp'),
    },
  };
});
