import { defineConfig } from "vitest/config";

// The key set of the Access team is a stub in the tests, so they run without network access.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    setupFiles: ["../../test-support/no-network.ts"],
    coverage: {
      include: ["src/**/*.ts"],
      // index.ts only re-exports.
      exclude: ["src/**/*.test.ts", "src/index.ts"],
      reporter: ["text", "json-summary"],
    },
  },
});
