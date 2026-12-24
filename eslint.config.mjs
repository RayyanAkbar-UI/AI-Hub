import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { noHardcodedUiText } from './scripts/eslint/no-hardcoded-ui-text.ts';

/** Packages with everything they export under a path of their own. */
const clientPackages = (...names) =>
  names.flatMap((name) => [`@ai-hub/${name}`, `@ai-hub/${name}/**`]);

export default defineConfig(
  globalIgnores(['**/dist/', '**/target/', '**/playwright-report/', '**/test-results/', 'docs/']),
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['eslint.config.mjs'] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
      '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^_' }],
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    files: ['apps/web-demo/src/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
    plugins: { 'ai-hub': { rules: { 'no-hardcoded-ui-text': noHardcodedUiText } } },
    languageOptions: { globals: globals.browser },
    rules: {
      'ai-hub/no-hardcoded-ui-text': 'error',
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: clientPackages(
                'mock-client',
                'server-client',
                'providers',
                'orchestrator',
                'fixtures',
              ),
              message: 'Only the entry files may choose a client. Use the AiHubClient interface.',
            },
          ],
        },
      ],
    },
  },
  {
    // The demo works without a server, so its entry file must not reach the client of one.
    files: ['apps/web-demo/src/main.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [...clientPackages('server-client'), './server-*'],
              message: 'Only server-main.tsx may use the client of the local server.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/web-demo/src/server-main.tsx'],
    rules: { 'no-restricted-imports': 'off' },
  },
);
