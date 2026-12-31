import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.frankenkit/**',
      '.agents/**',
      'e2e/**',
      'playwright.config.ts',
      'references/**',
      'benchmarks/**',
      'compat/**',
      'docker/**',
      'coverage/**',
      'eslint.config.js',
      'vitest.config.ts',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            'packages/*/src/*.test.ts',
            'packages/*/src/*.test.tsx',
            'packages/frankenkit-react/src/*/*.test.ts',
            'packages/frankenkit-react/src/*/*.test.tsx',
            'packages/frankenkit-vite/src/test-utils.ts',
            'packages/frankenkit-vite/client.d.ts',
            'packages/frankenkit-cli/bin/frankenkit.js',
            'scripts/*.mjs',
          ],
          defaultProject: 'tsconfig.test.json',
          maximumDefaultProjectFileMatchCount_THIS_WILL_SLOW_DOWN_LINTING: 64,
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
    },
  },
  prettier,
);
