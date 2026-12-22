import { type Locator, type Page } from "@playwright/test";

import { expect, expiredSession, links, signInWith, test, workerLog } from "./fixtures.js";

/**
 * Acceptance criteria whose verification is an end-to-end test, asserted one by one against the
 * seeded data of apps/api/src/test/e2e-seed.ts (ADR 0177).
 */

const DETAIL_ID = "o_e2e_example";
const HOSTILE_ID = "o_e2e_hostile";
const DISPUTE_ID = "o_e2e_dispute";
const BROKEN_ID = "o_e2e_broken";

function rows(page: Page): Locator {
  return page.locator("main table tbody tr");
}

async function names(page: Page): Promise<string[]> {
  await expect(rows(page).first()).toBeVisible();
  return rows(page).getByRole("link").allInnerTexts();
}

function day(offset: number): string {
  return new Date(Date.now() + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function region(page: Page, name: string): Locator {
  return page.getByRole("region", { name, exact: true });
}

test.describe("REQ-DASH-001, REQ-SCORE-004, REQ-DASH-016: the detail", () => {
  test.beforeEach(async ({ page, as }) => {
    await as("viewer");
    await page.goto(`/opportunities/${DETAIL_ID}`);
  });

  test("REQ-DASH-001 AC1: shows the next steps of the startup concept", async ({ page }) => {
    const concept = region(page, "Startup concept");
    await expect(concept.getByRole("heading", { name: "Next steps" })).toBeVisible();
    await expect(concept.getByRole("listitem")).toHaveText([
      "Interview five heads of employee experience about focus time.",
      "Test a calendar-only prototype with one internal team.",
      "Review consent requirements for activity data with a privacy officer.",
    ]);
  });

  test("REQ-DASH-001 AC2, REQ-SCORE-004 AC2: each category shows its value, its fields, and their evidence", async ({
    page,
  }) => {
    const table = region(page, "Score categories").getByRole("table");
    const expected: [string, string, string][] = [
      ["Scientific novelty", "60", "research_analyst.Novelty: 60"],
      ["Market potential", "70", "market_analysis.TAM: EUR 8bn to 12bn"],
      ["Competitive gap", "50", "competition.GapStrength: 3"],
      ["Technical feasibility", "80", "relevance.TechnicalFeasibility: 80"],
      ["Strategic relevance", "90", "relevance.IndustryFit: 80"],
    ];
    await expect(table.locator("tbody tr")).toHaveCount(expected.length);
    for (const [category, value, field] of expected) {
      const row = table.getByRole("row", { name: category });
      await expect(row.getByRole("cell").first()).toHaveText(value);
      await expect(row).toContainText(field);
    }
    await expect(table.getByText("Quote from the publication")).toContainText(
      "Frequent switching between tasks reduced sustained focus.",
    );
    await expect(table.getByText("No evidence found")).toContainText("No market study was found.");
    await expect(table.locator('a[href="https://example.com/focus-tools"]')).toBeVisible();
  });

  test("REQ-DASH-001 AC4, REQ-SCORE-004 AC3: labels estimates, unverified competitors, and the input mode", async ({
    page,
  }) => {
    const score = page.getByLabel("Score", { exact: true });
    await expect(score.getByText("Estimate-based", { exact: true })).toBeVisible();
    await expect(score.getByText("Read from the abstract only")).toBeVisible();
    await expect(region(page, "Market").getByText("Estimate", { exact: true })).toHaveCount(2);
    const competitors = region(page, "Competition").getByRole("listitem");
    await expect(competitors).toHaveCount(3);
    await expect(competitors.getByText("Not verified", { exact: true })).toHaveCount(3);
    // A score that used no estimate has no such label.
    await page.goto("/opportunities/o_e2e_review");
    await expect(score.getByText("Read from the abstract only")).toBeVisible();
    await expect(score.getByText("Estimate-based")).toHaveCount(0);
  });

  test("REQ-DATA-010 AC3: links to the source and never to the stored PDF", async ({ page }) => {
    await expect(
      region(page, "Source publication").locator('a[href="https://doi.org/10.0000/example.0001"]'),
    ).toBeVisible();
    const targets = await page
      .locator("a[href], iframe[src], embed[src], object[data]")
      .evaluateAll((nodes) =>
        nodes.map((node) =>
          ["href", "src", "data"].map((name) => node.getAttribute(name) ?? "").join(""),
        ),
      );
    expect(targets.filter((target) => /pdf|doc_e2e/iu.test(target))).toEqual([]);
    expect(await page.content()).not.toContain("doc_e2e");
  });

  test("REQ-DASH-016 AC1, AC2: five elements with their named level, kill question, and stop criterion", async ({
    page,
  }) => {
    await expect(page.getByLabel("Score", { exact: true })).toContainText("Readiness: assumed");
    const evidence = region(page, "Evidence and validation brief");
    const expected: [string, string, string, string][] = [
      ["Problem", "E2 Documentary evidence", "Do teams that switch often", "no link to finished"],
      ["Customer", "E2 Documentary evidence", "own the budget", "none of five interviewed heads"],
      ["Market", "E1 ", "pay per user for productivity", "no employer in the interviews pays"],
      ["Reason to win", "E2 Documentary evidence", "beat static focus rules", "no more focus time"],
      ["Why now", "E0 Absent", "Has anything changed", "names a current reason to act"],
    ];
    await expect(evidence.locator("tbody tr")).toHaveCount(expected.length);
    for (const [index, [element, level, question, criterion]] of expected.entries()) {
      const row = evidence.locator("tbody tr").nth(index);
      await expect(row.getByRole("rowheader")).toHaveText(element);
      await expect(row.getByRole("cell").nth(0)).toContainText(level);
      await expect(row.getByRole("cell").nth(0)).toHaveText(/^E[0-3] \S+/u);
      await expect(row.getByRole("cell").nth(1)).toContainText(question);
      await expect(row.getByRole("cell").nth(2)).toContainText(criterion);
    }
    await expect(evidence.getByText("generated text with no evidence")).toBeVisible();
  });

  test("REQ-DASH-016 AC3: search results and the filter bar show no readiness", async ({
    page,
  }) => {
    await page.goto("/opportunities?q=focus+time");
    await expect(page.getByRole("link", { name: "AI Focus Planner" })).toBeVisible();
    await expect(page.getByRole("search")).toBeVisible();
    const text = await page.locator("main").innerText();
    expect(text).not.toMatch(/readiness|assumed|unproven|documented/iu);
    expect(await page.getByRole("search").innerHTML()).not.toMatch(/readiness/iu);
  });
});

test.describe("REQ-DASH-002, REQ-DASH-006, REQ-DASH-015: the list", () => {
  test("REQ-DASH-002 AC1: equal scores are sorted by publication date, newest first", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto("/opportunities?industry=aerospace-defense");
    expect(await names(page)).toEqual(["Tie Newer", "Tie Older"]);
    const scores = await rows(page).locator("td:nth-child(1)").allInnerTexts();
    expect(new Set(scores).size).toBe(1);
  });

  test("REQ-DASH-002 AC2: the date filter keeps only publications of the chosen days", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto("/opportunities");
    await page.getByLabel("From").fill("2026-08-16");
    await page.getByLabel("To").fill("2026-08-31");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/publishedFrom=2026-08-16/u);
    expect(await names(page)).toEqual(["Tie Newer"]);
    await expect(rows(page).locator("td:nth-child(4)")).toHaveText("20 Aug 2026");
  });

  test("REQ-DASH-002 AC3: the next page continues the ranking without repeating a row", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto("/opportunities");
    const seen: string[] = [];
    const scores: number[] = [];
    for (let visited = 1; visited <= 10; visited += 1) {
      await expect(rows(page).first()).toBeVisible();
      seen.push(
        ...(await rows(page)
          .getByRole("link")
          .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""))),
      );
      const cells = await rows(page).locator("td:nth-child(1)").allInnerTexts();
      scores.push(...cells.map((cell) => Number.parseInt(cell, 10)));
      const next = page.getByRole("link", { name: "Next page" });
      if ((await next.count()) === 0) {
        expect(visited).toBeGreaterThan(1);
        break;
      }
      await next.click();
      await expect(page.getByRole("link", { name: "First page" })).toBeVisible();
      await expect(page).toHaveURL((url) => url.searchParams.has("cursor"));
      await expect(rows(page).getByRole("link").first()).not.toHaveAttribute(
        "href",
        seen.at(-1) ?? "",
      );
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toContain("/opportunities/o_e2e_29");
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  test("REQ-DASH-006 AC2: a band is named in text in the list and by shape in the matrix", async ({
    page,
    as,
  }) => {
    await as("viewer");
    for (const band of ["Exceptional", "High", "Medium", "Low"]) {
      await page.goto(`/opportunities?band=${band}`);
      await expect(rows(page).first()).toBeVisible();
      for (const cell of await rows(page).locator("td:nth-child(1)").allInnerTexts()) {
        expect(cell).toMatch(new RegExp(`^\\d+\\s*${band}$`, "u"));
      }
    }
    await page.goto("/matrix");
    const chart = page.getByRole("group", { name: /Priority matrix/ });
    const shapes = new Map<string, Set<string>>();
    for (const point of await chart.getByRole("link").all()) {
      const band = /score \d+ (\w+),/u.exec((await point.getAttribute("aria-label")) ?? "")?.[1];
      const shape = await point.evaluate((node) => {
        const marker = node.querySelector("circle, rect, polygon");
        const corners = marker?.getAttribute("points")?.split(" ").length ?? 0;
        return `${marker?.tagName}${corners}`;
      });
      shapes.set(band ?? "", (shapes.get(band ?? "") ?? new Set()).add(shape));
    }
    expect([...shapes.keys()].sort()).toEqual(["Exceptional", "High", "Low", "Medium"]);
    // One shape per band, and no shape for two bands.
    expect([...shapes.values()].map((set) => set.size)).toEqual([1, 1, 1, 1]);
    expect(new Set([...shapes.values()].flatMap((set) => [...set])).size).toBe(4);
  });

  test("REQ-DASH-015 AC2, AC4: search from the keyboard, with a filter, and back to the ranking", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto("/opportunities?industry=banking");
    const box = page.getByRole("searchbox", { name: "Search by meaning" });
    // Reach the box with the keyboard alone.
    for (let step = 0; step < 40; step += 1) {
      if (await box.evaluate((node) => node === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(box).toBeFocused();
    await page.keyboard.type("finding");
    await page.keyboard.press("Enter");
    await expect(page.getByText("closest to your search first")).toBeVisible();
    const industries = await rows(page).locator("td:nth-child(4)").allInnerTexts();
    expect(industries.length).toBeGreaterThan(1);
    for (const industry of industries) expect(industry).toBe("Banking");

    await box.fill("");
    await box.press("Enter");
    await expect(page.getByText("highest score first")).toBeVisible();
    await expect(page.getByLabel("Industry")).toHaveValue("banking");
    const scores = (await rows(page).locator("td:nth-child(1)").allInnerTexts()).map((cell) =>
      Number.parseInt(cell, 10),
    );
    expect(scores.length).toBeGreaterThan(1);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });
});

test.describe("REQ-DASH-003, REQ-DASH-010, REQ-DASH-011: views", () => {
  test("REQ-DASH-003 AC2: the 20 most active topics by month, and all others as Other", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto("/trends?from=2026-09&to=2026-11");
    const table = page.getByRole("table", { name: /Publications per OpenAlex topic/ });
    const topics = await table.getByRole("rowheader").allInnerTexts();
    expect(topics).toHaveLength(21);
    expect(topics.slice(0, 20)).toEqual(
      Array.from({ length: 20 }, (_, index) => `Topic ${String(index + 1).padStart(2, "0")}`),
    );
    expect(topics[20]).toContain("Other");
    // September, October, November, and the total: two publications of one topic each in October.
    await expect(table.getByRole("row", { name: "Topic 01" }).getByRole("cell")).toHaveText([
      "0",
      "2",
      "0",
      "2",
    ]);
    await expect(table.getByRole("row", { name: "Other" }).getByRole("cell")).toHaveText([
      "0",
      "2",
      "0",
      "2",
    ]);
  });

  test("REQ-DASH-010 AC3: focus and hover show the values of a point, and Enter opens the detail", async ({
    page,
    as,
  }) => {
    await as("viewer");
    await page.goto("/matrix?industry=aerospace-defense");
    const chart = page.getByRole("group", { name: /Priority matrix/ });
    const point = chart.getByRole("link", { name: /^Tie Newer/ });
    const values = point.getByText(
      "Score 52 Medium · Market Potential 70 · Technical Feasibility 80",
    );
    await expect(values).toBeHidden();
    await point.focus();
    await expect(values).toBeVisible();
    await expect(point.getByText("Tie Newer", { exact: true })).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(values).toBeHidden();
    // The two points share a place, so the pointer reaches the one drawn last.
    await chart.getByRole("link").last().hover({ force: true });
    await expect(chart.getByText(/^Score 52 Medium/).last()).toBeVisible();
    await point.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/opportunities\/o_e2e_tie_b$/u);
  });

  test("REQ-DASH-010 AC4: the shared filters apply to the chart", async ({ page, as }) => {
    await as("viewer");
    await page.goto("/matrix");
    const points = page.getByRole("group", { name: /Priority matrix/ }).getByRole("link");
    expect(await points.count()).toBeGreaterThan(30);
    await page.getByLabel("Industry").selectOption("aerospace-defense");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/\/matrix\?.*industry=aerospace-defense/u);
    await expect(points).toHaveCount(2);
    await page.getByRole("checkbox", { name: "High" }).check();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText("No opportunities match these filters")).toBeVisible();
  });

  test("REQ-DASH-011 AC1: a later visit shows what was scored since, the total, and the top five", async ({
    page,
    as,
  }) => {
    await as("returning");
    await page.goto("/");
    await expect(page.getByText(/Since your last visit on/)).toBeVisible();
    const figure = (label: string) =>
      page
        .locator("dl > div")
        .filter({ has: page.getByText(label, { exact: true }) })
        .locator("dd");
    await expect(figure("Newly scored")).toHaveText("2");
    await expect(figure("Newly scored High or Exceptional")).toHaveText("1");
    const total = Number(await figure("Scored opportunities in total").innerText());
    expect(total).toBeGreaterThan(30);
    const top = (await rows(page).locator("td:nth-child(1)").allInnerTexts()).map((cell) =>
      Number.parseInt(cell, 10),
    );
    expect(top).toEqual([95, 92, 89, 86, 83]);
  });
});

