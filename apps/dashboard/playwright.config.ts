import { defineConfig, devices } from "@playwright/test";

/**
 * The dashboard's end-to-end tests (REQ-DASH-006, ADR 0177): the OpenNext build and the API Worker
 * in one `wrangler dev` on HTTPS on this machine, with a seeded local D1 database (e2e/global-setup.ts).
 * Run `pnpm build` first. `E2E_CHROMIUM` points at a Chromium build other than Playwright's own.
 */
export const E2E_PORT = 8790;

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  timeout: 30_000,
  use: {
    baseURL: `https://localhost:${E2E_PORT}`,
    ignoreHTTPSErrors: true,
    trace: "off",
    launchOptions: process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {},
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    {
      name: "firefox",
      testMatch: /browsers\.spec\.ts/,
      use: { ...devices["Desktop Firefox"] },
    },
    {
      name: "webkit",
      testMatch: /browsers\.spec\.ts/,
      use: { ...devices["Desktop Safari"] },
    },
  ],
});
