import { TRENDS_TOP_TOPICS, type TrendsResponse } from "@roi/models";
import { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TrendsView, shadeOf } from "./components/trends-view";
import { parseTrendsRange } from "./lib/list-query";
import { type SignedInUser } from "./lib/me";
import { checkAccessibility } from "./test/axe";

function page(view: ReactElement): string {
  return `<!DOCTYPE html>${renderToStaticMarkup(
    <html lang="en">
      <head>
        <title>Trends</title>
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

const TRENDS: TrendsResponse = {
  From: "2026-10",
  To: "2026-12",
  Months: ["2026-10", "2026-11", "2026-12"],
  Industries: [
    { Industry: "banking", Counts: [2, 0, 1] },
    { Industry: "insurance", Counts: [0, 4, 1] },
  ],
  Topics: [
    { Topic: "Battery Materials", Other: false, Counts: [5, 3, 2] },
    { Topic: HOSTILE, Other: false, Counts: [1, 0, 0] },
    { Topic: "Other", Other: true, Counts: [7, 1, 0] },
  ],
  WithoutTopic: 4,
};

function cells(table: Element | null | undefined): (string | null)[][] {
  return [...(table?.querySelectorAll("tbody tr") ?? [])].map((row) =>
    [...row.querySelectorAll("th, td")].map((cell) => cell.textContent),
  );
}

describe("REQ-DASH-003: the trends page", () => {
  it("REQ-DASH-003 AC1: shows opportunities per industry per month with totals", async () => {
    const { document, violations } = await checkAccessibility(
      page(
        <TrendsView me={ME} range={parseTrendsRange({})} result={{ Kind: "ok", Trends: TRENDS }} />,
      ),
    );
    expect(violations).toEqual([]);
    const [industries] = [...document.querySelectorAll("table")];
    expect(
      [...(industries?.querySelectorAll("thead th") ?? [])].map((cell) => cell.textContent),
    ).toEqual(["Industry", "Oct 2026", "Nov 2026", "Dec 2026", "Total"]);
    expect(cells(industries)).toEqual([
      ["Banking", "2", "0", "1", "3"],
      ["Insurance", "0", "4", "1", "5"],
    ]);
  });

  it("REQ-DASH-003 AC2: shows the topics, then Other, names publications without a topic, and keeps topic text inert", async () => {
    const { document } = await checkAccessibility(
      page(
        <TrendsView me={ME} range={parseTrendsRange({})} result={{ Kind: "ok", Trends: TRENDS }} />,
      ),
    );
    const topics = document.querySelectorAll("table")[1];
    expect(topics?.querySelector("caption")?.textContent).toContain(
      `the ${TRENDS_TOP_TOPICS} most active topics`,
    );
    const rows = cells(topics);
    expect(rows[0]).toEqual(["Battery Materials", "5", "3", "2", "10"]);
    expect(rows[1]?.[0]).toBe(HOSTILE);
    expect(rows[2]).toEqual(["OtherAll other topics together", "7", "1", "0", "8"]);
    expect(document.body.textContent).toContain(
      "4 publications in this range have no OpenAlex topic",
    );
    expect(document.querySelector("main img, main script")).toBeNull();
  });

  it("REQ-DASH-003 AC3: the range form keeps the months shown, and a refused range explains the limit", async () => {
    const shown = await checkAccessibility(
      page(
        <TrendsView me={ME} range={parseTrendsRange({})} result={{ Kind: "ok", Trends: TRENDS }} />,
      ),
    );
    expect(shown.document.querySelector<HTMLInputElement>("#from")?.getAttribute("value")).toBe(
      "2026-10",
    );
    expect(shown.document.querySelector<HTMLInputElement>("#to")?.getAttribute("value")).toBe(
      "2026-12",
    );
    const refused = await checkAccessibility(
      page(
        <TrendsView
          me={ME}
          range={parseTrendsRange({ from: "2023-01", to: "2026-12" })}
          result={{ Kind: "invalid", Message: "" }}
        />,
      ),
    );
    expect(refused.violations).toEqual([]);
    expect(refused.document.body.textContent).toContain("at most 24 months apart");
    expect(refused.document.querySelector("#from")?.getAttribute("value")).toBe("2023-01");
  });

  it("REQ-DASH-003 AC1, AC2: an empty range says so instead of showing empty tables", async () => {
    const { document, violations } = await checkAccessibility(
      page(
        <TrendsView
          me={ME}
          range={parseTrendsRange({})}
          result={{
            Kind: "ok",
            Trends: { ...TRENDS, Industries: [], Topics: [], WithoutTopic: 0 },
          }}
        />,
      ),
    );
    expect(violations).toEqual([]);
    expect(document.querySelector("table")).toBeNull();
    expect(document.body.textContent).toContain("No scored opportunities in this range");
  });

  it("REQ-DASH-003 AC1: shades cells in four steps of the largest count, and leaves 0 plain", () => {
    expect(shadeOf(0, 10)).toBe("");
    expect(shadeOf(1, 10)).toBe("bg-accent/10");
    expect(shadeOf(10, 10)).toBe("bg-accent/50");
    expect(shadeOf(3, 0)).toBe("");
  });
});
