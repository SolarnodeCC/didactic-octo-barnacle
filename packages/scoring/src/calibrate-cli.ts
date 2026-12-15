#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { ScoreBandSchema } from "@roi/models";
import { z } from "zod";

import {
  calibrationReport,
  CalibrationSetSchema,
  type CalibrationReport,
  type CalibrationScore,
  type CalibrationSet,
} from "./calibration.js";

/**
 * `pnpm --filter @roi/scoring calibrate -- --set <file> --scores <file> [--model v1] [--json <file>]`
 * (REQ-SCORE-006, ADR 0152): the calibration report of a set file of
 * `packages/scoring/evals/calibration/` against the score file the review tool exports with it.
 * Exit code 0 when the report passes, 1 when it does not, 2 on wrong arguments or files.
 */

export const ScoreFileSchema = z
  .object({
    Scores: z.array(
      z
        .object({
          OpportunityId: z.string().min(1),
          ModelVersion: z.string().min(1),
          FinalScore: z.number().int().min(0).max(100),
          Band: ScoreBandSchema,
        })
        .strict(),
    ),
  })
  .strict();

export type CalibrateArgs = {
  Set: string;
  Scores: string;
  Model: string | null;
  Json: string | null;
};

const USAGE =
  "usage: calibrate --set <set file> --scores <score file> [--model <version>] [--json <out file>]";

export function parseCalibrateArgs(argv: readonly string[]): CalibrateArgs | { Error: string } {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--") {
      continue;
    }
    const value = argv[i + 1];
    if (!flag?.startsWith("--") || value === undefined || value.startsWith("--")) {
      return { Error: USAGE };
    }
    const name = flag.slice(2);
    if (!["set", "scores", "model", "json"].includes(name) || values.has(name)) {
      return { Error: `${USAGE}\nunknown or repeated flag ${flag}` };
    }
    values.set(name, value);
    i += 1;
  }
  const set = values.get("set");
  const scores = values.get("scores");
  if (!set || !scores) {
    return { Error: USAGE };
  }
  return {
    Set: set,
    Scores: scores,
    Model: values.get("model") ?? null,
    Json: values.get("json") ?? null,
  };
}

/** The one model version of a score file, when no version is named. */
export function modelOf(
  scores: readonly CalibrationScore[],
  named: string | null,
): string | { Error: string } {
  if (named !== null) {
    return named;
  }
  const versions = [...new Set(scores.map((score) => score.ModelVersion))];
  if (versions.length === 1 && versions[0] !== undefined) {
    return versions[0];
  }
  return {
    Error: `the score file holds ${versions.length === 0 ? "no" : versions.join(", ")} model versions; name one with --model`,
  };
}

/** The report as Markdown, for the terminal and a pull request. */
export function renderReport(report: CalibrationReport): string {
  const bands = report.BandDistribution;
  const lines = [
    `# Calibration report: ${report.SetId}, score model ${report.ModelVersion}`,
    "",
    `- Scored opportunities: ${report.N}${report.Unscored.length > 0 ? ` (${report.Unscored.length} unscored: ${report.Unscored.join(", ")})` : ""}`,
    `- Spearman's rho: ${report.Rho === null ? "undefined" : report.Rho.toFixed(3)}`,
    `- 95 % interval: ${report.Interval ? `${report.Interval.Lower.toFixed(3)} to ${report.Interval.Upper.toFixed(3)}` : "none"}`,
    `- Bands: Low ${bands.Low}, Medium ${bands.Medium}, High ${bands.High}, Exceptional ${bands.Exceptional}`,
    `- Result: ${report.Passes ? "passes" : `does not pass (${report.Failures.join("; ")})`}`,
  ];
  return `${lines.join("\n")}\n`;
}

export type CalibrateIo = {
  ReadFile: (path: string) => string;
  WriteFile: (path: string, content: string) => void;
  Out: (text: string) => void;
  Err: (text: string) => void;
};

/** Runs the command and returns its exit code. */
export function runCalibrate(argv: readonly string[], io: CalibrateIo): number {
  const args = parseCalibrateArgs(argv);
  if ("Error" in args) {
    io.Err(args.Error);
    return 2;
  }
  let set: CalibrationSet;
  let scores: CalibrationScore[];
  try {
    set = CalibrationSetSchema.parse(JSON.parse(io.ReadFile(args.Set)));
    scores = ScoreFileSchema.parse(JSON.parse(io.ReadFile(args.Scores))).Scores;
  } catch (error) {
    io.Err(
      `cannot read the set or score file: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 2;
  }
  const model = modelOf(scores, args.Model);
  if (typeof model !== "string") {
    io.Err(model.Error);
    return 2;
  }
  const report = calibrationReport(set, scores, model);
  io.Out(renderReport(report));
  if (args.Json !== null) {
    io.WriteFile(args.Json, `${JSON.stringify(report, null, 2)}\n`);
  }
  return report.Passes ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runCalibrate(process.argv.slice(2), {
    ReadFile: (path) => readFileSync(path, "utf8"),
    WriteFile: (path, content) => writeFileSync(path, content),
    Out: (text) => process.stdout.write(text),
    Err: (text) => process.stderr.write(`${text}\n`),
  });
}
