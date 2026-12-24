import { DEFAULT_LOCALE, type LocalState, type Uuid } from '@ai-hub/contracts';
import { createLocaleStore, createPreferenceStore, LOCALE_STORAGE_KEY } from '@ai-hub/i18n';
import { DEFAULT_THEME, parseTheme, THEME_STORAGE_KEY } from '@ai-hub/ui';
import { INTRO_STORAGE_KEY, parseIntro, type PreferenceStores } from './preferences.tsx';

/** The settings that `createBrowserData` deletes with the data of an account. */
export const SETTINGS = [LOCALE_STORAGE_KEY, THEME_STORAGE_KEY, INTRO_STORAGE_KEY] as const;

/** New ones for every account, because a store deletes the choices of the epoch before. */
const createStores = (): PreferenceStores => ({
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
});

const isStored = (key: string, epoch: Uuid): boolean => {
  try {
    return localStorage.getItem(`${key}.${epoch}`) !== null;
  } catch {
    return false;
  }
};

/** The language and theme of the entrance, which belong to no account. */
export const createGateStores = () => {
  const stores = createStores();
  const epoch = { epoch: 'sign-in', origin: 'new' } as const;
  for (const store of [stores.locale, stores.theme]) store.adopt(epoch);
  // Whoever chooses a language here wants it after the sign-in as well.
  const chosen = new Set<PreferenceStores['locale' | 'theme']>();
  let isCarrying = false;
  for (const store of [stores.locale, stores.theme]) {
    store.subscribe(() => {
      if (!isCarrying) chosen.add(store);
    });
  }

  return {
    stores,
    /** For an account that signs in here. Its own earlier choice counts, unless there is a new one. */
    openAccount: (state: LocalState): PreferenceStores => {
      const own = createStores();
      const isNew = !isStored(LOCALE_STORAGE_KEY, state.epoch);
      own.locale.adopt(state);
      own.theme.adopt(state);
      own.intro.adopt(state);
      const { locale, theme } = stores;
      if (chosen.has(locale) || (isNew && locale.get() !== DEFAULT_LOCALE)) {
        own.locale.set(locale.get());
      }
      if (chosen.has(theme) || (isNew && theme.get() !== DEFAULT_THEME)) own.theme.set(theme.get());
      chosen.clear();
      return own;
    },
    /** The entrance keeps the language and theme that were on the screen before a sign-out. */
    carry: ({ locale, theme }: PreferenceStores): void => {
      isCarrying = true;
      stores.locale.set(locale.get());
      stores.theme.set(theme.get());
      isCarrying = false;
    },
  };
};