test.describe("REQ-DASH-007: a dispute", () => {
  test("REQ-DASH-007 AC2, AC4: a dispute needs a reason, and keeps the opportunity in its place", async ({
    page,
    as,
  }) => {
    await as("analyst");
    const ranking = "/opportunities?industry=public-sector&band=Medium";
    await page.goto(ranking);
    const before = await names(page);
    expect(before).toContain("Dispute Target");

    await page.goto(`/opportunities/${DISPUTE_ID}`);
    await page.getByRole("radio", { name: "Dispute" }).check();
    await page.getByRole("button", { name: "Save review" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /\S/u })).toBeVisible();
    await page.reload();
    await expect(page.getByText("State: Not reviewed")).toBeVisible();

    await page.getByRole("radio", { name: "Dispute" }).check();
    await page.getByLabel(/^Reason/).fill("The market figure covers another segment.");
    await page.getByRole("button", { name: "Save review" }).click();
    await expect(page.getByText("State: Disputed")).toBeVisible();
    await expect(page.getByText("The market figure covers another segment.")).toBeVisible();

    await as("viewer");
    await page.goto(ranking);
    expect(await names(page)).toEqual(before);
    await expect(rows(page).filter({ hasText: "Dispute Target" })).toContainText("Disputed");
  });
});

