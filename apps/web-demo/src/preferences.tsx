import type { Locale } from '@ai-hub/contracts';
import { createTranslator, type PreferenceStore, type Translate } from '@ai-hub/i18n';
import type { Theme } from '@ai-hub/ui';
import {
  createContext,
  use,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

export interface PreferenceStores {
  readonly locale: PreferenceStore<Locale>;
  readonly theme: PreferenceStore<Theme>;
}

interface Preferences {
  readonly locale: Locale;
  readonly theme: Theme;
  readonly t: Translate;
  readonly setLocale: (locale: Locale) => void;
  readonly setTheme: (theme: Theme) => void;
  readonly resetPreferences: () => void;
}

const PreferencesContext = createContext<Preferences | null>(null);

export const PreferencesProvider = ({
  stores,
  children,
}: {
  readonly stores: PreferenceStores;
  readonly children: ReactNode;
}) => {
  const locale = useSyncExternalStore(stores.locale.subscribe, stores.locale.get);
  const theme = useSyncExternalStore(stores.theme.subscribe, stores.theme.get);

  const value = useMemo<Preferences>(
    () => ({
      locale,
      theme,
      t: createTranslator(locale),
      setLocale: stores.locale.set,
      setTheme: stores.theme.set,
      resetPreferences: () => {
        stores.locale.reset();
        stores.theme.reset();
      },
    }),
    [locale, theme, stores],
  );

  useLayoutEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dataset.theme = theme;
    document.title = value.t('app.documentTitle');
  }, [locale, theme, value]);

  return <PreferencesContext value={value}>{children}</PreferencesContext>;
};

export const usePreferences = (): Preferences => {
  const value = use(PreferencesContext);
  if (!value) throw new Error('usePreferences needs a PreferencesProvider');
  return value;
};
