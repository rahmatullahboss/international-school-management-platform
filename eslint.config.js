import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      '**/node_modules/**',
      '.tooling/**',
      '**/.tmp/**',
      '.worktrees/**',
      '.wrangler/**',
      '.agents/skills/impeccable/**',
      '.github/skills/impeccable/**',
      'codexpro/**',
      'playwright-report/**',
      'playwright.config.mjs',
      'apps/platform-web/public/sw.js',
      'apps/capacitor-shell/android/**',
      'apps/capacitor-shell/ios/**',
      'apps/capacitor-shell/capacitor.config.ts',
      'scripts/**/*.mjs',
      'test-results/**',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        project: './tsconfig.lint.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
    },
  },
);
