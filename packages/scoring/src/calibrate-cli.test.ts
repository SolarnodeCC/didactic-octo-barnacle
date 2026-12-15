import { describe, expect, it } from "vitest";

import { modelOf, parseCalibrateArgs, runCalibrate, type CalibrateIo } from "./calibrate-cli.js";
import { bandOf } from "./weigh.js";

function files(n: number, scoreOf: (rank: number) => number, versions = ["v1"]) {
  const set = {
    SetId: "cal-test",
    RankedBy: "@SolarnodeCC",
    RankedOn: "2026-12-14",
    Blind: true,
    Entries: Array.from({ length: n }, (_, i) => ({ OpportunityId: `opp-${i + 1}`, Rank: i + 1 })),
  };
  const scores = versions.flatMap((version) =>
    set.Entries.map((entry) => {
      const score = scoreOf(entry.Rank);
      return {
        OpportunityId: entry.OpportunityId,
        ModelVersion: version,
        FinalScore: score,
        Band: bandOf(score),
      };
    }),
  );
  return { "set.json": JSON.stringify(set), "scores.json": JSON.stringify({ Scores: scores }) };
}

function io(contents: Record<string, string>) {
  const out: string[] = [];
  const err: string[] = [];
  const written: Record<string, string> = {};
  const handle: CalibrateIo = {
    ReadFile: (path) => {
      const content = contents[path];
      if (content === undefined) throw new Error(`no file ${path}`);
      return content;
    },
    WriteFile: (path, content) => {
      written[path] = content;
    },
    Out: (text) => out.push(text),
    Err: (text) => err.push(text),
  };
  return { handle, out, err, written };
}

const ARGS = ["--set", "set.json", "--scores", "scores.json"];

describe("REQ-SCORE-006: the calibrate command", () => {
  it("REQ-SCORE-006: AC2 AC3 prints the report and exits 0 when it passes", () => {
    const run = io(files(60, (rank) => 100 - rank));
    expect(runCalibrate([...ARGS, "--json", "report.json"], run.handle)).toBe(0);
    expect(run.out.join("")).toContain("Spearman's rho: 1.000");
    expect(run.out.join("")).toContain("- Result: passes");
    expect(run.out.join("")).toContain("Bands: Low 0, Medium 30, High 20, Exceptional 10");
    expect(JSON.parse(run.written["report.json"] ?? "{}")).toMatchObject({ N: 60, Passes: true });
  });

  it("REQ-SCORE-006: AC2 exits 1 when the scores disagree with the ranking", () => {
    const run = io(files(60, (rank) => 30 + rank));
    expect(runCalibrate(ARGS, run.handle)).toBe(1);
    expect(run.out.join("")).toMatch(/does not pass \(Spearman's rho -1.000 is below 0.6\)/u);
  });

  it("REQ-SCORE-006: AC1 exits 2 on wrong arguments, unreadable files, and an unnamed version", () => {
    expect(runCalibrate(["--set", "set.json"], io({}).handle)).toBe(2);
    expect(runCalibrate(ARGS, io({}).handle)).toBe(2);
    const twoVersions = io(files(4, (rank) => 90 - rank, ["v1", "v2"]));
    expect(runCalibrate(ARGS, twoVersions.handle)).toBe(2);
    expect(twoVersions.err[0]).toMatch(/v1, v2 model versions; name one with --model/u);
    expect(runCalibrate([...ARGS, "--model", "v2"], twoVersions.handle)).toBe(1);
  });

  it("REQ-SCORE-006: AC1 parses its flags and refuses unknown or repeated ones", () => {
    expect(parseCalibrateArgs(["--", ...ARGS, "--model", "v1"])).toEqual({
      Set: "set.json",
      Scores: "scores.json",
      Model: "v1",
      Json: null,
    });
    expect(parseCalibrateArgs([...ARGS, "--set", "x"])).toHaveProperty("Error");
    expect(parseCalibrateArgs([...ARGS, "--verbose", "x"])).toHaveProperty("Error");
    expect(parseCalibrateArgs(["--set"])).toHaveProperty("Error");
    expect(modelOf([], null)).toEqual({
      Error: "the score file holds no model versions; name one with --model",
    });
  });
});
