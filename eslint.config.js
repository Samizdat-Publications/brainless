// ESLint flat config. The key rule: src/core is the reusable "simcore" that
// SUPERORGANISM and ACCESSION will vendor, so nothing in src/core may import
// from outside src/core, and nothing in src/core may import three.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'qa/results/**', 'assets/build/**', '.claude/**', 'docs/evidence/**', 'qa/video/**', 'site/**', 'site-dist/**', 'functions/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: {
        window: 'readonly', document: 'readonly', navigator: 'readonly', console: 'readonly',
        performance: 'readonly', requestAnimationFrame: 'readonly', setTimeout: 'readonly',
        clearTimeout: 'readonly', process: 'readonly', URL: 'readonly', fetch: 'readonly',
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['three', 'three/*'], message: 'src/core must stay three-free (it is vendored into sibling games).' },
          { group: ['../../*', '../../../*'], message: 'src/core may only import from inside src/core.' },
          { group: ['**/sim/**', '**/render/**', '**/modes/**', '**/ui/**', '**/analysis/**', '**/audio/**', '**/data/**', '**/spike/**'], message: 'src/core may only import from inside src/core.' },
        ],
      }],
    },
  },
);
