import { defineConfig } from "vitest/config";

// Unit tests are `*.test.ts(x)`; integration tests (`*.int.test.tsx`) render the views and run
// the automated accessibility check on the markup. Both run without network access
// (test-support/no-network.ts).
export default defineConfig({
  esbuild: { jsx: "automatic" },
  test: {
    environment: "node",
    setupFiles: ["../../test-support/no-network.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/test/**"],
      reporter: ["text", "json-summary"],
    },
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.{ts,tsx}"],
          exclude: ["src/**/*.int.test.{ts,tsx}"],
        },
      },
      {
        extends: true,
        // A DOM for the accessibility check of the rendered views (src/test/axe.ts).
        test: {
          name: "integration",
          include: ["src/**/*.int.test.{ts,tsx}"],
          environment: "jsdom",
        },
      },
    ],
  },
});
