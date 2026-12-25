import { DEFAULT_LOCALE, LocaleSchema, type Locale } from '@ai-hub/contracts';
import { DEFAULT_THEME, parseTheme, type Theme } from '@ai-hub/ui';

export const DEFAULT_PORT = 8787;

/** All that the extension stores. Never a text, a title or an address. */
export interface Settings {
  readonly locale: Locale;
  readonly theme: Theme;
  readonly port: number;
}

export const parsePort = (value: unknown): number | undefined => {
  const text = String(value).trim();
  const port = /^\d{1,5}$/.test(text) ? Number(text) : 0;
  return port >= 1 && port <= 65_535 ? port : undefined;
};

/** Anything missing or unreadable gives the default. The language of the browser never counts. */
export const parseSettings = (stored: Readonly<Record<string, unknown>>): Settings => ({
  locale: LocaleSchema.safeParse(stored.locale).data ?? DEFAULT_LOCALE,
  theme: parseTheme(typeof stored.theme === 'string' ? stored.theme : null) ?? DEFAULT_THEME,
  port: parsePort(stored.port) ?? DEFAULT_PORT,
});

export const loadSettings = async (): Promise<Settings> =>
  parseSettings(await chrome.storage.local.get(['locale', 'theme', 'port']).catch(() => ({})));

/** Returns whether the choice is stored. */
export const saveSettings = (change: Partial<Settings>): Promise<boolean> =>
  chrome.storage.local.set(change).then(
    () => true,
    () => false,
  );
