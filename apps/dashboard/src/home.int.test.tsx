import { type HomeResponse, type OpportunityListItem } from "@roi/models";
import { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HomeView } from "./components/home-view";
import { type SignedInUser } from "./lib/me";
import { checkAccessibility } from "./test/axe";

function page(view: ReactElement): string {
  return `<!DOCTYPE html>${renderToStaticMarkup(
    <html lang="en">
      <head>
        <title>Home</title>
      </head>
      <body>{view}</body>
    </html>,
  )}`;
}

const ME: SignedInUser = {
  Kind: "user",
  OrganizationId: "org_1",
  User: {
    Id: "usr_1",
    Email: "ada@example.com",
    Name: "Ada",
    Role: "viewer",
    Status: "active",
    CreatedAt: "2026-12-14T00:00:00.000Z",
  },
};

function item(id: string, score: number): OpportunityListItem {
  return {
    Id: id,
    Title: `Finding ${id}`,
    StartupName: null,
    Industries: ["banking"],
    Score: score,
    Band: score >= 90 ? "Exceptional" : score >= 70 ? "High" : "Medium",
    Categories: {
      ScientificNovelty: 60,
      MarketPotential: 70,
      CompetitiveGap: 50,
      TechnicalFeasibility: 80,
      StrategicRelevance: 90,
    },
    ReviewState: "unreviewed",
    DecisionStatus: "undecided",
    Publication: { Id: `pub_${id}`, Title: "A paper", PublishedAt: "2026-09-15" },
  };
}

const TOP = [item("o_a", 95), item("o_b", 82), item("o_c", 71)];

function home(overrides: Partial<HomeResponse>): HomeResponse {
  return {
    LastVisitAt: "2026-12-13T08:15:00.000Z",
    SinceLastVisit: { Scored: 7, HighOrExceptional: 2 },
    TotalScored: 140,
    Top: TOP,
    LatestDataUpdateAt: "2026-12-14T10:30:00.000Z",
    ...overrides,
  };
}

const view = (data: HomeResponse) => page(<HomeView me={ME} result={{ Kind: "ok", Home: data }} />);

describe("REQ-DASH-011: Home", () => {
  it("REQ-DASH-011 AC1, AC3: shows what is new since the last visit, the total, the top opportunities, and the latest update", async () => {
    const { document, violations } = await checkAccessibility(view(home({})));
    expect(violations).toEqual([]);
    const figures = [...document.querySelectorAll("dl > div")].map((entry) => [
      entry.querySelector("dt")?.textContent,
      entry.querySelector("dd")?.textContent,
    ]);
    expect(figures).toEqual([
      ["Newly scored", "7"],
      ["Newly scored High or Exceptional", "2"],
      ["Scored opportunities in total", "140"],
    ]);
    const text = document.body.textContent ?? "";
    expect(text).toContain("Since your last visit on 13 Dec 2026, 08:15 UTC");
    expect(text).toContain("Latest completed data update: 14 Dec 2026, 10:30 UTC.");
    expect(
      [...document.querySelectorAll("table tbody a")].map((link) => link.getAttribute("href")),
    ).toEqual(["/opportunities/o_a", "/opportunities/o_b", "/opportunities/o_c"]);
  });

  it("REQ-DASH-011 AC4: a first visit shows totals only", async () => {
    const { document } = await checkAccessibility(
      view(home({ LastVisitAt: null, SinceLastVisit: null })),
    );
    expect(document.querySelectorAll("dl > div")).toHaveLength(1);
    expect(document.body.textContent).toContain("Welcome. These are the totals so far");
    expect(document.body.textContent).not.toContain("Since your last visit");
  });

  it("REQ-DASH-011 AC4: a system without scored opportunities explains instead of showing zeros", async () => {
    const { document, violations } = await checkAccessibility(
      view(
        home({
          LastVisitAt: null,
          SinceLastVisit: null,
          TotalScored: 0,
          Top: [],
          LatestDataUpdateAt: null,
        }),
      ),
    );
    expect(violations).toEqual([]);
    const text = document.body.textContent ?? "";
    expect(text).toContain("No opportunities have been scored yet");
    expect(text).toContain("No daily data update has completed yet.");
    expect(document.querySelector("dl")).toBeNull();
    expect(document.querySelector("table")).toBeNull();
  });

  it("REQ-DASH-014 AC3: a failed read shows the reference and a way on", () => {
    const html = page(<HomeView me={ME} result={{ Kind: "error", Reference: "ref_7" }} />);
    expect(html).toContain("ref_7");
    expect(html).toContain('href="/opportunities"');
  });
});
