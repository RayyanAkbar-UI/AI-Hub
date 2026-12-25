import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { createManifest } from './manifest.ts';
import packageJson from './package.json' with { type: 'json' };

const read = (path: string): string => readFileSync(join(import.meta.dirname, path), 'utf8');

/** The files that are not part of a page. */
const extensionFiles = (): Plugin => ({
  name: 'ai-hub:extension-files',
  generateBundle() {
    const files = {
      'manifest.json': `${JSON.stringify(createManifest(packageJson.version), null, 2)}\n`,
      'README.md': read('README.md'),
      // Fonts and libraries of the extension are a part of what the web demo ships.
      'third-party-notices.txt': read('../web-demo/public/third-party-notices.txt'),
    };
    for (const [fileName, source] of Object.entries(files)) {
      this.emitFile({ type: 'asset', fileName, source });
    }
  },
});

export default defineConfig({
  root: join(import.meta.dirname, 'pages'),
  base: './',
  publicDir: false,
  // The extension has no settings, so nothing of the environment can reach it.
  envDir: false,
  envPrefix: 'AI_HUB_PUBLIC_',
  plugins: [extensionFiles()],
  build: {
    target: 'chrome132',
    outDir: join(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    assetsInlineLimit: 0,
    sourcemap: false,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: ['popup.html', 'access.html'].map((page) => join(import.meta.dirname, 'pages', page)),
    },
  },
});
