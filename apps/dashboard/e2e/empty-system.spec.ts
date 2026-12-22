import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { expect, test } from "./fixtures.js";

const DASHBOARD = join(import.meta.dirname, "..");

/** Runs one statement on the local D1 database of the running Workers. */
function sql(command: string): void {
  const config = join(DASHBOARD, "..", "api", "wrangler.toml");
  const state = join(DASHBOARD, ".wrangler", "e2e");
  const result = spawnSync(
    "pnpm",
    ["exec", "wrangler", "d1", "execute", "roi-local", "--local", "--command", command].concat(
      ["-c", config],
      ["-e", "e2e"],
      ["--persist-to", state],
    ),
    { cwd: DASHBOARD, encoding: "utf8", env: { ...process.env, CI: "true" } },
  );
  if (result.status !== 0) throw new Error(`wrangler d1 execute failed: ${result.stderr}`);
}

test.describe("REQ-DASH-011: Home without scored opportunities", () => {
  // The suite runs one test at a time, so no other test sees the emptied system.
  test.beforeAll(() => {
    sql("UPDATE opportunity SET pipeline_status = 'incomplete' WHERE pipeline_status = 'complete'");
  });
  test.afterAll(() => {
    sql(
      "UPDATE opportunity SET pipeline_status = 'complete' WHERE pipeline_status = 'incomplete' AND id <> 'o_e2e_incomplete'",
    );
  });

  test("REQ-DASH-011 AC4: an empty system explains itself instead of showing zeros", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto("/");
    await expect(page.getByText("No opportunities have been scored yet")).toBeVisible();
    await expect(page.locator("main dl")).toHaveCount(0);
    expect(await page.locator("main").innerText()).not.toMatch(/(?<![\d:])0(?![\d:])/u);
  });
});
