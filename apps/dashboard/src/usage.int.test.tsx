import { type UsageResponse } from "@roi/models";
import { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UsageView, formatMoney } from "./components/usage-view";
import { apiUsagePath, parseUsageRange } from "./lib/list-query";
import { type SignedInUser } from "./lib/me";
import { checkAccessibility } from "./test/axe";

function page(view: ReactElement): string {
  return `<!DOCTYPE html>${renderToStaticMarkup(
    <html lang="en">
      <head>
        <title>Usage and cost</title>
      </head>
      <body>{view}</body>
    </html>,
  )}`;
}

function user(role: "viewer" | "admin"): SignedInUser {
  return {
    Kind: "user",
    OrganizationId: "org_1",
    User: {
      Id: "usr_1",
      Email: "ada@example.com",
      Name: "Ada",
      Role: role,
      Status: "active",
      CreatedAt: "2026-12-14T00:00:00.000Z",
    },
  };
}

const ZERO = { Calls: 0, InputTokens: 0, OutputTokens: 0, Cost: 0, EstimatedCost: 0 };

const USAGE: UsageResponse = {
  From: "2026-12-13",
  To: "2026-12-14",
  Currency: "EUR",
  Totals: { Calls: 3, InputTokens: 3000, OutputTokens: 300, Cost: 2.5, EstimatedCost: 0.5 },
  Days: [
    { Day: "2026-12-13", ...ZERO, Budget: null },
    {
      Day: "2026-12-14",
      Calls: 3,
      InputTokens: 3000,
      OutputTokens: 300,
      Cost: 2.5,
      EstimatedCost: 0.5,
      Budget: 5,
    },
  ],
  Steps: [
    {
      Step: "competition",
      Calls: 2,
      InputTokens: 2000,
      OutputTokens: 200,
      Cost: 2,
      EstimatedCost: 0,
    },
    {
      Step: "triage",
      Calls: 1,
      InputTokens: 1000,
      OutputTokens: 100,
      Cost: 0.5,
      EstimatedCost: 0.5,
    },
  ],
  Agents: [
    {
      Agent: "Competition",
      Calls: 2,
      InputTokens: 2000,
      OutputTokens: 200,
      Cost: 2,
      EstimatedCost: 0,
      InvalidShare: 0.5,
      RepairRate: 0.25,
    },
  ],
  PerOpportunity: { Count: 2, Mean: 1, Median: 1 },
};

function rows(document: Document, id: string): (string | null)[][] {
  const table = document.getElementById(id)?.closest("table");
  return [...(table?.querySelectorAll("tbody tr") ?? [])].map((row) =>
    [...row.querySelectorAll("th, td")].map((cell) => cell.textContent),
  );
}

describe("REQ-DASH-008: the usage and cost page", () => {
  it("REQ-DASH-008 AC1, AC2: shows the totals and every day against its budget", async () => {
    const { document, violations } = await checkAccessibility(
      page(
        <UsageView
          me={user("admin")}
          range={{ From: null, To: null }}
          result={{ Kind: "ok", Usage: USAGE }}
        />,
      ),
    );
    expect(violations).toEqual([]);
    const totals = document.querySelector("dl")?.textContent ?? "";
    expect(totals).toContain("€2.50");
    expect(totals).toContain("3,000");
    expect(rows(document, "usage-days")).toEqual([
      ["13 Dec 2026", "0", "0", "0", "€0.00", "—", "—"],
      ["14 Dec 2026", "3", "3,000", "300", "€2.50€0.50 estimated", "€5.00", "50%"],
    ]);
    expect(document.body.textContent).toContain("mean €1.00, median €1.00, over 2 opportunities");
  });

  it("REQ-DASH-008 AC3, AC4: breaks cost down by step and agent and labels estimates", async () => {
    const { document } = await checkAccessibility(
      page(
        <UsageView
          me={user("admin")}
          range={{ From: null, To: null }}
          result={{ Kind: "ok", Usage: USAGE }}
        />,
      ),
    );
    expect(rows(document, "usage-steps")).toEqual([
      ["competition", "2", "2,000", "200", "€2.00"],
      ["triage", "1", "1,000", "100", "€0.50estimated"],
    ]);
    expect(rows(document, "usage-agents")).toEqual([["Competition", "2", "€2.00", "50%", "25%"]]);
  });

  it("REQ-DASH-008 AC5: the shell shows Usage to admins only", async () => {
    const view = (role: "viewer" | "admin") =>
      checkAccessibility(
        page(
          <UsageView
            me={user(role)}
            range={{ From: null, To: null }}
            result={{ Kind: "ok", Usage: USAGE }}
          />,
        ),
      );
    expect((await view("admin")).document.querySelector('a[href="/admin/usage"]')).not.toBeNull();
    expect((await view("viewer")).document.querySelector('a[href="/admin/usage"]')).toBeNull();
  });

  it("REQ-DASH-008 AC1: keeps valid days of the URL and says when the API refuses the range", async () => {
    expect(apiUsagePath(parseUsageRange({ from: "2026-12-01", to: "bad" }))).toBe(
      "/admin/usage?from=2026-12-01",
    );
    expect(apiUsagePath(parseUsageRange({}))).toBe("/admin/usage");
    expect(formatMoney(0.0123, "EUR")).toBe("€0.0123");
    const { document } = await checkAccessibility(
      page(
        <UsageView
          me={user("admin")}
          range={{ From: "2026-01-01", To: "2026-12-01" }}
          result={{ Kind: "invalid", Message: "a range from one day up to 92 days" }}
        />,
      ),
    );
    expect(document.body.textContent).toContain("This date range cannot be shown.");
  });
});
