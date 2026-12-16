import eslint from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/coverage/**",
      "**/.wrangler/**",
      "apps/dashboard/.next/**",
      "apps/dashboard/.open-next/**",
      "apps/dashboard/next-env.d.ts",
      "pnpm-lock.yaml",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { prefer: "type-imports", fixStyle: "inline-type-imports" },
      ],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    // The owner review tool's single-page app (ADR 0115), the dashboard's client components
    // (ADR 0159), and the page functions of its end-to-end tests (ADR 0177) run in the browser.
    files: [
      "apps/review/web/**/*.{ts,tsx}",
      "apps/dashboard/src/**/*.{ts,tsx}",
      "apps/dashboard/e2e/**/*.ts",
    ],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
  },
  eslintConfigPrettier,
);
