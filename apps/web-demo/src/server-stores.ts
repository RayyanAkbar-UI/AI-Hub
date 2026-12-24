import { DEFAULT_LOCALE, LocaleSchema, type LocalState, type Uuid } from '@ai-hub/contracts';
import { createPreferenceStore, LOCALE_STORAGE_KEY } from '@ai-hub/i18n';
import { DEFAULT_THEME, parseTheme, THEME_STORAGE_KEY } from '@ai-hub/ui';
import { INTRO_STORAGE_KEY, parseIntro, type PreferenceStores } from './preferences.tsx';

/** The settings that `createBrowserData` deletes with the data of an account. */
export const SETTINGS = [LOCALE_STORAGE_KEY, THEME_STORAGE_KEY, INTRO_STORAGE_KEY] as const;

interface Owner {
  readonly epoch: Uuid;
  /** False once the account has left the screen. Then a choice is not stored any more. */
  readonly isOpen: () => boolean;
}

/** The name of the account comes first, so that a deletion finds all of them. */
const keyOf = (setting: string, owner?: Owner): string =>
  owner ? `${setting}.${owner.epoch}` : setting;

/** New ones for every account, because a store deletes the choices of the epoch before. */
const createStores = (owner?: Owner): PreferenceStores => {
  const storage = (): Storage => {
    if (owner?.isOpen() === false) throw new Error('This account is closed');
    return localStorage;
  };
  return {
    locale: createPreferenceStore({
      storage,
      key: keyOf(LOCALE_STORAGE_KEY, owner),
      parse: (value) => LocaleSchema.safeParse(value).data,
      fallback: DEFAULT_LOCALE,
    }),
    theme: createPreferenceStore({
      storage,
      key: keyOf(THEME_STORAGE_KEY, owner),
      parse: parseTheme,
      fallback: DEFAULT_THEME,
    }),
    intro: createPreferenceStore({
      storage,
      key: keyOf(INTRO_STORAGE_KEY, owner),
      parse: parseIntro,
      fallback: 'pending',
    }),
  };
};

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
    /**
     * For an account that signs in here. Its own earlier choice counts, unless there is a new
     * one. Without a state, the language of the entrance stays until the workspace has one.
     */
    openAccount: (owner: Owner, state: LocalState | undefined): PreferenceStores => {
      const own = createStores(owner);
      if (!state) {
        // Before an epoch is adopted, a choice is not stored.
        own.locale.set(stores.locale.get());
        own.theme.set(stores.theme.get());
        return own;
      }
      const isNew = !isStored(keyOf(LOCALE_STORAGE_KEY, owner), state.epoch);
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
