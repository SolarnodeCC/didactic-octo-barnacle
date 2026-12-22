import { expect, test } from "./fixtures.js";

test.describe("REQ-NFR-017: a browser other than Chromium", () => {
  test("REQ-NFR-017 AC2: sign-in and the ranked list open", async ({ page, as }) => {
    await page.goto("/sign-in");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await as("viewer");
    await page.goto("/opportunities");
    await expect(page.locator("main h1")).toHaveText("Opportunities");
    await expect(page.locator("main table tbody tr").first()).toBeVisible();
  });
});
