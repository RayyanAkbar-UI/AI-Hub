import { microIdr, microIdrFromIdr } from '@ai-hub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createLocaleStore,
  createPreferenceStore,
  formatMicroIdr,
  formatTimestamp,
  LOCALE_STORAGE_KEY,
  resolveResponseLanguage,
  type PreferenceEpoch,
  type PreferenceStorage,
} from '../src/index.ts';

const memoryStorage = (initial: Record<string, string> = {}): PreferenceStorage => {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
};

const FIRST: PreferenceEpoch = { epoch: '10000000-0000-4000-8000-000000000001', origin: 'new' };
const SECOND: PreferenceEpoch = { epoch: '10000000-0000-4000-8000-000000000002', origin: 'new' };
const UPGRADED: PreferenceEpoch = { ...FIRST, origin: 'upgraded' };

const createThemeStore = (storage: PreferenceStorage) =>
  createPreferenceStore({
    storage: () => storage,
    key: 'ai-hub.theme',
    parse: (value) => (value === 'dark' || value === 'light' ? value : undefined),
    fallback: 'dark',
  });

const keyFor = ({ epoch }: PreferenceEpoch): string => `${LOCALE_STORAGE_KEY}.${epoch}`;

/** A new session of the app on this device. */
const open = (storage: PreferenceStorage, epoch = FIRST) => {
  const store = createLocaleStore(() => storage);
  store.adopt(epoch);
  return store;
};

describe('language preference', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts in Indonesian without reading the device language', () => {
    const read = vi.fn(() => 'en-US');
    vi.stubGlobal('navigator', {
      get language() {
        return read();
      },
      get languages() {
        return [read()];
      },
    });
    expect(open(memoryStorage()).get()).toBe('id');
    expect(read).not.toHaveBeenCalled();
  });

  it('keeps an explicit choice across sessions', () => {
    const storage = memoryStorage();
    open(storage).set('en');
    expect(open(storage).get()).toBe('en');
  });

  it.each(['', 'EN', 'en-US', 'fr', '{"locale":"en"}'])('falls back from %j', (value) => {
    expect(open(memoryStorage({ [keyFor(FIRST)]: value })).get()).toBe('id');
    const storage = memoryStorage({ [LOCALE_STORAGE_KEY]: value });
    createLocaleStore(() => storage).migrate(UPGRADED);
    expect(open(storage, UPGRADED).get()).toBe('id');
  });

  it('still switches when storage is blocked, until the state is reset', () => {
    const store = createLocaleStore(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    store.adopt(FIRST);
    const listener = vi.fn();
    store.subscribe(listener);
    store.set('en');
    expect(store.get()).toBe('en');
    expect(listener).toHaveBeenCalledOnce();
    store.adopt(FIRST);
    expect(store.get()).toBe('en');
    store.adopt(SECOND);
    expect(store.get()).toBe('id');
  });

  it('switches before any state is known, without saving the choice', () => {
    const storage = memoryStorage();
    const store = createLocaleStore(() => storage);
    store.set('en');
    expect(store.get()).toBe('en');
    expect(open(storage).get()).toBe('id');
    store.adopt(FIRST);
    expect(store.get()).toBe('id');
  });
});

describe('language preference after a reset', () => {
  it('returns to Indonesian, also in the next session, and tidies up', () => {
    const storage = memoryStorage();
    const store = open(storage);
    store.set('en');
    store.adopt(SECOND);
    expect(store.get()).toBe('id');
    expect(open(storage, SECOND).get()).toBe('id');
    expect(storage.getItem(keyFor(FIRST))).toBeNull();
  });

  it('keeps a choice made in the new epoch when a late tab writes to the old one (R2-29)', () => {
    const storage = memoryStorage();
    const late = open(storage);
    const current = open(storage, SECOND);
    current.set('en');
    late.set('id');
    expect(open(storage, SECOND).get()).toBe('en');
    late.adopt(SECOND);
    expect(late.get()).toBe('en');
  });

  it('gives a choice made in the old epoch no effect, even if it is written last (R2-29)', () => {
    const storage = memoryStorage();
    const late = open(storage);
    open(storage, SECOND);
    late.set('en');
    expect(open(storage, SECOND).get()).toBe('id');
    late.adopt(SECOND);
    expect(late.get()).toBe('id');
  });
});

