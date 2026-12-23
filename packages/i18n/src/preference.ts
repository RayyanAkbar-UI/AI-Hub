import { DEFAULT_LOCALE, LocaleSchema, type Locale, type LocalState } from '@ai-hub/contracts';

/** The part of localStorage this package uses. Any call may throw or be blocked. */
export interface PreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The stored state a choice belongs to. */
export type PreferenceEpoch = Pick<LocalState, 'epoch' | 'origin'>;

export interface PreferenceStore<T> {
  readonly get: () => T;
  /** Saves a choice for the adopted epoch only. */
  readonly set: (value: T) => void;
  /**
   * Copies the version 1 choice, or the default, to an upgraded epoch. Call it only while no
   * other tab can know that epoch. A later call could replace a newer choice.
   */
  readonly migrate: (upgraded: PreferenceEpoch) => void;
  /** Shows the choice saved for this epoch, or the default. Adopting it again does nothing. */
  readonly adopt: (next: PreferenceEpoch) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * A small observable setting with one storage key per epoch, so a reset makes every older
 * choice invalid without a second write. See ADR-009. A missing, invalid or unreadable value
 * gives the default. Before an epoch is adopted, or if storage is blocked, a choice lives in
 * memory only.
 */
export const createPreferenceStore = <T extends string>(options: {
  readonly storage: () => PreferenceStorage;
  /** Prefix of every key. Version 1 stored its choice under this name alone. */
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
  const keyFor = (epoch: string): string => `${options.key}.${epoch}`;
  const read = (key: string): string | null => attempt((storage) => storage.getItem(key)) ?? null;
  const write = (key: string, value: T): void => {
    attempt((storage) => storage.setItem(key, value));
  };

  let adopted: PreferenceEpoch | undefined;
  let current = options.fallback;

  const change = (value: T): void => {
    if (value === current) return;
    current = value;
    for (const listener of listeners) listener();
  };

  const legacyChoice = (): T => options.parse(read(options.key)) ?? options.fallback;

  const load = ({ epoch, origin }: PreferenceEpoch): T => {
    const saved = read(keyFor(epoch));
    if (saved !== null || origin === 'new') return options.parse(saved) ?? options.fallback;
    // Only if the copy from the upgrade is missing. Writing it now could replace a choice
    // that another tab has made since the read above.
    return legacyChoice();
  };

  return {
    get: () => current,
    set: (value) => {
      if (adopted) write(keyFor(adopted.epoch), value);
      change(value);
    },
    migrate: ({ epoch }) => write(keyFor(epoch), legacyChoice()),
    adopt: (next) => {
      const previous = adopted;
      if (previous?.epoch === next.epoch) return;
      adopted = next;
      change(load(next));
      if (!previous) return;
      // Tidying only. A key that stays behind is never read again.
      attempt((storage) => storage.removeItem(keyFor(previous.epoch)));
      if (previous.origin === 'upgraded') attempt((storage) => storage.removeItem(options.key));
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
