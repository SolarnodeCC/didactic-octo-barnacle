import { type OpportunityListItem } from "@roi/models";
import { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OpportunitiesView, OpportunityDetailView } from "./components/opportunity-views";
import { parseFilters } from "./lib/list-query";
import { type SignedInUser } from "./lib/me";
import { checkAccessibility } from "./test/axe";
import { exampleDetail } from "./test/example";

function page(view: ReactElement): string {
  return `<!DOCTYPE html>${renderToStaticMarkup(
    <html lang="en">
      <head>
        <title>Opportunities</title>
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
    Role: "analyst",
    Status: "active",
    CreatedAt: "2026-12-14T00:00:00.000Z",
  },
};

const HOSTILE = `<script>window.__hit=1</script><img src=x onerror=alert(1)>${"y".repeat(400)}`;

function item(id: string, score: number, title = "A finding"): OpportunityListItem {
  return {
    Id: id,
    Title: title,
    StartupName: id === "opp_2" ? null : "FocusPlan",
    Industries: ["public-sector"],
    Score: score,
    Band: score >= 85 ? "Exceptional" : score >= 70 ? "High" : score >= 40 ? "Medium" : "Low",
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

describe("REQ-DASH-002: the opportunity list page", () => {
  it("REQ-DASH-002, REQ-DASH-006 AC1: the ranked list has no WCAG 2.2 A or AA violation", async () => {
    const html = page(
      <OpportunitiesView
        me={ME}
        filters={parseFilters({ band: "High", cursor: "c1" })}
        result={{ Kind: "ok", Items: [item("opp_1", 91), item("opp_2", 72)], Next: "c2" }}
      />,
    );
    const { document, violations } = await checkAccessibility(html);
    expect(violations).toEqual([]);
    const rows = [...document.querySelectorAll("tbody tr")];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("91");
    expect(rows[0]?.querySelector("a")?.getAttribute("href")).toBe("/opportunities/opp_1");
    const pages = [...document.querySelectorAll('nav[aria-label="Pages"] a')];
    expect(pages.map((link) => link.getAttribute("href"))).toEqual([
      "/opportunities?band=High",
      "/opportunities?band=High&cursor=c2",
    ]);
    expect(
      document.querySelector('input[name="band"][value="High"]')?.hasAttribute("checked"),
    ).toBe(true);
  });

  it("REQ-NFR-013 AC4: a hostile title stays text and does not break out", async () => {
    const { document } = await checkAccessibility(
      page(
        <OpportunitiesView
          me={ME}
          filters={parseFilters({})}
          result={{ Kind: "ok", Items: [item("opp_2", 50, HOSTILE)], Next: null }}
        />,
      ),
    );
    expect(document.querySelectorAll("script, img")).toHaveLength(0);
    expect(document.querySelector("tbody a")?.textContent).toBe(HOSTILE);
    expect(document.querySelector("tbody a")?.className).toContain("break-anywhere");
  });

  it("REQ-DASH-014 AC3: a failed read shows the API reference and no stack trace", async () => {
    const html = page(
      <OpportunitiesView
        me={ME}
        filters={parseFilters({})}
        result={{ Kind: "error", Reference: "ref_42" }}
      />,
    );
    const { violations } = await checkAccessibility(html);
    expect(violations).toEqual([]);
    expect(html).toContain("ref_42");
    expect(html).not.toMatch(/at \w+ \(/u);
  });

  it("REQ-DASH-002: an empty result and an unavailable search explain what to do", () => {
    const empty = page(
      <OpportunitiesView
        me={ME}
        filters={parseFilters({})}
        result={{ Kind: "ok", Items: [], Next: null }}
      />,
    );
    expect(empty).toContain("No opportunities match these filters");
    const down = page(
      <OpportunitiesView
        me={ME}
        filters={parseFilters({ q: "focus time" })}
        result={{ Kind: "unavailable", Message: "" }}
      />,
    );
    expect(down).toContain("Search is not available right now.");
  });
});

describe("REQ-DASH-015: search by meaning", () => {
  it("REQ-DASH-015 AC1, AC4, REQ-DASH-006 AC1: results show their similarity as text, closest first", async () => {
    const html = page(
      <OpportunitiesView
        me={ME}
        filters={parseFilters({ q: "focus time", band: "High" })}
        result={{
          Kind: "ok",
          Items: [
            { ...item("opp_1", 72), Similarity: 0.8312 },
            { ...item("opp_2", 91), Similarity: 0.5 },
          ],
          Next: null,
        }}
      />,
    );
    const { document, violations } = await checkAccessibility(html);
    expect(violations).toEqual([]);
    const search = document.querySelector<HTMLInputElement>("input#q");
    expect(document.querySelector('label[for="q"]')?.textContent).toBe("Search by meaning");
    expect(search?.getAttribute("type")).toBe("search");
    expect(search?.getAttribute("value")).toBe("focus time");
    expect(document.querySelector("thead th")?.textContent).toBe("Similarity");
    const rows = [...document.querySelectorAll("tbody tr")].map(
      (row) => row.querySelector("td")?.textContent,
    );
    expect(rows).toEqual(["0.83", "0.50"]);
    expect(document.querySelector('[role="status"]')?.textContent).toContain(
      "closest to your search first",
    );
  });

  it("REQ-DASH-015 AC2: without a query the list has no similarity column", () => {
    const html = page(
      <OpportunitiesView
        me={ME}
        filters={parseFilters({ band: "High" })}
        result={{ Kind: "ok", Items: [item("opp_1", 91)], Next: null }}
      />,
    );
    expect(html).not.toContain("Similarity");
    expect(html).toContain("highest score first");
  });

  it("REQ-DASH-015 AC3: a search with no results shows the search empty state", () => {
    const html = page(
      <OpportunitiesView
        me={ME}
        filters={parseFilters({ q: "quantum gardening" })}
        result={{ Kind: "ok", Items: [], Next: null }}
      />,
    );
    expect(html).toContain("No opportunities match this description");
  });

  it("REQ-DASH-015 AC3, REQ-DASH-006: a query that is too short shows the validation message", async () => {
    const html = page(
      <OpportunitiesView
        me={ME}
        filters={parseFilters({ q: "ab" })}
        result={{ Kind: "ok", Items: [item("opp_1", 91)], Next: null }}
      />,
    );
    const { document, violations } = await checkAccessibility(html);
    expect(violations).toEqual([]);
    const search = document.querySelector("input#q");
    expect(search?.getAttribute("aria-invalid")).toBe("true");
    expect(search?.getAttribute("aria-describedby")).toBe("q-error q-hint");
    expect(document.getElementById("q-error")?.textContent).toBe("Enter 3 to 300 characters.");
  });
});

describe("REQ-DASH-001: the opportunity detail page", () => {
  it("REQ-DASH-001 AC1, AC2, REQ-DASH-006 AC1: shows score, categories, concept, steps, and source", async () => {
    const { document, violations } = await checkAccessibility(
      page(<OpportunityDetailView me={ME} detail={exampleDetail()} />),
    );
    expect(violations).toEqual([]);
    const text = document.body.textContent ?? "";
    expect(document.querySelector("h1")?.textContent).toBe("AI Focus Planner");
    expect(text).toContain("71High");
    expect(text).toContain("Estimate-based");
    expect(text).toContain("Readiness: assumed");
    for (const category of ["Scientific novelty", "Market potential", "Strategic relevance"]) {
      expect(text).toContain(category);
    }
    expect(text).toContain("research_analyst.Novelty");
    expect(
      document.querySelectorAll("#concept ~ ol li, section[aria-labelledby=concept] ol li").length,
    ).toBeGreaterThanOrEqual(3);
    const doi = document.querySelector('a[href^="https://doi.org/"]');
    expect(doi?.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    expect(text).toContain("Disputed");
    expect(
      document.querySelector('a[href="/api/v1/opportunities/opp_example/brief"]'),
    ).not.toBeNull();
  });

  it("REQ-DASH-001 AC3, AC4: links every agent output and labels estimates and unverified competitors", async () => {
    const detail = exampleDetail();
    const { document } = await checkAccessibility(
      page(<OpportunityDetailView me={ME} detail={detail} />),
    );
    expect(document.querySelectorAll("section[aria-labelledby=agents] details")).toHaveLength(
      detail.AgentOutputs.length,
    );
    const text = document.body.textContent ?? "";
    expect(text).toContain("Estimate");
    expect(text).toContain("Read from the full text");
    // The example's three competitors are all unverified.
    expect(text.match(/Not verified/gu)).toHaveLength(3);
  });

  it("REQ-NFR-013 AC4: hostile agent text in the detail stays text", async () => {
    const detail = exampleDetail();
    detail.Candidate.Finding = HOSTILE.slice(0, 280);
    detail.Publication.Title = HOSTILE;
    const { document, violations } = await checkAccessibility(
      page(<OpportunityDetailView me={ME} detail={detail} />),
    );
    expect(violations).toEqual([]);
    expect(document.querySelectorAll("script, img")).toHaveLength(0);
    expect(document.body.textContent).toContain(HOSTILE);
  });

  it("REQ-DASH-001: an incomplete opportunity is marked and offers no brief", () => {
    const detail = exampleDetail();
    detail.PipelineStatus = "incomplete";
    const html = page(<OpportunityDetailView me={ME} detail={detail} />);
    expect(html).toContain("Incomplete: not ranked");
    expect(html).not.toContain("/brief");
  });
});

describe("REQ-DASH-016: evidence levels and the validation brief on the detail page", () => {
  it("REQ-DASH-016 AC1, AC4, AC5, REQ-DASH-006 AC1: names each level in text and says the label does not rank", async () => {
    const { document, violations } = await checkAccessibility(
      page(<OpportunityDetailView me={ME} detail={exampleDetail()} />),
    );
    expect(violations).toEqual([]);
    const section = document.querySelector("section[aria-labelledby=evidence]");
    expect(section).not.toBeNull();
    const rows = [...(section?.querySelectorAll("tbody tr") ?? [])].map(
      (row) => row.querySelector("th")?.textContent + ": " + row.querySelector("td")?.textContent,
    );
    expect(rows).toEqual([
      "Problem: E2 Documentary evidence",
      "Customer: E1 Assumption",
      "Market: E1 Assumption",
      "Reason to win: E0 Absent",
      "Why now: E0 Absent",
    ]);
    const text = section?.textContent ?? "";
    expect(text).toContain("not the score and does not rank");
    expect(document.querySelector('[aria-label="Score"]')?.textContent).toContain(
      "Readiness: assumed",
    );
  });

  it("REQ-DASH-016 AC2, REQ-NFR-013: lists the kill question and stop criterion as generated text", async () => {
    const detail = exampleDetail();
    const { document } = await checkAccessibility(
      page(<OpportunityDetailView me={ME} detail={detail} />),
    );
    const section = document.querySelector("section[aria-labelledby=evidence]");
    const cells = [...(section?.querySelectorAll("tbody tr td") ?? [])].map(
      (cell) => cell.textContent ?? "",
    );
    // Three cells per element: level, kill question, stop criterion.
    expect(cells).toHaveLength(15);
    for (const cell of cells) expect(cell).not.toBe("None");
    expect(section?.textContent).toContain("generated text with no evidence");
  });

  it("REQ-DASH-016 AC2: without a concept the brief shows no questions", () => {
    const detail = exampleDetail();
    detail.AgentOutputs = detail.AgentOutputs.filter(
      (output) => output.Step !== "startup_generator",
    );
    const html = page(<OpportunityDetailView me={ME} detail={detail} />);
    expect(html).toContain("E2 Documentary evidence");
    expect(html).not.toContain("generated text with no evidence");
  });

  it("REQ-DASH-016 AC3: the list shows no readiness label", () => {
    const html = page(
      <OpportunitiesView
        me={ME}
        filters={parseFilters({})}
        result={{ Kind: "ok", Items: [item("opp_1", 91)], Next: null }}
      />,
    );
    expect(html).not.toMatch(/readiness|E0|E1|E2|E3/iu);
  });
});

const VIEWER: SignedInUser = { ...ME, User: { ...ME.User, Role: "viewer" } };

describe("REQ-DASH-007: the evidence-backed and validated labels", () => {
  it("REQ-DASH-007 AC3: the list marks a confirmed score Validated and says every row is evidence-backed", async () => {
    const confirmed = { ...item("opp_1", 91), ReviewState: "confirmed" as const };
    const { document, violations } = await checkAccessibility(
      page(
        <OpportunitiesView
          me={ME}
          filters={parseFilters({ reviewState: "confirmed" })}
          result={{ Kind: "ok", Items: [confirmed, item("opp_3", 72)], Next: null }}
        />,
      ),
    );
    expect(violations).toEqual([]);
    const rows = [...document.querySelectorAll("tbody tr")];
    expect(rows[0]?.textContent).toContain("Validated");
    expect(rows[1]?.textContent).not.toContain("Validated");
    expect(document.querySelector('[role="status"]')?.textContent).toContain(
      "Every listed opportunity is evidence-backed",
    );
    const legends = [...document.querySelectorAll("fieldset legend")].map((l) => l.textContent);
    expect(legends).toContain("Review state");
    expect(
      document.querySelector<HTMLInputElement>('input[name="reviewState"][value="confirmed"]')
        ?.checked,
    ).toBe(true);
  });

  it("REQ-DASH-007 AC1, AC3, AC4: the detail shows both labels, and a dispute keeps the opportunity listed", () => {
    const detail = exampleDetail();
    detail.Review.State = "confirmed";
    const confirmed = page(<OpportunityDetailView me={ME} detail={detail} />);
    expect(confirmed).toContain("Evidence-backed");
    expect(confirmed).toContain("Validated");
    const disputed = exampleDetail();
    const html = page(<OpportunityDetailView me={ME} detail={disputed} />);
    expect(html).toContain("Evidence-backed");
    expect(html).not.toContain(">Validated<");
    expect(html).toContain("Disputed");
  });

  it("REQ-DASH-007 AC3: an incomplete opportunity is neither evidence-backed nor validated", () => {
    const detail = exampleDetail();
    detail.PipelineStatus = "incomplete";
    detail.Review.State = "confirmed";
    const html = page(<OpportunityDetailView me={ME} detail={detail} />);
    expect(html).not.toContain("Evidence-backed");
    expect(html).not.toContain(">Validated<");
  });
});

describe("REQ-SCORE-007, REQ-DASH-004: the review and decision forms", () => {
  it("REQ-SCORE-007 AC6, REQ-DASH-004 AC1: an analyst gets both forms, labelled and accessible", async () => {
    const { document, violations } = await checkAccessibility(
      page(<OpportunityDetailView me={ME} detail={exampleDetail()} />),
    );
    expect(violations).toEqual([]);
    const review = document.querySelector("section[aria-labelledby=review] form");
    expect(review?.querySelectorAll("input[name=review-state]")).toHaveLength(2);
    expect(review?.querySelector("textarea#review-reason")?.getAttribute("maxlength")).toBe("500");
    const decision = document.querySelector("section[aria-labelledby=decision] form");
    expect(
      [...(decision?.querySelectorAll("#decision-status option") ?? [])].map((o) => o.textContent),
    ).toEqual(["Pursued", "Parked", "Rejected"]);
  });

  it("REQ-SCORE-007 AC6, REQ-DASH-004 AC1, REQ-NFR-012: a viewer sees the panels but no form", async () => {
    const { document } = await checkAccessibility(
      page(<OpportunityDetailView me={VIEWER} detail={exampleDetail()} />),
    );
    expect(document.querySelectorAll("form textarea, form select")).toHaveLength(0);
    expect(document.body.textContent).toContain("State: Disputed");
    expect(document.body.textContent).toContain("Status: Undecided");
  });

  it("REQ-SCORE-007 AC1: an opportunity without a score has no review form", async () => {
    const detail = exampleDetail();
    detail.ScoreId = null;
    const { document } = await checkAccessibility(
      page(<OpportunityDetailView me={ME} detail={detail} />),
    );
    expect(document.querySelector("#review-reason")).toBeNull();
    expect(document.querySelector("#decision-status")).not.toBeNull();
  });
});

const ADMIN: SignedInUser = { ...ME, User: { ...ME.User, Role: "admin" } };

describe("REQ-ADM-001: hide and unhide on the detail page", () => {
  it("REQ-ADM-001 AC1: an admin gets the hide form; an analyst does not", async () => {
    const admin = await checkAccessibility(
      page(<OpportunityDetailView me={ADMIN} detail={exampleDetail()} />),
    );
    expect(admin.violations).toEqual([]);
    const form = admin.document.querySelector("section[aria-labelledby=administration] form");
    expect(form?.querySelector("textarea#visibility-reason")?.getAttribute("aria-required")).toBe(
      "true",
    );
    expect(form?.querySelector("button")?.textContent).toBe("Hide opportunity");
    const analyst = await checkAccessibility(
      page(<OpportunityDetailView me={ME} detail={exampleDetail()} />),
    );
    expect(analyst.document.querySelector("#visibility-reason")).toBeNull();
  });

  it("REQ-ADM-001 AC2, AC3: a hidden opportunity shows who hid it and why, offers unhide, and takes no review", async () => {
    const detail = exampleDetail();
    detail.PipelineStatus = "hidden";
    detail.Hidden = {
      Cause: "admin",
      Reason: "<b>Duplicate</b> of another finding.",
      HiddenAt: "2026-12-14T09:30:00.000Z",
      User: { Id: "usr_2", Name: "Grace" },
    };
    const { document, violations } = await checkAccessibility(
      page(<OpportunityDetailView me={ADMIN} detail={detail} />),
    );
    expect(violations).toEqual([]);
    const notice = document.querySelector("[role=status]")?.textContent ?? "";
    expect(notice).toContain("Hidden: no other user sees this opportunity.");
    expect(notice).toContain("Hidden by Grace on");
    expect(notice).toContain("<b>Duplicate</b> of another finding.");
    expect(document.querySelector("[role=status] b")).toBeNull();
    expect(
      document.querySelector("section[aria-labelledby=administration] button")?.textContent,
    ).toBe("Show again");
    expect(document.querySelector("#review-reason")).toBeNull();
    expect(document.querySelector("#decision-status")).toBeNull();
  });

  it("REQ-ADM-001 AC2: an opportunity hidden by a retraction says so and offers no unhide", async () => {
    const detail = exampleDetail();
    detail.PipelineStatus = "hidden";
    detail.Hidden = { Cause: "retracted", Reason: null, HiddenAt: null, User: null };
    const { document } = await checkAccessibility(
      page(<OpportunityDetailView me={ADMIN} detail={detail} />),
    );
    expect(document.querySelector("[role=status]")?.textContent).toContain(
      "Its publication was retracted",
    );
    expect(document.querySelector("#visibility-reason")).toBeNull();
  });
});

describe("REQ-ADM-002: rerun on the detail page", () => {
  it("REQ-ADM-002 AC1, AC2: an admin can continue an incomplete run or rerun a complete one from the start", async () => {
    const complete = await checkAccessibility(
      page(<OpportunityDetailView me={ADMIN} detail={exampleDetail()} />),
    );
    expect(complete.violations).toEqual([]);
    const buttons = [
      ...complete.document.querySelectorAll("section[aria-labelledby=administration] button"),
    ].map((button) => button.textContent);
    expect(buttons).toEqual(["Hide opportunity", "Run again from the start"]);

    const detail = exampleDetail();
    detail.PipelineStatus = "incomplete";
    const incomplete = await checkAccessibility(
      page(<OpportunityDetailView me={ADMIN} detail={detail} />),
    );
    expect(incomplete.document.querySelector("#rerun-reason")).not.toBeNull();
    expect(incomplete.document.body.textContent).toContain("Run again");

    const analyst = await checkAccessibility(
      page(<OpportunityDetailView me={ME} detail={exampleDetail()} />),
    );
    expect(analyst.document.querySelector("#rerun-reason")).toBeNull();
  });
});
