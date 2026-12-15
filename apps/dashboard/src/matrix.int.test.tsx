import {
  MATRIX_CONFIG,
  MATRIX_QUADRANTS,
  type MatrixPoint,
  type MatrixResponse,
  quadrantOf,
} from "@roi/models";
import { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MatrixView } from "./components/matrix-view";
import { parseFilters } from "./lib/list-query";
import { type SignedInUser } from "./lib/me";
import { checkAccessibility } from "./test/axe";

function page(view: ReactElement): string {
  return `<!DOCTYPE html>${renderToStaticMarkup(
    <html lang="en">
      <head>
        <title>Priority matrix</title>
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

const HOSTILE = `<script>window.__hit=1</script><img src=x onerror=alert(1)>`;

function point(
  Id: string,
  Score: number,
  Band: MatrixPoint["Band"],
  MarketPotential: number,
  TechnicalFeasibility: number,
  Title = `Finding ${Id}`,
): MatrixPoint {
  return {
    Id,
    Title,
    StartupName: null,
    Score,
    Band,
    MarketPotential,
    TechnicalFeasibility,
    Quadrant: quadrantOf(MarketPotential, TechnicalFeasibility),
  };
}

function matrix(points: MatrixPoint[], truncated = false): MatrixResponse {
  return {
    Config: MATRIX_CONFIG,
    Quadrants: MATRIX_QUADRANTS.map((quadrant) => ({
      Quadrant: quadrant,
      Count: points.filter((entry) => entry.Quadrant === quadrant).length,
    })),
    Points: points,
    Truncated: truncated,
  };
}

const POINTS = [
  point("o_a", 92, "Exceptional", 60, 60),
  point("o_b", 75, "High", 80, 20),
  point("o_c", 50, "Medium", 10, 90),
  point("o_d", 20, "Low", 30, 30, HOSTILE),
];

describe("REQ-DASH-010: the priority matrix page", () => {
  it("REQ-DASH-010 AC1, AC2, AC5: plots every point, names the quadrants with counts and thresholds, and lists them in a table", async () => {
    const { document, violations } = await checkAccessibility(
      page(
        <MatrixView
          me={ME}
          filters={parseFilters({})}
          result={{ Kind: "ok", Matrix: matrix(POINTS) }}
        />,
      ),
    );
    expect(violations).toEqual([]);
    const text = document.body.textContent ?? "";
    for (const label of [
      "Pursue now (1)",
      "Needs technology (1)",
      "Quick win (1)",
      "Monitor (1)",
    ]) {
      expect(text).toContain(label);
    }
    expect(text).toContain("Thresholds in use: Market Potential 60, Technical Feasibility 60");
    const rows = [...document.querySelectorAll("table tbody tr")].map((row) =>
      [...row.querySelectorAll("td")].map((cell) => cell.textContent),
    );
    expect(rows[0]).toEqual(["Finding o_a", "92Exceptional", "60", "60", "Pursue now"]);
    expect(rows.map((row) => row[4])).toEqual([
      "Pursue now",
      "Needs technology",
      "Quick win",
      "Monitor",
    ]);
  });

  it("REQ-DASH-010 AC3: each point is a link to the detail with its values, and its band has a shape", async () => {
    const { document } = await checkAccessibility(
      page(
        <MatrixView
          me={ME}
          filters={parseFilters({})}
          result={{ Kind: "ok", Matrix: matrix(POINTS) }}
        />,
      ),
    );
    const links = [...document.querySelectorAll("svg a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/opportunities/o_a",
      "/opportunities/o_b",
      "/opportunities/o_c",
      "/opportunities/o_d",
    ]);
    expect(links[1]?.getAttribute("aria-label")).toBe(
      "Finding o_b: score 75 High, Market Potential 80, Technical Feasibility 20, Needs technology",
    );
    expect(links[0]?.querySelector("polygon")).not.toBeNull();
    expect(links[2]?.querySelector("rect")).not.toBeNull();
    expect(links[3]?.querySelector("circle")).not.toBeNull();
  });

  it("REQ-DASH-010 AC4: the shared filters apply, without search by meaning", () => {
    const html = page(
      <MatrixView
        me={ME}
        filters={parseFilters({ band: "High" })}
        result={{ Kind: "ok", Matrix: matrix([POINTS[1] ?? point("x", 1, "Low", 1, 1)]) }}
      />,
    );
    expect(html).toContain('action="/matrix"');
    expect(html).not.toContain('name="q"');
    expect(html).toContain('href="/matrix"');
  });

  it("REQ-NFR-013 AC4: a hostile title stays text in the chart and the table", async () => {
    const { document } = await checkAccessibility(
      page(
        <MatrixView
          me={ME}
          filters={parseFilters({})}
          result={{ Kind: "ok", Matrix: matrix(POINTS) }}
        />,
      ),
    );
    expect(document.querySelectorAll("script, img")).toHaveLength(0);
    expect(document.body.textContent).toContain(HOSTILE);
  });

  it("REQ-DASH-010: an empty result, a cut result, and a failed read explain what to do", () => {
    const empty = page(
      <MatrixView me={ME} filters={parseFilters({})} result={{ Kind: "ok", Matrix: matrix([]) }} />,
    );
    expect(empty).toContain("No opportunities match these filters");
    const cut = page(
      <MatrixView
        me={ME}
        filters={parseFilters({})}
        result={{ Kind: "ok", Matrix: matrix(POINTS, true) }}
      />,
    );
    expect(cut).toContain("Only the 1000 highest-scoring opportunities are shown");
    const failed = page(
      <MatrixView
        me={ME}
        filters={parseFilters({})}
        result={{ Kind: "error", Reference: "ref_9" }}
      />,
    );
    expect(failed).toContain("ref_9");
    expect(failed).not.toContain("<svg");
  });
});
