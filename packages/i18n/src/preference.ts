import { DEFAULT_LOCALE, LocaleSchema, type Locale } from '@ai-hub/contracts';

/** The part of localStorage this package uses. Any call may throw or be blocked. */
export interface PreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PreferenceStore<T> {
  readonly get: () => T;
  readonly set: (value: T) => void;
  /** Forgets the saved choice and returns to the default. */
  readonly reset: () => void;
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * A small observable setting. A missing, invalid or unreadable value gives the default.
 * If storage is blocked, the choice still applies until the page closes.
 */
export const createPreferenceStore = <T extends string>(options: {
  readonly storage: () => PreferenceStorage;
  readonly key: string;
  readonly parse: (value: string | null) => T | undefined;
  readonly fallback: T;
}): PreferenceStore<T> => {
  const listeners = new Set<() => void>();
  const attempt = <R>(action: (storage: PreferenceStorage) => R): R | undefined => {
    try {
      return action(options.storage());
    } catch {
      return undefined;
    }
  };
  let current =
    options.parse(attempt((storage) => storage.getItem(options.key)) ?? null) ?? options.fallback;

  const change = (value: T): void => {
    if (value === current) return;
    current = value;
    for (const listener of listeners) listener();
  };

  return {
    get: () => current,
    set: (value) => {
      attempt((storage) => storage.setItem(options.key, value));
      change(value);
    },
    reset: () => {
      attempt((storage) => storage.removeItem(options.key));
      change(options.fallback);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

export const LOCALE_STORAGE_KEY = 'ai-hub.locale';

/** Names of the languages in their own language. They are never translated. */
export const LOCALE_AUTONYMS: Readonly<Record<Locale, string>> = {
  id: 'Bahasa Indonesia',
  en: 'English',
};

/** Never reads the browser or device language. See ADR-002. */
export const createLocaleStore = (storage: () => PreferenceStorage): PreferenceStore<Locale> =>
  createPreferenceStore({
    storage,
    key: LOCALE_STORAGE_KEY,
    parse: (value) => LocaleSchema.safeParse(value).data,
    fallback: DEFAULT_LOCALE,
  });
