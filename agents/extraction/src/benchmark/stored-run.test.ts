import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { parseBenchmarkArgs, readCheckpoints, readStoredRun, runBenchmarkCommand } from "./cli.js";
import { RunCheckpointSchema, StoredRunSchema } from "./stored-run.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function dryRound(step: string): Promise<string> {
  const out = mkdtempSync(join(tmpdir(), "roi-stored-"));
  dirs.push(out);
  const args = parseBenchmarkArgs([
    "--dry-run",
    "--step",
    step,
    "--runs",
    "1",
    "--limit",
    "2",
    "--out",
    out,
  ]);
  const result = await runBenchmarkCommand(args!, {});
  return join(out, result.BenchmarkId);
}

describe("REQ-NFR-021: the files of a benchmark round are read back through schemas (AC15)", () => {
  it.each(["all", "analysis", "market", "startup-generator"])(
    "REQ-NFR-021: every checkpoint and plan of a %s round reads back unchanged",
    async (step) => {
      const dir = await dryRound(step);
      const stored: unknown = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
      expect(StoredRunSchema.parse(stored)).toEqual(stored);
      const lines = readFileSync(join(dir, "checkpoint.jsonl"), "utf8").trim().split("\n");
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) {
        const written: unknown = JSON.parse(line);
        // Equal, so the schema drops no field that a resumed round needs.
        expect(RunCheckpointSchema.parse(written)).toEqual(written);
      }
    },
  );

  it("REQ-NFR-021: a checkpoint line of another shape is refused with its line and field, never its value", async () => {
    const dir = await dryRound("triage");
    const [first] = readFileSync(join(dir, "checkpoint.jsonl"), "utf8").trim().split("\n");
    const broken = JSON.stringify({ ...JSON.parse(first!), Run: "private value" });
    expect(() => readCheckpoints([first!, broken])).toThrow(
      "checkpoint line 2 is not a finished run (Run: invalid_type)",
    );
    expect(() => readCheckpoints([broken])).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining("private value") }),
    );
  });

  it("REQ-TEST-006: a line cut off mid-write is still skipped", async () => {
    const dir = await dryRound("triage");
    const [first] = readFileSync(join(dir, "checkpoint.jsonl"), "utf8").trim().split("\n");
    expect(readCheckpoints([first!, first!.slice(0, 40), ""])).toHaveLength(1);
  });

  it("REQ-NFR-021: a stored plan of another shape is refused", async () => {
    const dir = await dryRound("triage");
    expect(readStoredRun(join(dir, "run.json")).Plan.Steps).toEqual(["triage"]);
    const other = join(dir, "other.json");
    writeFileSync(
      other,
      JSON.stringify({ Plan: "private value", Limit: 2, PriceTableVersion: "v" }),
    );
    expect(() => readStoredRun(other)).toThrow(/is not a stored round \(Plan: invalid_type\)/);
  });
});
