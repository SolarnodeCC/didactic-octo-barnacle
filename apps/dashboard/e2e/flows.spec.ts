import { accessibilityViolations, expect, links, test } from "./fixtures.js";

const DETAIL_ID = "o_e2e_example";
const REVIEW_ID = "o_e2e_review";
const DECIDE_ID = "o_e2e_decide";
const ARXIV_ID = "o_e2e_arxiv";

test.describe("REQ-ACC-004, REQ-ACC-001: sign-in and invitation in the browser", () => {
  test("REQ-ACC-001 AC2: the sign-in screen has no registration form", async ({ page }) => {
    await page.goto("/sign-in");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: /create account|register|sign up/i }),
    ).toHaveCount(0);
    await expect(page.getByRole("link", { name: /google|github|microsoft/i })).toHaveCount(0);
  });

  test("REQ-ACC-004 AC6: a plain GET of the sign-in link does not consume it, and Continue signs in", async ({
    page,
    request,
  }) => {
    const token = links().SignIn;
    const first = await request.get(`/link/continue?token=${token}`);
    expect(first.ok()).toBe(true);
    await page.goto(`/link/continue?token=${token}`);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("main h1")).toHaveText("Home");
  });

  test("REQ-ACC-003, REQ-ACC-011, REQ-DASH-006: an invitation opens create-account, the legal links, and axe", async ({
    page,
    seen,
  }) => {
    await page.goto(`/link/continue?token=${links().Invitation}`);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/welcome$/);
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    await expect(page.getByText("new@e2e.example")).toBeVisible();
    await expect(page.getByLabel("Your name")).toBeVisible();
    await expect(page.getByRole("link", { name: "terms of use", exact: true })).toHaveAttribute(
      "href",
      "/legal/terms",
    );
    await expect(page.getByRole("link", { name: "privacy policy", exact: true })).toHaveAttribute(
      "href",
      "/legal/privacy",
    );
    expect(await accessibilityViolations(page)).toEqual([]);
    expect(seen.Violations).toEqual([]);
    await page.getByLabel("Your name").fill("New Viewer");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("main h1")).toHaveText("Home");
  });
});

test.describe("REQ-DASH-001, REQ-SCORE-004, REQ-SCORE-008, REQ-DASH-016: the detail", () => {
  test("REQ-SCORE-004 AC2, REQ-DASH-001 AC2: the five categories show their explanation", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto(`/opportunities/${DETAIL_ID}`);
    await expect(page.getByRole("heading", { name: "Score categories" })).toBeVisible();
    await expect(page.getByRole("rowheader", { name: "Scientific novelty" })).toBeVisible();
    await expect(page.getByText("Derived from")).toBeVisible();
    await expect(page.getByText("research_analyst.Novelty").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Agent outputs" })).toBeVisible();
    await expect(page.getByText("Read from the abstract only").first()).toBeVisible();
  });

  test("REQ-DASH-016, REQ-SCORE-008: readiness, evidence levels, and the validation brief", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto(`/opportunities/${DETAIL_ID}`);
    await expect(page.getByText("Readiness: assumed").first()).toBeVisible();
    await expect(
      page.getByText("The readiness label is not the score and does not rank"),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Evidence and validation brief" }),
    ).toBeVisible();
    await expect(page.getByText("E2 Documentary evidence").first()).toBeVisible();
    await expect(page.getByText("E0 Absent")).toBeVisible();
    await expect(
      page.getByText("The kill questions and stop criteria are generated text with no evidence"),
    ).toBeVisible();
    await page.goto("/opportunities");
    await expect(page.getByText("Readiness:")).toHaveCount(0);
    await page.goto("/matrix");
    await expect(page.getByText("Readiness:")).toHaveCount(0);
    await page.goto("/");
    await expect(page.getByText("Readiness:")).toHaveCount(0);
  });

  test("REQ-DASH-001 AC1: a publication without a DOI links to arXiv", async ({ page, as }) => {
    await as("viewer");
    await page.goto(`/opportunities/${ARXIV_ID}`);
    await expect(page.locator('a[href="https://arxiv.org/abs/2601.00001"]')).toBeVisible();
  });
});

