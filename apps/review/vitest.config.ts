import { defineConfig } from "vitest/config";

// Unit tests are `*.test.ts`; integration tests (`*.int.test.ts`) run the real migrations on
// in-memory SQLite. Both run without network access (test-support/no-network.ts).
export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["../../test-support/no-network.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts", "web/src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.ts", "src/test/**", "web/src/**/*.test.{ts,tsx}"],
      reporter: ["text", "json-summary"],
    },
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.ts", "web/src/**/*.test.ts", "web/src/**/*.test.tsx"],
          exclude: ["src/**/*.int.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["src/**/*.int.test.ts"],
        },
      },
    ],
  },
});