test.describe("REQ-DASH-008: usage and cost", () => {
  test.beforeEach(async ({ page, as }) => {
    await as("admin");
    await page.goto("/admin/usage");
    await page.getByLabel("From day").fill(day(-5));
    await page.getByLabel("To day").fill(day(-4));
    await page.getByRole("button", { name: "Show usage" }).click();
    await expect(page).toHaveURL(new RegExp(`from=${day(-5)}&to=${day(-4)}`, "u"));
  });

  const cells = (page: Page, table: RegExp, row: string | RegExp) =>
    page.getByRole("table", { name: table }).getByRole("row", { name: row }).getByRole("cell");

  test("REQ-DASH-008 AC1: the totals of the chosen days", async ({ page }) => {
    const total = (label: string) =>
      page
        .locator("dl > div")
        .filter({ has: page.getByText(label, { exact: true }) })
        .locator("dd");
    await expect(total("Model calls")).toHaveText("5");
    await expect(total("Input tokens")).toHaveText("2,100");
    await expect(total("Output tokens")).toHaveText("380");
    await expect(total("Cost")).toHaveText("€1.55");
  });

  test("REQ-DASH-008 AC2: each day with its spend against the daily budget", async ({ page }) => {
    const days = page.getByRole("table", { name: /per day against the daily budget/ });
    await expect(days.locator("tbody tr")).toHaveCount(2);
    await expect(days.locator("tbody tr").nth(0).getByRole("cell")).toHaveText([
      "2",
      "1,500",
      "300",
      "€0.40",
      "€1.00",
      "40%",
    ]);
    await expect(days.locator("tbody tr").nth(1).getByRole("cell")).toHaveText([
      "3",
      "600",
      "80",
      "€1.15",
      "€2.00",
      "57.5%",
    ]);
  });

  test("REQ-DASH-008 AC3: per step, per agent with invalid and repaired shares, and per opportunity", async ({
    page,
  }) => {
    await expect(cells(page, /per pipeline step/, "triage")).toHaveText([
      "1",
      "200",
      "10",
      "€0.05",
    ]);
    await expect(cells(page, /per agent/, "Competition")).toHaveText(["2", "€0.40", "50%", "50%"]);
    await expect(cells(page, /per agent/, "Relevance")).toHaveText(["2", "€1.10", "0%", "—"]);
    await expect(page.getByText("mean €0.50, median €0.40, over 3 opportunities")).toBeVisible();
  });
});

