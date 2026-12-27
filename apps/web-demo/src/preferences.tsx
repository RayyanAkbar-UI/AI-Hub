import type { Locale } from '@ai-hub/contracts';
import {
  createTranslator,
  type MessageKey,
  type ParamsFor,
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

/** Other texts for the same places. `Fitting` checks that each needs the same parameters. */
export type Replacements = Readonly<Partial<Record<MessageKey, MessageKey>>>;

/** The same replacements, without those that need other parameters. Compares only listed keys. */
export type Fitting<M> = {
  readonly [K in keyof M]: K extends MessageKey
    ? M[K] extends MessageKey
      ? ParamsFor<K> extends ParamsFor<M[K]>
        ? M[K]
        : never
      : never
    : never;
};

const NO_REPLACEMENTS: Replacements = {};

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
  replacements = NO_REPLACEMENTS,
  children,
}: {
  readonly stores: PreferenceStores;
  /** Must not change while it is shown. */
  readonly replacements?: Replacements;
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

  const t = useMemo((): Translate => {
    const translate = createTranslator(locale);
    return (key, ...args) =>
      // The type `Fitting` makes sure that the parameters fit.
      translate((replacements[key] ?? key) as typeof key, ...args);
  }, [locale, replacements]);

  const value = useMemo<Preferences>(
    () => ({
      locale,
      theme,
      intro,
      t,
      setLocale: stores.locale.set,
      setTheme: stores.theme.set,
      setIntro: stores.intro.set,
      adoptEpoch,
    }),
    [locale, theme, intro, t, stores, adoptEpoch],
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
