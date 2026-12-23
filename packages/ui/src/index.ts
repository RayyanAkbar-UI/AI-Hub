import tokensJson from '../tokens/tokens.json' with { type: 'json' };

export const tokens = tokensJson;

export type Theme = keyof typeof tokens.themes;

/** Always dark on first launch. The operating system preference is not read. */
export const DEFAULT_THEME: Theme = 'dark';

export const THEME_STORAGE_KEY = 'ai-hub.theme';

export const parseTheme = (value: string | null): Theme | undefined =>
  value === 'dark' || value === 'light' ? value : undefined;

/** The Design System gives 1472 × 798, at least 120 px wide, always on Void. */
export const LOGO = { width: 1472, height: 798, minDisplayWidth: 120 } as const;