test.describe("REQ-DASH-014: sessions and errors", () => {
  test("REQ-DASH-014 AC2: signing in after an expired session opens the requested page", async ({
    page,
    context,
    baseURL,
  }) => {
    await signInWith(context, expiredSession(), baseURL ?? "");
    await page.goto("/opportunities?band=High");
    await expect(page.getByText("Your session has ended")).toBeVisible();
    await page.getByLabel(/email/i).fill("viewer@e2e.example");
    await page.locator("main").getByRole("button").click();
    await expect(page).toHaveURL(/\/sign-in\/sent/u);
    await page.goto(`/link/continue?token=${links().Return}`);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/opportunities\?band=High$/u);
    await expect(rows(page).first()).toContainText("High");
  });

  test("REQ-DASH-014 AC3: an error shows no stack trace, and its reference is in the log", async ({
    page,
    as,
  }) => {
    await as("admin");
    await page.goto(`/opportunities/${BROKEN_ID}`);
    await expect(page.getByText("The opportunity could not be loaded.")).toBeVisible();
    const reference = await page.locator("main code").innerText();
    expect(reference.length).toBeGreaterThan(8);
    const html = await page.content();
    expect(html).not.toMatch(/\bat [\w.<>]+ \(|\.js:\d+:\d+|ScientificNovelty|InvalidStored/u);
    await expect
      .poll(() =>
        workerLog()
          .split("\n")
          .find((line) => line.includes(reference)),
      )
      .toContain("api.invalid_stored_data");
  });
});

