import { describe, expect, it } from "vitest";

import { DEFAULT_PROCESSING_CONFIG } from "../processing-config.js";

import { modelStatuses, pinnedModels, retirementReport } from "./model-retirement.js";

const ACCOUNT = { Id: "acc", Token: "stub" };

/** A catalog that answers a search with every entry whose name holds the searched text. */
function catalog(entries: Record<string, string | null>) {
  return (url: string) => {
    const search = new URL(url).searchParams.get("search") ?? "";
    const result = Object.entries(entries)
      .filter(([name]) => name.includes(search))
      .map(([name, date]) => ({
        name,
        properties: date === null ? [] : [{ property_id: "planned_deprecation_date", value: date }],
      }));
    return Promise.resolve(Response.json({ success: true, result }));
  };
}

describe("REQ-AGENT-014: the retirement report of the pinned models (ADR 0188)", () => {
  const pinned = pinnedModels(DEFAULT_PROCESSING_CONFIG);
  const current = Object.fromEntries(pinned.map(({ Model }) => [Model, null]));

  it("REQ-AGENT-014 AC4: lists every pinned model once, with the steps that use it", () => {
    expect(new Set(pinned.map(({ Model }) => Model)).size).toBe(pinned.length);
    expect(pinned.flatMap(({ Steps }) => Steps).sort()).toEqual([
      "competition",
      "embedding",
      "extraction",
      "judge",
      "market_analysis",
      "problem_discovery",
      "relevance",
      "research_analyst",
      "startup_generator",
      "triage",
    ]);
  });

  it("REQ-AGENT-014 AC3: reports nothing to replace while no date is announced", async () => {
    const report = retirementReport(await modelStatuses(pinned, ACCOUNT, catalog(current)));
    expect(report.Replace).toBe(false);
    expect(report.Text.match(/none announced/gu)).toHaveLength(pinned.length);
  });

  it("REQ-AGENT-014 AC3, AC4: names the announced date, and a model that left the catalog", async () => {
    const [first, second] = pinned.map(({ Model }) => Model);
    if (first === undefined || second === undefined) throw new Error("two pinned models expected");
    const entries: Record<string, string | null> = { ...current, [first]: "2026-12-28" };
    delete entries[second];
    // A model with a longer name is not the pinned one.
    entries[`${second}-new`] = null;
    const report = retirementReport(await modelStatuses(pinned, ACCOUNT, catalog(entries)));
    expect(report.Replace).toBe(true);
    expect(report.Text).toContain(`| \`${first}\` |`);
    expect(report.Text).toContain("**2026-12-28**");
    expect(report.Text).toContain("**not in the catalog**");
  });

  it("REQ-AGENT-014 AC3: a failed or malformed answer is an error, not a clean report", async () => {
    const failing = () => Promise.resolve(new Response("no", { status: 403 }));
    await expect(modelStatuses(pinned, ACCOUNT, failing)).rejects.toThrow("answered 403");
    const malformed = () => Promise.resolve(Response.json({ success: false }));
    await expect(modelStatuses(pinned, ACCOUNT, malformed)).rejects.toThrow("unexpected shape");
  });
});
