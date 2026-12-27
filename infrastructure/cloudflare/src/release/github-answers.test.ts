import { describe, expect, it } from "vitest";

import { AlertsSchema, CheckRunsSchema, CommitPullsSchema } from "./github-answers.js";

describe("REQ-NFR-021: GitHub's answers to the release plan are parsed with a schema (AC14)", () => {
  it("REQ-NFR-021: keeps the fields the plan reads and accepts GitHub's nulls", () => {
    expect(
      CommitPullsSchema.parse([
        { number: 7, title: "T", body: null, merged_at: null, labels: [{ id: 1, name: "x" }] },
      ]),
    ).toEqual([{ number: 7, title: "T", body: null, merged_at: null, labels: [{ name: "x" }] }]);
    expect(
      CheckRunsSchema.parse({
        total_count: 1,
        check_runs: [{ conclusion: null, completed_at: null }],
      }),
    ).toEqual({ check_runs: [{ conclusion: null, completed_at: null }] });
  });

  it("REQ-NFR-021: an alert that is a pull request keeps its marker", () => {
    const [issue, pull] = AlertsSchema.parse([{ number: 1 }, { number: 2, pull_request: {} }]);
    expect(issue?.pull_request).toBeUndefined();
    expect(pull?.pull_request).toEqual({});
  });

  it("REQ-NFR-021: refuses an error body in place of a list", () => {
    expect(CheckRunsSchema.safeParse({ message: "Not Found" }).success).toBe(false);
    expect(CommitPullsSchema.safeParse({ message: "Not Found" }).success).toBe(false);
  });
});