test.describe("REQ-ACC-003, REQ-ACC-010, REQ-ACC-011: accounts", () => {
  test("REQ-ACC-003 AC4, AC5: an invited person who leaves has no account, and the link works until one exists", async ({
    page,
    as,
    browser,
    baseURL,
  }) => {
    const link = `/link/continue?token=${links().Leaving}`;
    const open = async () => {
      const context = await browser.newContext({ baseURL: baseURL ?? "", ignoreHTTPSErrors: true });
      const visitor = await context.newPage();
      await visitor.goto(link);
      await visitor.getByRole("button", { name: "Continue" }).click();
      return visitor;
    };
    const leaver = await open();
    await expect(leaver).toHaveURL(/\/welcome$/u);
    // The link grants the create-account screen and nothing else.
    await leaver.goto("/opportunities");
    await expect(leaver).not.toHaveURL(/\/opportunities$/u);
    expect((await leaver.request.get("/api/v1/opportunities")).status()).toBe(403);
    await leaver.context().close();

    await as("admin");
    await page.goto("/admin/users");
    await expect(page.getByText("viewer@e2e.example")).toBeVisible();
    await expect(page.getByText("leaving@e2e.example")).toHaveCount(0);

    const visitor = await open();
    await expect(visitor).toHaveURL(/\/welcome$/u);
    await visitor.getByLabel("Your name").fill("Lea Leaving");
    await visitor.getByRole("checkbox").check();
    await visitor.getByRole("button", { name: "Create account" }).click();
    await expect(visitor.locator("main h1")).toHaveText("Home");
    await visitor.context().close();
    await page.reload();
    await expect(page.getByText("leaving@e2e.example")).toBeVisible();

    const late = await open();
    await expect(late).toHaveURL(/\/link\/problem$/u);
    await late.context().close();
  });

  test("REQ-ACC-010 AC1: a name has 1 to 100 characters, and the email address is read-only", async ({
    page,
    as,
  }) => {
    await as("fresh");
    await page.goto("/settings");
    await expect(page.getByText("fresh@e2e.example")).toBeVisible();
    // The name is the only field of the page, so the address cannot be edited.
    await expect(page.locator("main").getByRole("textbox")).toHaveCount(1);
    const name = page.getByLabel("Name");
    await name.fill("");
    await page.getByRole("button", { name: "Save name" }).click();
    await expect(page.locator("main").getByRole("alert")).toBeVisible();
    await page.reload();
    await expect(name).toHaveValue("Finn Fresh");
    // The field takes no 101st character.
    await name.fill("");
    await name.pressSequentially("n".repeat(101));
    await expect(name).toHaveValue("n".repeat(100));
    await page.getByRole("button", { name: "Save name" }).click();
    await expect(page.getByRole("navigation", { name: "Account" })).toContainText("n".repeat(100));
  });

  test("REQ-ACC-010 AC2: shows the role and each sign-in with its time and device", async ({
    page,
    as,
  }) => {
    await as("returning");
    await page.goto("/settings");
    await expect(page.getByText("Role viewer")).toBeVisible();
    const signIns = page
      .getByRole("heading", { name: "Recent sign-ins" })
      .locator("xpath=..")
      .getByRole("listitem");
    await expect(signIns).toHaveCount(2);
    for (const text of await signIns.allInnerTexts()) {
      expect(text).toMatch(/\d{1,2} \w{3} 20\d\d.*\d{2}:\d{2}.* · end-to-end test/u);
    }
    await expect(signIns.filter({ hasText: "this session" })).toHaveCount(1);
  });

  test("REQ-ACC-011 AC1: every page links the terms, the privacy policy, and support", async ({
    page,
    as,
  }) => {
    const check = async (path: string) => {
      await page.goto(path);
      const footer = page.getByRole("contentinfo").getByRole("navigation", { name: "Legal" });
      for (const [name, href] of [
        ["Terms of use", "/legal/terms"],
        ["Privacy policy", "/legal/privacy"],
        ["Support", "/support"],
      ] as const) {
        await expect(footer.getByRole("link", { name }), path).toHaveAttribute("href", href);
      }
    };
    for (const path of ["/sign-in", "/sign-in/sent", "/link/problem", "/link/continue"]) {
      await check(path);
    }
    for (const path of ["/legal/terms", "/legal/privacy", "/support"]) await check(path);
    await as("admin");
    for (const path of ["/", "/opportunities", `/opportunities/${DETAIL_ID}`, "/matrix"]) {
      await check(path);
    }
    for (const path of ["/trends", "/settings", "/not-a-page"]) await check(path);
    for (const path of ["usage", "pipeline", "scoring", "operations", "invitations"]) {
      await check(`/admin/${path}`);
    }
    for (const path of ["users", "audit"]) await check(`/admin/${path}`);
  });

  test("REQ-ACC-011 AC2: the privacy policy names the processors and the retention periods", async ({
    page,
  }) => {
    await page.goto("/legal/privacy");
    const processors = page.getByRole("table", { name: /The processors/ });
    for (const name of ["Cloudflare", "Anthropic", "Resend", "Tavily"]) {
      await expect(processors.getByRole("rowheader", { name, exact: true })).toBeVisible();
    }
    const retention = page.getByRole("table", { name: /retention period/ });
    await expect(
      retention.getByRole("row", { name: "Your name, email address, and role" }),
    ).toContainText("Until you delete your account");
    await expect(
      retention.getByRole("row", { name: "Sign-in records and sessions" }),
    ).toContainText("6 months");
  });
});

test.describe("REQ-NFR-013: hostile text in every model field", () => {
  test("REQ-NFR-013 AC4: nothing executes and no page grows wider than the window", async ({
    page,
    as,
    seen,
  }) => {
    await as("viewer");
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 });
      for (const path of [
        `/opportunities/${HOSTILE_ID}`,
        `/opportunities/${HOSTILE_ID}/brief`,
        "/opportunities?industry=public-sector&band=Medium",
        "/opportunities?q=javascript",
        "/matrix?industry=public-sector",
      ]) {
        await page.goto(path);
        await expect(page.locator("h1")).toBeVisible();
        for (const details of await page.locator("details").all()) {
          await details.evaluate((node) => node.setAttribute("open", ""));
        }
        await expect(
          page.getByText("<script>alert(1)</script>").filter({ visible: true }).first(),
        ).toBeVisible();
        await expect(page.locator('[href^="javascript:" i], [src^="javascript:" i]')).toHaveCount(
          0,
        );
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect.soft(overflow, `${path} at ${width}`).toBeLessThanOrEqual(0);
      }
    }
    expect(seen.Dialogs).toEqual([]);
    expect(seen.Violations).toEqual([]);
  });
});
