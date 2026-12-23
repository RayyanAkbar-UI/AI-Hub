import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { findCredentialNames } from './check-env.ts';
import { noHardcodedUiText } from './eslint/no-hardcoded-ui-text.ts';
import { scanText } from './secret-scan.ts';

describe('credential name check', () => {
  it('finds provider and payment credentials, but not unrelated names', () => {
    expect(
      findCredentialNames([
        'PATH',
        'OPENAI_API_KEY',
        'ANTHROPIC_BASE_URL',
        'ANTHROPIC_AUTH_TOKEN',
        'MIDTRANS_SERVER_KEY',
        'AI_HUB_MODE',
      ]),
    ).toEqual(['ANTHROPIC_AUTH_TOKEN', 'MIDTRANS_SERVER_KEY', 'OPENAI_API_KEY']);
  });
});

describe('secret scan', () => {
  // Built from parts, so that this file does not contain anything key-shaped.
  const filler = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
  it.each([
    ['OpenAI', `const k = "${['sk', 'proj', filler].join('-')}"`],
    ['Anthropic', ['sk', 'ant', filler].join('-')],
    ['Google', `AIza${filler.slice(0, 35)}`],
    ['GitHub', ['ghp', filler].join('_')],
    ['private key', ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')],
    ['assignment', ['PAYMENT', 'API', `KEY=${filler}`].join('_')],
  ])('finds a planted %s secret', (_name, text) => {
    expect(scanText(`first line\n${text}`)).toMatchObject([{ line: 2 }]);
  });

  it('accepts ordinary code and the example environment file', () => {
    expect(scanText('AI_HUB_MODE=mock\nconst token = tokens.themes.dark;\n')).toEqual([]);
  });
});

describe('hardcoded interface text rule', () => {
  const problems = (code: string): number =>
    new Linter().verify(
      code,
      {
        files: ['**/*.tsx'],
        languageOptions: {
          parser: tseslint.parser,
          parserOptions: { ecmaFeatures: { jsx: true } },
        },
        plugins: { local: { rules: { text: noHardcodedUiText } } },
        rules: { 'local/text': 'error' },
      },
      { filename: 'x.tsx' },
    ).length;

  it.each([
    '<p>Simpan</p>',
    '<>Save</>',
    "<p>{'Save'}</p>",
    "<p>{ok ? 'Yes' : t('no')}</p>",
    '<p>{`${n} credits`}</p>',
    '<input placeholder="Search" />',
    "<button aria-label={'Close'} />",
    '<img alt="Logo" />',
  ])('rejects %s', (code) => {
    expect(problems(code)).toBe(1);
  });

  it.each([
    "<p>{t('run.start')}</p>",
    '<strong>AI Hub</strong>',
    '<p>12 · 34</p>',
    "<p>{role === 'user' ? a : b}</p>",
    '<input type="radio" className="field" />',
    '<img alt="" />',
  ])('accepts %s', (code) => {
    expect(problems(code)).toBe(0);
  });
});
