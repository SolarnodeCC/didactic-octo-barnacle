import { type PipelineHealth } from "@roi/models";
import { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PipelineView } from "./components/pipeline-view";
import { type SignedInUser } from "./lib/me";
import { checkAccessibility } from "./test/axe";

function page(view: ReactElement): string {
  return `<!DOCTYPE html>${renderToStaticMarkup(
    <html lang="en">
      <head>
        <title>Pipeline health</title>
      </head>
      <body>{view}</body>
    </html>,
  )}`;
}

function user(role: "analyst" | "admin"): SignedInUser {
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

const HOSTILE = `<img src=x onerror=alert(1)>`;

const HEALTH: PipelineHealth = {
  Sources: [
    {
      Source: "openalex",
      LastRun: {
        Id: "ir_1",
        Status: "partial",
        StartedAt: "2026-12-14T02:00:00.000Z",
        EndedAt: null,
        Counts: { Fetched: 10, Created: 7, Updated: 2, Skipped: 0, Failed: 1, DeadLettered: 0 },
        FailureCount: 12,
        Failures: [{ SourceId: "W1", Reason: HOSTILE }],
      },
    },
    { Source: "arxiv", LastRun: null },
  ],
  Processing: {
    Id: "prun_1",
    Day: "2026-12-14",
    Status: "succeeded",
    StartedAt: "2026-12-14T03:00:00.000Z",
    EndedAt: "2026-12-14T04:00:00.000Z",
    Counts: { Triaged: 40 },
    FailureCount: 0,
    Failures: [],
  },
  Opportunities: { Incomplete: 3, Running: 1, FailedForGood: 2 },
  BudgetStops: [
    { Day: "2026-12-12", StoppedAt: "2026-12-12T18:00:00.000Z", Limit: 5, Spent: 5.01 },
  ],
};

describe("REQ-DASH-012: the pipeline health page", () => {
  it("REQ-DASH-012 AC1: shows each source's last run, its failures as text, and the incomplete opportunities", async () => {
    const { document, violations } = await checkAccessibility(
      page(<PipelineView me={user("admin")} result={{ Kind: "ok", Health: HEALTH }} />),
    );
    expect(violations).toEqual([]);
    const text = document.body.textContent ?? "";
    expect(text).toContain("Last run: Partly failed");
    expect(text).toContain("12 failures, the first 1 shown");
    expect(text).toContain(HOSTILE);
    expect(document.querySelector("main img")).toBeNull();
    expect(text).toContain("This source has not run yet.");
    expect(text).toContain("Incomplete3");
    expect(text).toContain("Candidates that failed for good2");
  });

  it("REQ-DASH-012 AC2: shows budget stops and links to usage and cost", async () => {
    const { document } = await checkAccessibility(
      page(<PipelineView me={user("admin")} result={{ Kind: "ok", Health: HEALTH }} />),
    );
    expect(document.body.textContent).toContain("spent 5.01 of 5.00");
    expect(document.querySelector('main a[href="/admin/usage"]')).not.toBeNull();
  });

  it("REQ-DASH-012 AC3: only admins get the Pipeline link in the shell", async () => {
    const view = async (role: "analyst" | "admin") =>
      (
        await checkAccessibility(
          page(<PipelineView me={user(role)} result={{ Kind: "ok", Health: HEALTH }} />),
        )
      ).document.querySelector('nav a[href="/admin/pipeline"]');
    expect(await view("admin")).not.toBeNull();
    expect(await view("analyst")).toBeNull();
  });
});
