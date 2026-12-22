import { type ScoreModelsResponse } from "@roi/models";
import { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ScoringView } from "./components/scoring-view";
import { type SignedInUser } from "./lib/me";
import { checkAccessibility } from "./test/axe";

function page(view: ReactElement): string {
  return `<!DOCTYPE html>${renderToStaticMarkup(
    <html lang="en">
      <head>
        <title>Score models</title>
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

function models(running: boolean, covered: number): ScoreModelsResponse {
  return {
    Scored: 4,
    Models: [
      { Version: "v1", Active: true, Covered: 4 },
      { Version: "v2", Active: false, Covered: covered },
    ],
    Jobs: [
      {
        Id: "rsj_1",
        ScoreModelVersion: "v2",
        Status: running ? "running" : "complete",
        CreatedAt: "2026-12-14T11:00:00.000Z",
        EndedAt: running ? null : "2026-12-14T11:30:00.000Z",
        Counts: { Rescored: 3, Incomplete: 0, Failed: 1 },
        Failures: [{ OpportunityId: "opp_x", Reason: HOSTILE }],
      },
    ],
  };
}

const button = (document: Document, label: string) =>
  [...document.querySelectorAll("main button")].find((item) => item.textContent === label);

describe("REQ-ADM-003: the score models page", () => {
  it("REQ-ADM-003 AC4: shows each model's coverage and the job report, failures as text", async () => {
    const { document, violations } = await checkAccessibility(
      page(<ScoringView me={user("admin")} result={{ Kind: "ok", Models: models(false, 3) }} />),
    );
    expect(violations).toEqual([]);
    const text = document.body.textContent ?? "";
    expect(text).toContain("v1 (active)");
    expect(text).toContain("Covers 3 of 4 scored opportunities.");
    expect(text).toContain("3 rescored, 0 incomplete, 1 failed.");
    expect(text).toContain(HOSTILE);
    expect(document.querySelector("main img")).toBeNull();
    expect(document.querySelector('main a[href="/opportunities/opp_x"]')).not.toBeNull();
  });

  it("REQ-ADM-003 AC3: a model that does not cover every scored opportunity cannot be made active", async () => {
    const partial = (
      await checkAccessibility(
        page(<ScoringView me={user("admin")} result={{ Kind: "ok", Models: models(false, 3) }} />),
      )
    ).document;
    expect(button(partial, "Make v2 active")?.hasAttribute("disabled")).toBe(true);
    expect(button(partial, "Make v1 active")).toBeUndefined();
    const full = (
      await checkAccessibility(
        page(<ScoringView me={user("admin")} result={{ Kind: "ok", Models: models(false, 4) }} />),
      )
    ).document;
    expect(button(full, "Make v2 active")?.hasAttribute("disabled")).toBe(false);
  });

  it("REQ-ADM-003: while a rescore runs, no other rescore or switch can start", async () => {
    const { document } = await checkAccessibility(
      page(<ScoringView me={user("admin")} result={{ Kind: "ok", Models: models(true, 4) }} />),
    );
    expect(document.body.textContent).toContain("A rescore is running");
    for (const label of ["Rescore under v1", "Rescore under v2", "Make v2 active"]) {
      expect(button(document, label)?.hasAttribute("disabled"), label).toBe(true);
    }
  });

  it("REQ-ADM-003, REQ-ADM-004: only admins get the Scoring link in the shell", async () => {
    const view = async (role: "analyst" | "admin") =>
      (
        await checkAccessibility(
          page(<ScoringView me={user(role)} result={{ Kind: "ok", Models: models(false, 4) }} />),
        )
      ).document.querySelector('nav a[href="/admin/operations"]');
    expect(await view("admin")).not.toBeNull();
    expect(await view("analyst")).toBeNull();
  });
});
