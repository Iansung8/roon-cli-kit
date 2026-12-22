import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// The SDK keeps the rule set its upstream uses, so its files stay byte-identical to the baseline.
const upstreamRules = {
  ...js.configs.recommended.rules,
  eqeqeq: ['error', 'always', { null: 'ignore' }],
  'no-debugger': 'error',
  'no-redeclare': 'off',
  'no-throw-literal': 'error',
  'no-undef': 'off',
  'no-unused-vars': 'off',
  'no-unsafe-finally': 'error',
  // Added to the recommended set after the ESLint version upstream uses.
  'no-useless-assignment': 'off',
  'preserve-caught-error': 'off',
  'no-unassigned-vars': 'off',
};

export default tseslint.config(
  { ignores: ['**/dist/**', '**/coverage/**', '**/node_modules/**', 'packages/sdk/src/generated/api.ts'] },
  {
    files: ['packages/sdk/**/*.ts'],
    languageOptions: { parser: tseslint.parser },
    rules: upstreamRules,
  },
  {
    files: ['packages/cli/**/*.ts'],
    extends: [js.configs.recommended, ...tseslint.configs.strict],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/no-base-to-string': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true, allowBoolean: true, allowNullish: false }],
      '@typescript-eslint/consistent-type-definitions': 'off',
    },
  },
  {
    files: ['packages/cli/test/**/*.ts'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
  {
    files: ['**/*.mjs', '**/*.js'],
    extends: [js.configs.recommended],
    languageOptions: { globals: { process: 'readonly', console: 'readonly', module: 'writable', require: 'readonly' } },
  },
);
