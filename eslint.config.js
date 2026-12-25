import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// Native APIs are reached only through src/shared/platform.
const noNativePlugins = {
  group: ['@capacitor/*', '@aparajita/*'],
  message: 'Import from "@/shared/platform" instead of native plugins directly.',
}
// The app reads and changes data through our API, so it has no database client: only the sign-in library.
const noDatabase = {
  group: ['@supabase/*', '!@supabase/auth-js'],
  message: 'No database in the app. Use api from "@/shared/lib/api", and add an operation in api/_v1/ if one is missing.',
}

export default defineConfig([
  globalIgnores(['dist']),

  // ── Borrower API: handlers (api/) and their Node server (server/) ────────
  // TypeScript files transpiled by Vercel — thin glue layers, not domain code.
  // any is acceptable; strict no-explicit-any is a src/ concern only.
  {
    files: ['api/**/*.{ts,js}', 'server/**/*.ts'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
    ],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
      }],
      'no-useless-assignment': 'off',
    },
  },

  // ── Application source (src/) ─────────────────────────────────────────────
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: { globals: globals.browser },
    rules: {
      // ── Hard errors ──────────────────────────────────────────────────────
      'react-hooks/rules-of-hooks': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
      }],

      // ── Intentionally silenced ───────────────────────────────────────────
      // HMR-only hint; irrelevant in CI.
      'react-refresh/only-export-components': 'off',
      // setState inside effects is intentional (auth guards, MediaQuery sync,
      // async data loading). One-shot or event-driven — not cascading renders.
      'react-hooks/set-state-in-effect': 'off',
      // immutability aspirational; off until Immer/Zustand patterns adopted.
      'react-hooks/immutability': 'off',

      // ── Boundaries ───────────────────────────────────────────────────────
      // API calls go through apiUrl()/apiFetch, so the app keeps working when
      // the WebView origin is not the API origin.
      'no-restricted-imports': ['error', { patterns: [noNativePlugins, noDatabase] }],
      'no-restricted-syntax': ['error', {
        selector: "CallExpression[callee.name='fetch'] > :matches(Literal[value=/^\\/api\\//], TemplateLiteral[quasis.0.value.raw=/^\\/api\\//]):first-child",
        message: 'Wrap API paths with apiUrl() from "@/shared/platform" (or use apiFetch).',
      }, {
        selector: ':matches(Literal[value=/\\/(rest|storage|realtime|functions)\\/v1/], TemplateElement[value.raw=/\\/(rest|storage|realtime|functions)\\/v1/])',
        message: noDatabase.message,
      }],
    },
  },

  // The platform module is the one place allowed to touch native plugins.
  {
    files: ['src/shared/platform/**/*.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', { patterns: [noDatabase] }] },
  },
])
