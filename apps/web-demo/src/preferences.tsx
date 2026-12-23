import type { Locale } from '@ai-hub/contracts';
import {
  createTranslator,
  type PreferenceEpoch,
  type PreferenceStore,
  type Translate,
} from '@ai-hub/i18n';
import type { Theme } from '@ai-hub/ui';
import {
  createContext,
  use,
  useCallback,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

/** Whether the person has finished or skipped the introduction. */
export type IntroState = 'pending' | 'done';
export const INTRO_STORAGE_KEY = 'ai-hub.introduction';
export const parseIntro = (value: string | null): IntroState | undefined =>
  value === 'pending' || value === 'done' ? value : undefined;

export interface PreferenceStores {
  readonly locale: PreferenceStore<Locale>;
  readonly theme: PreferenceStore<Theme>;
  readonly intro: PreferenceStore<IntroState>;
}

/**
 * Shows the choices that belong to this stored state. The page language changes first, so
 * that a notice about the new state is announced in the right language.
 */
export const adoptPreferences = (stores: PreferenceStores, epoch: PreferenceEpoch): void => {
  stores.locale.adopt(epoch);
  stores.theme.adopt(epoch);
  stores.intro.adopt(epoch);
  document.documentElement.lang = stores.locale.get();
  document.documentElement.dataset.theme = stores.theme.get();
};

interface Preferences {
  readonly locale: Locale;
  readonly theme: Theme;
  readonly intro: IntroState;
  readonly t: Translate;
  readonly setLocale: (locale: Locale) => void;
  readonly setTheme: (theme: Theme) => void;
  readonly setIntro: (intro: IntroState) => void;
  readonly adoptEpoch: (epoch: PreferenceEpoch) => void;
}

const PreferencesContext = createContext<Preferences | null>(null);

export const PreferencesProvider = ({
  stores,
  children,
}: {
  readonly stores: PreferenceStores;
  readonly children: ReactNode;
}) => {
  const locale = useSyncExternalStore(
    stores.locale.subscribe,
    stores.locale.get,
    stores.locale.get,
  );
  const theme = useSyncExternalStore(stores.theme.subscribe, stores.theme.get, stores.theme.get);
  const intro = useSyncExternalStore(stores.intro.subscribe, stores.intro.get, stores.intro.get);

  const adoptEpoch = useCallback(
    (epoch: PreferenceEpoch) => adoptPreferences(stores, epoch),
    [stores],
  );

  const value = useMemo<Preferences>(
    () => ({
      locale,
      theme,
      intro,
      t: createTranslator(locale),
      setLocale: stores.locale.set,
      setTheme: stores.theme.set,
      setIntro: stores.intro.set,
      adoptEpoch,
    }),
    [locale, theme, intro, stores, adoptEpoch],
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
