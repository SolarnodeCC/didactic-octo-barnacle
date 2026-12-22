import { expect, expiredSession, signInWith, test } from "./fixtures.js";

const HOSTILE_ID = "o_e2e_hostile";

test.describe("REQ-DASH-014: expired sessions and forbidden pages", () => {
  test("REQ-DASH-014 AC2: an expired session returns to sign-in and keeps the requested page", async ({
    page,
    context,
    baseURL,
  }) => {
    await signInWith(context, expiredSession(), baseURL ?? "");
    await page.goto("/opportunities?band=High");
    await expect(page).toHaveURL(/\/sign-in\?expired=1&next=/);
    await expect(page.getByText("Your session has ended")).toBeVisible();
  });

  test("REQ-DASH-014 AC1: a forbidden admin page and a missing page use the same wording", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto("/admin/users");
    const forbidden = await page.locator("main").innerText();
    await page.goto("/this-page-does-not-exist");
    const missing = await page.locator("main").innerText();
    expect(forbidden).toContain("This page does not exist, or you do not have access to it.");
    expect(missing).toContain("This page does not exist, or you do not have access to it.");
  });
});

test.describe("REQ-NFR-013: hostile fixtures in the browser", () => {
  test("REQ-NFR-013 AC4: script tags, a javascript URL, and a long string render as text", async ({
    page,
    as,
    seen,
  }) => {
    await as("viewer");
    await page.goto(`/opportunities/${HOSTILE_ID}`);
    await expect(page.getByText("<script>alert(1)</script>").first()).toBeVisible();
    await expect(page.getByText("javascript:alert(1)").first()).toBeVisible();
    await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0);
    await expect(page.locator("main")).toBeVisible();
    expect(seen.Dialogs).toEqual([]);
    await page.goto(`/opportunities/${HOSTILE_ID}/brief`);
    await expect(page.getByText("<script>alert(1)</script>").first()).toBeVisible();
    expect(seen.Dialogs).toEqual([]);
  });
});

test.describe("REQ-NFR-014: request integrity from the browser suite", () => {
  test("REQ-NFR-014 AC4: a tokenless write is refused and changes nothing", async ({
    page,
    as,
    baseURL,
  }) => {
    await as("analyst");
    await page.goto("/opportunities/o_e2e_example");
    const before = await page.getByText(/State:/).innerText();
    const response = await page.request.post("/api/v1/opportunities/o_e2e_example/reviews", {
      data: { ScoreId: "sc_o_e2e_example_2", State: "confirmed" },
      headers: { Origin: baseURL ?? "" },
    });
    expect(response.status()).toBe(403);
    await page.reload();
    await expect(page.getByText(/State:/)).toHaveText(before);
  });
});
