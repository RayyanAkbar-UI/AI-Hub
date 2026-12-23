import { installBrowserNetworkGuard, parseRuntimeConfig } from '@ai-hub/config';
import { createLocaleStore, createPreferenceStore, createTranslator } from '@ai-hub/i18n';
import { createIndexedDbStateStore, createMockClient, MOCK_RUN_COST } from '@ai-hub/mock-client';
import { DEFAULT_THEME, parseTheme, THEME_STORAGE_KEY } from '@ai-hub/ui';
import '@ai-hub/ui/tokens.css';
// After the tokens, because it maps their font names to the bundled files.
import '@ai-hub/ui/fonts.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './app.css';
import { PreferencesProvider } from './preferences.tsx';

const stores = {
  locale: createLocaleStore(() => localStorage),
  theme: createPreferenceStore({
    storage: () => localStorage,
    key: THEME_STORAGE_KEY,
    parse: parseTheme,
    fallback: DEFAULT_THEME,
  }),
};

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

const start = (root: HTMLElement): void => {
  // Checked again here, in case the build was configured by something else.
  parseRuntimeConfig(__AI_HUB_CONFIG__);
  installBrowserNetworkGuard(globalThis);

  const client = createMockClient({ store: createIndexedDbStateStore(indexedDB) });
  createRoot(root).render(
    <StrictMode>
      <PreferencesProvider stores={stores}>
        <App client={client} estimatedCredits={MOCK_RUN_COST} />
      </PreferencesProvider>
    </StrictMode>,
  );

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    // Offline support is optional: the app works without it while the page is open.
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  }
};

try {
  start(container);
} catch (error) {
  console.error(error);
  container.role = 'alert';
  container.textContent = createTranslator(stores.locale.get())('error.startup');
}
