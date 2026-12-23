import { microIdr, microIdrFromIdr } from '@ai-hub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createLocaleStore,
  formatMicroIdr,
  formatTimestamp,
  LOCALE_STORAGE_KEY,
  resolveResponseLanguage,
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
    expect(createLocaleStore(() => memoryStorage()).get()).toBe('id');
    expect(read).not.toHaveBeenCalled();
  });

  it('keeps an explicit choice across sessions', () => {
    const storage = memoryStorage();
    createLocaleStore(() => storage).set('en');
    expect(createLocaleStore(() => storage).get()).toBe('en');
  });

  it.each(['', 'EN', 'en-US', 'fr', '{"locale":"en"}'])('falls back from %j', (value) => {
    const storage = memoryStorage({ [LOCALE_STORAGE_KEY]: value });
    expect(createLocaleStore(() => storage).get()).toBe('id');
  });

  it('returns to Indonesian on reset, also in the next session', () => {
    const storage = memoryStorage({ [LOCALE_STORAGE_KEY]: 'en' });
    const store = createLocaleStore(() => storage);
    store.reset();
    expect(store.get()).toBe('id');
    expect(createLocaleStore(() => storage).get()).toBe('id');
  });

  it('still switches when storage is blocked', () => {
    const store = createLocaleStore(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    const listener = vi.fn();
    store.subscribe(listener);
    store.set('en');
    expect(store.get()).toBe('en');
    expect(listener).toHaveBeenCalledOnce();
  });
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
