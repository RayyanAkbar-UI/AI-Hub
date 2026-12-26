import type { AiHubClient } from '@ai-hub/contracts';
import { installBrowserNetworkGuard, parseRuntimeConfig } from '@ai-hub/config';
import { createLocaleStore, createPreferenceStore, createTranslator } from '@ai-hub/i18n';
import {
  createBrowserTabSignal,
  createIndexedDbStateStore,
  createMockClient,
} from '@ai-hub/mock-client';
import { DEFAULT_THEME, parseTheme, THEME_STORAGE_KEY } from '@ai-hub/ui';
import '@ai-hub/ui/tokens.css';
// After the tokens, because it maps their font names to the bundled files.
import '@ai-hub/ui/fonts.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './app.css';
import { isDesktopApp } from './desktop.ts';
import {
  adoptPreferences,
  INTRO_STORAGE_KEY,
  parseIntro,
  PreferencesProvider,
} from './preferences.tsx';

/** The first screen waits this long for the stored state, so that no old language flashes. */
const FIRST_SCREEN_LIMIT_MS = 1_000;

const stores = {
  locale: createLocaleStore(() => localStorage),
  theme: createPreferenceStore({
    storage: () => localStorage,
    key: THEME_STORAGE_KEY,
    parse: parseTheme,
    fallback: DEFAULT_THEME,
  }),
  intro: createPreferenceStore({
    storage: () => localStorage,
    key: INTRO_STORAGE_KEY,
    parse: parseIntro,
    fallback: 'pending',
  }),
};

/** Reads the global late, so blocked storage is reported on the screen and not as a failed start. */
const storage = {
  open: (name: string, version?: number) => indexedDB.open(name, version),
} as IDBFactory;

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

const adoptStoredPreferences = async (client: AiHubClient): Promise<void> => {
  const state = await Promise.race([
    // The app reads the state again and reports a failure itself.
    client.loadState().catch(() => undefined),
    new Promise<undefined>((resolve) => setTimeout(resolve, FIRST_SCREEN_LIMIT_MS, undefined)),
  ]);
  if (state) adoptPreferences(stores, state);
};

const start = async (root: HTMLElement): Promise<void> => {
  // Checked again here, in case the build was configured by something else.
  parseRuntimeConfig(__AI_HUB_CONFIG__);
  installBrowserNetworkGuard(globalThis);

  const client = createMockClient({
    store: createIndexedDbStateStore(storage, {
      onUpgrade: (state) => {
        stores.locale.migrate(state);
        stores.theme.migrate(state);
        stores.intro.migrate(state);
      },
    }),
    signal: createBrowserTabSignal(window),
  });
  await adoptStoredPreferences(client);
  createRoot(root).render(
    <StrictMode>
      <PreferencesProvider stores={stores}>
        <App client={client} costOf={client.costOf} />
      </PreferencesProvider>
    </StrictMode>,
  );

  // The Windows app has all files on disk and would only keep an old copy of them.
  if (import.meta.env.PROD && 'serviceWorker' in navigator && !isDesktopApp()) {
    // Offline support is optional: the app works without it while the page is open.
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  }
};

start(container).catch((error: unknown) => {
  console.error(error);
  container.role = 'alert';
  container.textContent = createTranslator(stores.locale.get())('error.startup');
});
