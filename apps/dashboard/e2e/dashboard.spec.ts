import { accessibilityViolations, expect, test } from "./fixtures.js";

const DETAIL_ID = "o_e2e_example";

test.describe("REQ-NFR-007: anonymous requests", () => {
  test("REQ-NFR-007 AC1: a page sends an anonymous visitor to sign-in and the API refuses", async ({
    page,
    request,
    seen,
  }) => {
    await page.goto("/opportunities");
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fopportunities$/);
    expect(seen.Violations).toEqual([]);
    const response = await request.get("/api/v1/opportunities");
    expect(response.status()).toBe(401);
  });
});

test.describe("REQ-DASH-006: accessibility in a browser", () => {
  for (const path of [
    "/sign-in",
    "/sign-in/sent",
    "/link/problem",
    "/link/continue",
    "/legal/terms",
    "/legal/privacy",
    "/support",
  ]) {
    test(`REQ-DASH-006 AC1: ${path} has no WCAG 2.2 A or AA violation`, async ({ page, seen }) => {
      await page.goto(path);
      expect(await accessibilityViolations(page)).toEqual([]);
      expect(seen.Violations).toEqual([]);
    });
  }

  for (const path of [
    "/",
    "/opportunities",
    `/opportunities/${DETAIL_ID}`,
    `/opportunities/${DETAIL_ID}/brief`,
    "/matrix",
    "/trends",
    "/settings",
  ]) {
    test(`REQ-DASH-006 AC1: ${path} has no WCAG 2.2 A or AA violation for a signed-in analyst`, async ({
      page,
      as,
      seen,
    }) => {
      await as("analyst");
      await page.goto(path);
      await expect(page.locator(path.endsWith("/brief") ? "h1" : "main h1")).toBeVisible();
      expect(await accessibilityViolations(page)).toEqual([]);
      expect(seen.Violations).toEqual([]);
    });
  }
});

test.describe("REQ-DASH-002: ranking and filters", () => {
  test("REQ-DASH-002 AC1, AC3: ranks by score, leaves out hidden and incomplete ones, and pages", async ({
    page,
    as,
    seen,
  }) => {
    await as("viewer");
    await page.goto("/opportunities");
    const rows = page.locator("main table tbody tr");
    await expect(rows.first()).toBeVisible();
    const scores = await rows.locator("td:nth-child(2)").allInnerTexts();
    const numbers = scores.map((text) => Number.parseInt(text, 10));
    expect(numbers.length).toBeGreaterThan(1);
    expect([...numbers].sort((a, b) => b - a)).toEqual(numbers);
    await expect(page.getByText("Hidden", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /next/i })).toBeVisible();
    expect(seen.Violations).toEqual([]);
  });

  test("REQ-DASH-002 AC2: the band filter keeps only opportunities of that band", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto("/opportunities");
    await page.getByRole("checkbox", { name: "High" }).check();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/band=High/);
    const bands = await page.locator("main table tbody tr").allInnerTexts();
    expect(bands.length).toBeGreaterThan(0);
    for (const row of bands) expect(row).toContain("High");
  });
});

test.describe("REQ-DASH-001: the opportunity detail", () => {
  test("REQ-DASH-001 AC1: shows the score, band, startup concept, next steps, and the source link", async ({
    page,
    as,
    seen,
  }) => {
    await as("viewer");
    await page.goto("/opportunities");
    await page.getByRole("link", { name: "AI Focus Planner" }).click();
    await expect(page).toHaveURL(new RegExp(`/opportunities/${DETAIL_ID}$`));
    await expect(page.getByRole("heading", { name: "Startup concept" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Source publication" })).toBeVisible();
    await expect(
      page.locator('a[href^="https://doi.org/"], a[href^="https://arxiv.org/abs/"]'),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Open the print-ready brief" })).toHaveAttribute(
      "href",
      `/opportunities/${DETAIL_ID}/brief`,
    );
    await expect(page.getByText("74").first()).toBeVisible();
    await expect(page.getByText("High").first()).toBeVisible();
    expect(seen.Violations).toEqual([]);
  });
});

test.describe("REQ-DASH-003: trends", () => {
  test("REQ-DASH-003 AC1: shows opportunities per industry over time", async ({ page, as }) => {
    await as("viewer");
    await page.goto("/trends");
    await expect(page.locator("main h1")).toHaveText(/Trends/);
    await expect(page.getByText("Life sciences").first()).toBeVisible();
  });
});

test.describe("REQ-ADM-004: admin screens", () => {
  test("REQ-ADM-004: an admin opens operations, invitations, users, and the audit log", async ({
    page,
    as,
    seen,
  }) => {
    await as("admin");
    for (const path of [
      "/admin/operations",
      "/admin/invitations",
      "/admin/users",
      "/admin/audit",
      "/admin/pipeline",
      "/admin/usage",
      "/admin/scoring",
      "/admin/operations",
    ]) {
      await page.goto(path);
      await expect(page.locator("main h1")).toBeVisible();
    }
    expect(seen.Violations).toEqual([]);
  });

  test("REQ-DASH-014 AC1: a viewer who opens an admin path sees not found", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto("/admin/users");
    await expect(page.locator("main h1")).toHaveText(/not found/i);
  });
});

test.describe("REQ-NFR-013: untrusted text in a browser", () => {
  test("REQ-NFR-013 AC1: a user name and a startup name with markup render as text", async ({
    page,
    as,
    seen,
  }) => {
    await as("admin");
    await page.goto("/opportunities");
    await expect(page.getByText("<script>alert(1)</script> Labs")).toBeVisible();
    await expect(page.getByText('<img src=x onerror="alert(1)">').first()).toBeVisible();
    expect(seen.Dialogs).toEqual([]);
  });
});
