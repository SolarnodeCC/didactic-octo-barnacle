import { describe, expect, it } from "vitest";

import { RerunCandidateRequestSchema, stepSources, type RunLink } from "./rerun.js";

const FIRST: RunLink = {
  Id: "pr_1",
  RerunOf: null,
  ReusesCompleted: false,
  Completed: ["research_analyst", "problem_discovery", "market_analysis", "relevance"],
};

describe("REQ-ADM-002: the step sources of a rerun", () => {
  it("REQ-ADM-002 AC1: a rerun reuses the completed steps of the run it reruns, down the chain", () => {
    const second: RunLink = {
      Id: "pr_2",
      RerunOf: "pr_1",
      ReusesCompleted: true,
      Completed: ["competition"],
    };
    const third: RunLink = {
      Id: "pr_3",
      RerunOf: "pr_2",
      ReusesCompleted: true,
      Completed: ["startup_generator"],
    };
    const sources = stepSources([FIRST, second, third], "pr_3");
    expect(Object.fromEntries(sources)).toEqual({
      research_analyst: "pr_1",
      problem_discovery: "pr_1",
      market_analysis: "pr_1",
      relevance: "pr_1",
      competition: "pr_2",
      startup_generator: "pr_3",
    });
    expect(sources.has("scoring")).toBe(false);
  });

  it("REQ-ADM-002 AC2: a rerun from the start reuses nothing", () => {
    const fresh: RunLink = { Id: "pr_2", RerunOf: "pr_1", ReusesCompleted: false, Completed: [] };
    expect(stepSources([FIRST, fresh], "pr_2").size).toBe(0);
    expect(stepSources([FIRST, fresh], "pr_none").size).toBe(0);
  });

  it("REQ-ADM-002: a cycle in stored links ends the walk", () => {
    const a: RunLink = { Id: "a", RerunOf: "b", ReusesCompleted: true, Completed: ["relevance"] };
    const b: RunLink = { Id: "b", RerunOf: "a", ReusesCompleted: true, Completed: ["competition"] };
    expect(Object.fromEntries(stepSources([a, b], "a"))).toEqual({
      relevance: "a",
      competition: "b",
    });
  });

  it("REQ-ADM-002 AC2: the request takes an explicit option and an optional reason", () => {
    expect(RerunCandidateRequestSchema.safeParse({ FromStart: true }).success).toBe(true);
    expect(RerunCandidateRequestSchema.safeParse({ FromStart: "yes" }).success).toBe(false);
    expect(RerunCandidateRequestSchema.safeParse({ Reason: "" }).success).toBe(false);
  });
});