describe('language preference from version 1', () => {
  it('counts in an upgraded epoch and never after a reset', () => {
    const storage = memoryStorage({ [LOCALE_STORAGE_KEY]: 'en' });
    createLocaleStore(() => storage).migrate(UPGRADED);
    const store = open(storage, UPGRADED);
    expect(store.get()).toBe('en');
    store.adopt(SECOND);
    expect(store.get()).toBe('id');
    expect(open(memoryStorage({ [LOCALE_STORAGE_KEY]: 'en' })).get()).toBe('id');
  });

  it('never replaces a choice that another tab makes during the first adoption', () => {
    const inner = memoryStorage({ [LOCALE_STORAGE_KEY]: 'en', 'ai-hub.theme': 'light' });
    // Runs after any read of this tab, so between that read and whatever the tab does next.
    let interrupt = (): void => undefined;
    const interrupted: PreferenceStorage = {
      ...inner,
      getItem: (key) => {
        const value = inner.getItem(key);
        const action = interrupt;
        interrupt = () => undefined;
        action();
        return value;
      },
    };
    interrupt = () => {
      open(inner, UPGRADED).set('id');
      inner.setItem(LOCALE_STORAGE_KEY, 'en');
    };
    open(interrupted, UPGRADED);
    expect(open(inner, UPGRADED).get()).toBe('id');

    interrupt = () => {
      const other = createThemeStore(inner);
      other.adopt(UPGRADED);
      other.set('dark');
      inner.setItem('ai-hub.theme', 'light');
    };
    createThemeStore(interrupted).adopt(UPGRADED);
    const reloaded = createThemeStore(inner);
    reloaded.adopt(UPGRADED);
    expect(reloaded.get()).toBe('dark');
    expect(open(inner, UPGRADED).get()).toBe('id');
  });

  it.each([
    ['a saved choice', { [LOCALE_STORAGE_KEY]: 'id' }],
    ['no saved choice', {}],
  ])('is copied once, so version 1 code cannot change it later: %s', (_name, initial) => {
    const storage = memoryStorage(initial);
    createLocaleStore(() => storage).migrate(UPGRADED);
    storage.setItem(LOCALE_STORAGE_KEY, 'en');
    expect(open(storage, UPGRADED).get()).toBe('id');
  });

  it.each([
    {
      setting: 'language',
      create: (storage: PreferenceStorage) => createLocaleStore(() => storage),
      key: LOCALE_STORAGE_KEY,
      fallback: 'id',
      first: 'id',
      later: 'en',
    },
    {
      setting: 'theme',
      create: createThemeStore,
      key: 'ai-hub.theme',
      fallback: 'dark',
      first: 'dark',
      later: 'light',
    },
  ])(
    'gives the default $setting if the copy was refused, whatever version 1 code saves later',
    ({ create, key, fallback, first, later }) => {
      const inner = memoryStorage({ [key]: first });
      let full = true;
      const storage: PreferenceStorage = {
        ...inner,
        setItem: (name, value) => {
          if (full && inner.getItem(name) === null) {
            throw new DOMException('full', 'QuotaExceededError');
          }
          inner.setItem(name, value);
        },
      };
      const load = (epoch: PreferenceEpoch) => {
        const store = create(storage);
        store.adopt(epoch);
        return store;
      };
      create(storage).migrate(UPGRADED);
      storage.setItem(key, later);
      const store = load(UPGRADED);
      expect(store.get()).toBe(fallback);
      expect(load(UPGRADED).get()).toBe(fallback);

      // The person can still choose, and a reset still gives the default.
      full = false;
      (store.set as (value: string) => void)(later);
      expect(load(UPGRADED).get()).toBe(later);
      store.adopt(SECOND);
      expect(store.get()).toBe(fallback);
      expect(load(SECOND).get()).toBe(fallback);
    },
  );
});

describe('formatting', () => {
  it('shows the same rupiah amount in both languages', () => {
    const amount = microIdrFromIdr(12_500);
    expect(formatMicroIdr('id', amount).replace(/\s/g, ' ')).toBe('Rp 12.500');
    expect(formatMicroIdr('en', amount).replace(/\s/g, ' ')).toBe('IDR 12,500');
  });

  it('does not round the largest or smallest amounts', () => {
    expect(formatMicroIdr('id', microIdr(1)).replace(/\s/g, ' ')).toBe('Rp 0,000001');
    expect(formatMicroIdr('id', microIdr(Number.MAX_SAFE_INTEGER)).replace(/\s/g, ' ')).toBe(
      'Rp 9.007.199.254,740991',
    );
  });

  it('shows UTC timestamps in Jakarta time with the zone', () => {
    expect(formatTimestamp('id', '2026-12-23T18:30:00.000Z')).toMatch(/24 Des 2026.*01.30 WIB/);
    expect(formatTimestamp('en', '2026-12-23T18:30:00.000Z')).toMatch(
      /Dec 24, 2026.*01:30.*GMT\+7/,
    );
  });
});

describe('response language', () => {
  const auto = { uiLocale: 'id', responseLanguage: 'auto' } as const;

  it('follows instruction, preference, prompt language, then interface language', () => {
    expect(resolveResponseLanguage('Jelaskan fotosintesis dalam bahasa Inggris', auto)).toBe('en');
    expect(
      resolveResponseLanguage('Explain this in Indonesian', { ...auto, responseLanguage: 'en' }),
    ).toBe('id');
    expect(
      resolveResponseLanguage('Buatkan rencana untuk saya', { ...auto, responseLanguage: 'en' }),
    ).toBe('en');
    expect(resolveResponseLanguage('What is the plan for this week?', auto)).toBe('en');
    expect(
      resolveResponseLanguage('Apa rencana untuk minggu ini?', { ...auto, uiLocale: 'en' }),
    ).toBe('id');
    expect(resolveResponseLanguage('2 + 2', auto)).toBe('id');
    expect(resolveResponseLanguage('2 + 2', { ...auto, uiLocale: 'en' })).toBe('en');
  });
});