test.describe("REQ-DASH-002, REQ-DASH-007, REQ-DASH-015: filters and search", () => {
  test("REQ-DASH-002 AC2: industry, date, review state, and decision filters", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto("/opportunities");
    await page.getByLabel("Industry").selectOption("life-sciences");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/industry=life-sciences/);
    const industries = await page.locator("main table tbody tr td:nth-child(3)").allInnerTexts();
    expect(industries.length).toBeGreaterThan(0);
    for (const cell of industries) expect(cell).toContain("Life sciences");

    await page.goto("/opportunities");
    await page.getByLabel("From").fill("2026-09-01");
    await page.getByLabel("To").fill("2026-09-30");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/publishedFrom=2026-09-01/);
    await expect(page.locator("main table tbody tr").first()).toBeVisible();

    await page.goto("/opportunities");
    await page.getByRole("checkbox", { name: "Not reviewed" }).check();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/reviewState=unreviewed/);
    await expect(page.locator("main table tbody tr").first()).toContainText("Not reviewed");

    await page.goto("/opportunities");
    await page.getByRole("checkbox", { name: "Undecided" }).check();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/decisionStatus=undecided/);
    await expect(page.locator("main table tbody tr").first()).toContainText("Undecided");
  });

  test("REQ-DASH-015: search by meaning, a short query, an empty result, and clearing", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto("/opportunities");
    await expect(page.getByLabel("Search by meaning")).toBeVisible();
    await page.getByLabel("Search by meaning").fill("ab");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText("Enter 3 to 300 characters.")).toBeVisible();

    await page.getByLabel("Search by meaning").fill("focus time");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText("closest to your search first")).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Similarity" })).toBeVisible();
    await expect(page.getByRole("link", { name: "AI Focus Planner" })).toBeVisible();

    await page.getByLabel("Search by meaning").fill("zzzznotfound");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText("No opportunities match this description")).toBeVisible();

    await page.getByRole("link", { name: "Clear filters" }).click();
    await expect(page).toHaveURL(/\/opportunities$/);
    await expect(page.getByText("highest score first")).toBeVisible();
  });
});

test.describe("REQ-DASH-003, REQ-DASH-010, REQ-DASH-011, REQ-DASH-009: other views", () => {
  test("REQ-DASH-003: trend counts and the 24-month limit", async ({ page, as }) => {
    await as("viewer");
    await page.goto("/trends");
    await expect(page.getByRole("heading", { name: "Opportunities per industry" })).toBeVisible();
    await expect(page.getByText("Life sciences").first()).toBeVisible();
    const counts = await page
      .getByRole("table", { name: /Complete opportunities per industry/ })
      .locator("tbody td")
      .allInnerTexts();
    expect(counts.some((text) => Number.parseInt(text, 10) > 0)).toBe(true);
    await page.getByLabel("From month").fill("2024-01");
    await page.getByLabel("To month").fill("2026-12");
    await page.getByRole("button", { name: "Show trends" }).click();
    await expect(page.getByText("at most 24 months apart")).toBeVisible();
  });

  test("REQ-DASH-010: the matrix chart and its table", async ({ page, as }) => {
    await as("viewer");
    await page.goto("/matrix");
    await expect(page.getByRole("group", { name: /Priority matrix/ })).toBeVisible();
    await expect(page.getByText(/Pursue now/).first()).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Quadrant" })).toBeVisible();
    await expect(page.getByRole("link", { name: "AI Focus Planner", exact: true })).toBeVisible();
  });

  test("REQ-DASH-011: Home totals, a first visit, and no hidden or incomplete rows", async ({
    page,
    as,
  }) => {
    await as("fresh");
    await page.goto("/");
    await expect(page.getByText("Welcome. These are the totals so far")).toBeVisible();
    await expect(page.getByText("Scored opportunities in total")).toBeVisible();
    const total = page.locator("dl dd").last();
    await expect(total).not.toHaveText("0");
    await expect(page.getByRole("link", { name: "Hidden" })).toHaveCount(0);
    await expect(page.getByText("Latest completed data update")).toBeVisible();
  });

  test("REQ-DASH-009: the print-ready brief holds the score, categories, and source", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto(`/opportunities/${DETAIL_ID}/brief`);
    await expect(page.locator("h1")).toBeVisible();
    await expect(
      page.locator("p").filter({ hasText: "Score" }).filter({ hasText: "74" }),
    ).toBeVisible();
    await expect(page.getByText("74")).toBeVisible();
    await expect(page.getByText("Scientific novelty")).toBeVisible();
    await expect(page.locator('a[href^="https://doi.org/"]')).toBeVisible();
    await expect(page.getByText("score model v1")).toBeVisible();
  });
});

