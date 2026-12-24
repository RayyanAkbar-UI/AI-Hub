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

  it.each([
    'OPENAI_KEY',
    'OPENAI_API_KEYS',
    'VITE_OPENAI_APIKEY',
    'openai_api_key',
    'AZURE_OPENAI_KEY',
    'PERPLEXITY_API_KEY',
    'TOGETHER_API_KEY',
    'FAL_KEY',
    'HF_TOKEN',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_SESSION_TOKEN',
    'GOOGLE_APPLICATION_CREDENTIALS',
    'CLAUDE_API_KEY',
    'CLAUDE_CODE_OAUTH_TOKEN',
    'CF_API_TOKEN',
    'GOPAY_SECRET',
    'DANA_CLIENT_SECRET',
    'OPENAIKEY',
    'OPENAI_KEY_BACKUP',
    'AZURE_KEY_VAULT_SECRET',
    'STRIPE_SECRET_KEY',
    'PAYPAL_CLIENT_SECRET',
    'SOME_NEW_PROVIDER_API_KEY',
  ])('finds %s', (name) => {
    expect(findCredentialNames([name])).toEqual([name]);
  });

  it.each([
    'OPENAI_BASE_URL',
    'OPENAI_MAX_TOKENS',
    'OPENAI_TOKEN_LIMIT',
    'AZURE_KEY_VAULT_URL',
    'AWS_CREDENTIAL_EXPIRATION',
    'FALLBACK_KEY',
    'VOYAGER_KEY',
    'CLAUDE_CODE_MESSAGING_TOKEN',
    'GOOGLE_KEYBOARD',
    'AWS_REGION',
    'GITHUB_TOKEN',
    'SHELF_TOKEN',
    'DEFAULT_KEY',
    'GIT_CONFIG_KEY_0',
    'CLAUDE_CODE_VERSION',
    'npm_config_user_agent',
  ])('does not report %s', (name) => {
    expect(findCredentialNames([name])).toEqual([]);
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
