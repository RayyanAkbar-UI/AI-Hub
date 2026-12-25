import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME, parseTheme, tokens, type Theme } from '../src/index.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root));

/** SHA-256 of the founder's supplied artwork in the Design System v1.1 package. */
const LOGO_SHA256 = '9ba090e1d3adbc0a0a6007afd1fa821542392a07c715488a3c9d034324568cc4';

describe('Design System v1.1 sources', () => {
  it('ships the original logo byte for byte', () => {
    const digest = createHash('sha256')
      .update(read('packages/ui/assets/aihub-logo-original.webp'))
      .digest('hex');
    expect(digest).toBe(LOGO_SHA256);
  });

  it.each(['tokens.css', 'tokens.json'])('keeps %s identical to the approved copy', (file) => {
    expect(read(`packages/ui/tokens/${file}`).toString()).toBe(
      read(`docs/design-system/${file}`).toString(),
    );
  });

  it('has the same colors in CSS and JSON for both themes', () => {
    const css = read('packages/ui/tokens/tokens.css').toString();
    for (const [theme, colors] of Object.entries(tokens.themes)) {
      const block = css.split(`[data-theme="${theme}"] {`)[1]?.split('}')[0] ?? '';
      const fromCss: Record<string, string | undefined> = Object.fromEntries(
        [...block.matchAll(/--ah-([\w-]+): (#[0-9A-F]{6});/g)].map(([, name = '', value]) => [
          name,
          value,
        ]),
      );
      expect(fromCss).toEqual(colors);
    }
  });

  it.each(['web-demo', 'extension'])('uses tokens instead of raw colors in %s', (app) => {
    const source = new URL(`apps/${app}/src/`, root);
    const offenders = readdirSync(source).filter((file) =>
      /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch)a?\(/i.test(readFileSync(new URL(file, source), 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});

const luminance = (hex: string): number => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [dark = 0, light = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
};

describe.each(Object.keys(tokens.themes) as Theme[])('contrast in the %s theme', (theme) => {
  const color = tokens.themes[theme];
  it.each([
    ['text', 'canvas', 4.5],
    ['text', 'surface-raised', 4.5],
    ['text-secondary', 'surface', 4.5],
    ['text-secondary', 'surface-raised', 4.5],
    ['text-secondary', 'canvas', 4.5],
    ['text-muted', 'surface', 4.5],
    ['on-accent', 'accent', 4.5],
    ['accent-text', 'accent-soft', 4.5],
    ['accent-text', 'surface', 4.5],
    ['success', 'success-bg', 4.5],
    ['danger', 'danger-bg', 4.5],
    ['info', 'info-bg', 4.5],
    ['focus', 'canvas', 3],
    ['focus', 'surface', 3],
    ['control-border', 'surface', 3],
  ] as const)('%s on %s is at least %d:1', (foreground, background, minimum) => {
    expect(contrast(color[foreground], color[background])).toBeGreaterThanOrEqual(minimum);
  });
});

describe('theme preference', () => {
  it('starts dark and ignores unknown values', () => {
    expect(DEFAULT_THEME).toBe('dark');
    expect(parseTheme('light')).toBe('light');
    expect(parseTheme('system')).toBeUndefined();
    expect(parseTheme(null)).toBeUndefined();
  });
});
