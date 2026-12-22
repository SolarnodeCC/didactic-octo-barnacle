import { expect, test } from "./fixtures.js";

const HIDE_ID = "o_e2e_hide";

test.describe("REQ-ADM-001, REQ-ADM-002, REQ-DASH-008, REQ-DASH-012: admin flows", () => {
  test("REQ-ADM-001: an admin hides an opportunity and shows it again", async ({ page, as }) => {
    await as("admin");
    await page.goto(`/opportunities/${HIDE_ID}`);
    await page.getByLabel(/Reason for hiding/).fill("Bad extraction reached the dashboard.");
    await page.getByRole("button", { name: "Hide opportunity" }).click();
    await expect(page.getByText("Hidden by")).toBeVisible();
    await page.goto("/opportunities");
    await expect(page.getByRole("link", { name: "Hide Target" })).toHaveCount(0);
    await page.goto(`/opportunities/${HIDE_ID}`);
    await page.getByRole("button", { name: "Show again" }).click();
    await expect(page.getByRole("button", { name: "Hide opportunity" })).toBeVisible();
    await page.goto("/opportunities");
    await expect(page.getByRole("link", { name: "Hide Target" })).toBeVisible();
  });

  test("REQ-ADM-001 AC2: a viewer who opens a hidden opportunity sees not found", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto("/opportunities/o_e2e_hidden");
    await expect(page.locator("main h1")).toHaveText(/not found/i);
  });

  test("REQ-ADM-002: an admin sees the rerun form, and a rerun without the Workflow says so", async ({
    page,
    as,
  }) => {
    await as("admin");
    await page.goto("/opportunities/o_e2e_example");
    await expect(page.getByRole("heading", { name: "Run the pipeline again" })).toBeVisible();
    await page.getByRole("button", { name: "Run again from the start" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
  });

  test("REQ-DASH-008: usage and cost shows the seeded totals, and a viewer is refused", async ({
    page,
    as,
  }) => {
    await as("admin");
    await page.goto("/admin/usage");
    await expect(page.getByRole("heading", { name: "Usage and cost" })).toBeVisible();
    await expect(page.getByText("Model calls")).toBeVisible();
    await expect(page.getByRole("term").filter({ hasText: "Input tokens" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Per day" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Per agent" })).toBeVisible();
    await expect(page.getByText("estimated").first()).toBeVisible();
    await as("viewer");
    await page.goto("/admin/usage");
    await expect(page.locator("main h1")).toHaveText(/not found/i);
  });

  test("REQ-DASH-012: pipeline health shows the last OpenAlex run and the incomplete count", async ({
    page,
    as,
  }) => {
    await as("admin");
    await page.goto("/admin/pipeline");
    await expect(page.getByRole("heading", { name: "Pipeline health" })).toBeVisible();
    await expect(page.getByText("OpenAlex")).toBeVisible();
    await expect(page.getByRole("link", { name: "usage and cost" })).toHaveAttribute(
      "href",
      "/admin/usage",
    );
    await expect(page.getByText(/incomplete/i).first()).toBeVisible();
  });
});

test.describe("REQ-ACC-002, REQ-ACC-006: invitations and users", () => {
  test("REQ-ACC-002 AC5: an admin sees a pending invitation", async ({ page, as }) => {
    await as("admin");
    await page.goto("/admin/invitations");
    await expect(page.getByText("new@e2e.example")).toBeVisible();
    await expect(page.getByText(/pending/i).first()).toBeVisible();
  });

  test("REQ-ACC-006: an admin deactivates a user, and that session is refused", async ({
    page,
    as,
    context,
    baseURL,
  }) => {
    await as("admin");
    await page.goto("/admin/users");
    await expect(page.getByText("spare@e2e.example")).toBeVisible();
    const spare = page.locator("li").filter({ hasText: "spare@e2e.example" });
    await spare.getByRole("button", { name: "Deactivate" }).click();
    await expect(spare.getByText("Deactivated", { exact: true })).toBeVisible();
    await as("spare");
    await page.goto("/opportunities");
    await expect(page).toHaveURL(/\/sign-in/);
    void context;
    void baseURL;
  });
});

test.describe("REQ-NFR-012: the role matrix in the browser", () => {
  test("REQ-NFR-012: a viewer reads the brief and cannot open admin pages or write", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto("/opportunities/o_e2e_example/brief");
    await expect(page.locator("h1")).toBeVisible();
    await page.goto("/opportunities/o_e2e_example");
    await expect(page.getByRole("button", { name: "Save review" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Hide opportunity" })).toHaveCount(0);
    for (const path of ["/admin/users", "/admin/pipeline", "/admin/usage", "/admin/invitations"]) {
      await page.goto(path);
      await expect(page.locator("main h1")).toHaveText(/not found/i);
    }
  });

  test("REQ-NFR-012: an analyst can review and cannot open admin pages", async ({ page, as }) => {
    await as("analyst");
    await page.goto("/opportunities/o_e2e_example");
    await expect(page.getByRole("button", { name: "Save review" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Hide opportunity" })).toHaveCount(0);
    await page.goto("/admin/users");
    await expect(page.locator("main h1")).toHaveText(/not found/i);
  });
});