test.describe("REQ-DASH-007, REQ-DASH-004: review and decision in the browser", () => {
  test("REQ-DASH-007, REQ-SCORE-007: an analyst confirms a score and the list marks it Validated", async ({
    page,
    as,
  }) => {
    await as("analyst");
    await page.goto(`/opportunities/${REVIEW_ID}`);
    await expect(page.getByText("State: Not reviewed")).toBeVisible();
    await page.getByRole("button", { name: "Save review" }).click();
    await expect(page.getByText("State: Confirmed")).toBeVisible();
    await expect(page.getByText("Validated").first()).toBeVisible();
    await expect(page.getByText("Evidence-backed")).toBeVisible();
    await page.goto("/opportunities?reviewState=confirmed");
    await expect(page.getByRole("link", { name: "Review Target" })).toBeVisible();
    await expect(page.getByText("Validated").first()).toBeVisible();
  });

  test("REQ-DASH-007 AC2: a viewer sees the review state and no review action", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto(`/opportunities/${REVIEW_ID}`);
    await expect(page.getByText(/State:/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Save review" })).toHaveCount(0);
  });

  test("REQ-DASH-004: an analyst records a decision and a viewer sees it without an action", async ({
    page,
    as,
  }) => {
    await as("analyst");
    await page.goto(`/opportunities/${DECIDE_ID}`);
    await page.getByLabel("New status").selectOption("pursued");
    await page.getByLabel(/Decision note/).fill("Pilot with one team.");
    await page.getByRole("button", { name: "Record status" }).click();
    await expect(page.getByText("Status: Pursued")).toBeVisible();
    await expect(page.getByText("Pilot with one team.")).toBeVisible();
  });

  test("REQ-DASH-004 AC1: a viewer sees the decision and no form", async ({ page, as }) => {
    await as("viewer");
    await page.goto(`/opportunities/${DECIDE_ID}`);
    await expect(page.getByText(/Status:/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Record status" })).toHaveCount(0);
  });
});

test.describe("REQ-ACC-010, REQ-DASH-006: settings", () => {
  test("REQ-ACC-010: a user changes their name, sees the role and sessions, and ends the others", async ({
    page,
    as,
    seen,
  }) => {
    await as("analyst");
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Account settings" })).toBeVisible();
    await expect(page.getByText("analyst@e2e.example")).toBeVisible();
    await expect(page.getByText("Role analyst")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Recent sign-ins" })).toBeVisible();
    await expect(page.getByText("this session")).toBeVisible();
    expect(await accessibilityViolations(page)).toEqual([]);
    expect(seen.Violations).toEqual([]);
    await page.getByLabel("Name").fill("Ann Analyst Updated");
    await page.getByRole("button", { name: "Save name" }).click();
    await expect(page.getByLabel("Name")).toHaveValue("Ann Analyst Updated");
    await page.getByRole("button", { name: "End other sessions" }).click();
    await expect(page.getByText("ended").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Delete account" })).toBeVisible();
  });
});
